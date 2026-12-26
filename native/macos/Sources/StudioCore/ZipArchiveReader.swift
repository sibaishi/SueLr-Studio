import Compression
import Foundation

public enum ZipArchiveError: Error, LocalizedError, Equatable {
    case sizeLimitExceeded
    case invalidArchive(String)
    case illegalPath(String)
    case symlinkNotAllowed(String)
    case duplicateEntry(String)
    case unsupportedCompression(UInt16)
    case decompressionFailed(String)

    public var errorDescription: String? {
        switch self {
        case .sizeLimitExceeded:
            return "工作流包超过 500 MB 上限。"
        case .invalidArchive(let detail):
            return "工作流 ZIP 文件损坏：\(detail)"
        case .illegalPath(let path):
            return "工作流包包含非法路径：\(path)"
        case .symlinkNotAllowed(let path):
            return "工作流包禁止包含符号链接：\(path)"
        case .duplicateEntry(let path):
            return "工作流包包含重复条目：\(path)"
        case .unsupportedCompression(let method):
            return "工作流包使用了不支持的压缩方式：\(method)"
        case .decompressionFailed(let path):
            return "解压条目失败：\(path)"
        }
    }
}

public struct ZipArchiveEntry: Sendable, Equatable {
    public let name: String
    public let uncompressedSize: UInt32
    public let data: Data
}

/// Pure-Swift Central Directory ZIP reader with strict security bounds (500 MB limit, no path traversal, no symlinks, no duplicates).
public enum ZipArchiveReader {
    public static let maxArchiveBytes: Int = 500 * 1024 * 1024
    private static let eocdSignature: UInt32 = 0x06054b50
    private static let centralDirSignature: UInt32 = 0x02014b50
    private static let localHeaderSignature: UInt32 = 0x04034b50

    public static func readEntries(from archiveData: Data, maxBytes: Int = maxArchiveBytes) throws -> [String: ZipArchiveEntry] {
        guard archiveData.count <= maxBytes + 1024 * 1024 else {
            throw ZipArchiveError.sizeLimitExceeded
        }
        guard archiveData.count >= 22 else {
            throw ZipArchiveError.invalidArchive("文件过小")
        }

        return try archiveData.withUnsafeBytes { buffer in
            try readDirectory(buffer.bindMemory(to: UInt8.self), maxBytes: maxBytes)
        }
    }

    private static func readDirectory(_ bytes: UnsafeBufferPointer<UInt8>, maxBytes: Int) throws -> [String: ZipArchiveEntry] {
        guard let eocdOffset = findEOCDOffset(in: bytes) else {
            throw ZipArchiveError.invalidArchive("未找到 Central Directory 结束标记")
        }

        let totalEntries = Int(readUInt16(bytes, at: eocdOffset + 10))
        let centralDirSize = Int(readUInt32(bytes, at: eocdOffset + 12))
        let centralDirOffset = Int(readUInt32(bytes, at: eocdOffset + 16))

        guard centralDirOffset >= 0,
              centralDirSize >= 0,
              centralDirOffset + centralDirSize <= bytes.count else {
            throw ZipArchiveError.invalidArchive("Central Directory 越界")
        }

        var cursor = centralDirOffset
        var totalUncompressed: Int64 = 0
        var result: [String: ZipArchiveEntry] = [:]

        for _ in 0..<totalEntries {
            try Task.checkCancellation()
            guard cursor + 46 <= centralDirOffset + centralDirSize else {
                throw ZipArchiveError.invalidArchive("Central Directory 条目不完整")
            }
            guard readUInt32(bytes, at: cursor) == centralDirSignature else {
                throw ZipArchiveError.invalidArchive("Central Directory 签名无效")
            }

            let versionMadeBy = readUInt16(bytes, at: cursor + 4)
            let compressionMethod = readUInt16(bytes, at: cursor + 10)
            let compressedSize = Int(readUInt32(bytes, at: cursor + 20))
            let uncompressedSize = readUInt32(bytes, at: cursor + 24)
            let nameLength = Int(readUInt16(bytes, at: cursor + 28))
            let extraLength = Int(readUInt16(bytes, at: cursor + 30))
            let commentLength = Int(readUInt16(bytes, at: cursor + 32))
            let externalAttributes = readUInt32(bytes, at: cursor + 38)
            let localHeaderOffset = Int(readUInt32(bytes, at: cursor + 42))

            let nameStart = cursor + 46
            let nameEnd = nameStart + nameLength
            guard nameEnd + extraLength + commentLength <= centralDirOffset + centralDirSize else {
                throw ZipArchiveError.invalidArchive("文件名字段越界")
            }

            guard let entryName = String(bytes: bytes[nameStart..<nameEnd], encoding: .utf8) else {
                throw ZipArchiveError.invalidArchive("条目名称不是有效的 UTF-8")
            }

            cursor = nameEnd + extraLength + commentLength

            try validateEntryPath(entryName)

            // Reject symbolic links encoded with Unix mode bits in external attributes.
            let creatorOS = versionMadeBy >> 8
            let unixMode = (externalAttributes >> 16) & 0o170000
            if creatorOS == 3 && unixMode == 0o120000 {
                throw ZipArchiveError.symlinkNotAllowed(entryName)
            }

            if result[entryName] != nil {
                throw ZipArchiveError.duplicateEntry(entryName)
            }

            // Skip explicit directory entries after path/duplicate/symlink checks.
            if entryName.hasSuffix("/") {
                continue
            }

            totalUncompressed += Int64(uncompressedSize)
            if totalUncompressed > Int64(maxBytes) {
                throw ZipArchiveError.sizeLimitExceeded
            }

            guard localHeaderOffset >= 0, localHeaderOffset + 30 <= bytes.count else {
                throw ZipArchiveError.invalidArchive("Local File Header 越界")
            }
            guard readUInt32(bytes, at: localHeaderOffset) == localHeaderSignature else {
                throw ZipArchiveError.invalidArchive("Local File Header 签名无效")
            }

            let localNameLen = Int(readUInt16(bytes, at: localHeaderOffset + 26))
            let localExtraLen = Int(readUInt16(bytes, at: localHeaderOffset + 28))
            let dataStart = localHeaderOffset + 30 + localNameLen + localExtraLen
            let dataEnd = dataStart + compressedSize
            guard dataStart >= 0, dataEnd <= bytes.count else {
                throw ZipArchiveError.invalidArchive("压缩数据范围越界")
            }

            let rawPayload = Data(bytes[dataStart..<dataEnd])
            let entryData: Data
            switch compressionMethod {
            case 0:
                guard rawPayload.count == Int(uncompressedSize) else {
                    throw ZipArchiveError.invalidArchive("未压缩条目长度不匹配")
                }
                entryData = rawPayload
            case 8:
                entryData = try inflateRawDeflate(rawPayload, expectedSize: Int(uncompressedSize), entryName: entryName)
            default:
                throw ZipArchiveError.unsupportedCompression(compressionMethod)
            }

            result[entryName] = ZipArchiveEntry(
                name: entryName,
                uncompressedSize: uncompressedSize,
                data: entryData
            )
        }

        return result
    }

