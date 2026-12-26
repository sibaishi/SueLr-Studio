import Foundation
import zlib

/// Emit ZIP32 stored entries from the validated import. Stream media directly to the file.
enum ZipCopyWriter {
    static func write(_ entries: [String: ZipArchiveEntry], workflow: Data, to file: FileHandle) throws {
        guard entries.count < UInt16.max else { throw ZipArchiveError.sizeLimitExceeded }
        var directory = Data()
        var offset = 0
        var total = 0
        for entry in entries.values.sorted(by: { $0.name < $1.name }) {
            let name = Data(entry.name.utf8)
            let bytes = entry.name == "workflow.json" ? workflow : entry.data
            total += bytes.count
            guard total <= ZipArchiveReader.maxArchiveBytes, name.count <= UInt16.max else {
                throw ZipArchiveError.sizeLimitExceeded
            }
            let crc = bytes.withUnsafeBytes {
                crc32(0, $0.bindMemory(to: UInt8.self).baseAddress, UInt32(bytes.count))
            }
            // Shared local/central fields: version, UTF-8, Store, DOS epoch, CRC, sizes and lengths.
            var fields = Data()
            fields.words([20, 0x0800, 0, 0, 0x0021])
            fields.dwords([UInt32(crc), UInt32(bytes.count), UInt32(bytes.count)])
            fields.words([UInt16(name.count), 0])
            var header = Data()
            header.dwords([0x04034b50])
            header.append(fields)
            header.append(name)
            directory.dwords([0x02014b50])
            directory.words([20])
            directory.append(fields)
            directory.words([0, 0, 0])
            directory.dwords([0, UInt32(offset)])
            directory.append(name)
            offset += header.count + bytes.count
            guard offset + directory.count + 22 <= ZipArchiveReader.maxArchiveBytes + 1024 * 1024 else {
                throw ZipArchiveError.sizeLimitExceeded
            }
            try file.write(contentsOf: header)
            try file.write(contentsOf: bytes)
        }
        let count = UInt16(entries.count)
        let size = UInt32(directory.count)
        directory.dwords([0x06054b50])
        directory.words([0, 0, count, count])
        directory.dwords([size, UInt32(offset)])
        directory.words([0])
        try file.write(contentsOf: directory)
    }
}

private extension Data {
    mutating func words(_ values: [UInt16]) {
        for value in values { Swift.withUnsafeBytes(of: value.littleEndian) { append(contentsOf: $0) } }
    }

    mutating func dwords(_ values: [UInt32]) {
        for value in values { Swift.withUnsafeBytes(of: value.littleEndian) { append(contentsOf: $0) } }
    }
}