    private static func validateEntryPath(_ name: String) throws {
        if name.isEmpty || name.hasPrefix("/") || name.contains("\\") || name.contains("\0") {
            throw ZipArchiveError.illegalPath(name)
        }
        let segments = name.split(separator: "/")
        for segment in segments {
            if segment == ".." || segment == "." {
                throw ZipArchiveError.illegalPath(name)
            }
        }
    }

    private static func inflateRawDeflate(_ compressed: Data, expectedSize: Int, entryName: String) throws -> Data {
        if expectedSize == 0 {
            return Data()
        }
        let destinationCapacity = max(expectedSize, 1)
        var destination = Data(count: destinationCapacity)
        let decodedCount: Int = compressed.withUnsafeBytes { srcPtr in
            destination.withUnsafeMutableBytes { dstPtr in
                guard let srcBase = srcPtr.bindMemory(to: UInt8.self).baseAddress,
                      let dstBase = dstPtr.bindMemory(to: UInt8.self).baseAddress else {
                    return 0
                }
                return compression_decode_buffer(
                    dstBase,
                    destinationCapacity,
                    srcBase,
                    compressed.count,
                    nil,
                    COMPRESSION_ZLIB
                )
            }
        }
        guard decodedCount == expectedSize else {
            throw ZipArchiveError.decompressionFailed(entryName)
        }
        return destination
    }

    private static func findEOCDOffset(in bytes: UnsafeBufferPointer<UInt8>) -> Int? {
        let minOffset = max(0, bytes.count - 65_557)
        var offset = bytes.count - 22
        while offset >= minOffset {
            if readUInt32(bytes, at: offset) == eocdSignature {
                let commentLength = Int(readUInt16(bytes, at: offset + 20))
                if offset + 22 + commentLength == bytes.count {
                    return offset
                }
            }
            offset -= 1
        }
        return nil
    }

    private static func readUInt16(_ bytes: UnsafeBufferPointer<UInt8>, at offset: Int) -> UInt16 {
        UInt16(bytes[offset]) | (UInt16(bytes[offset + 1]) << 8)
    }

    private static func readUInt32(_ bytes: UnsafeBufferPointer<UInt8>, at offset: Int) -> UInt32 {
        UInt32(bytes[offset])
            | (UInt32(bytes[offset + 1]) << 8)
            | (UInt32(bytes[offset + 2]) << 16)
            | (UInt32(bytes[offset + 3]) << 24)
    }
}
