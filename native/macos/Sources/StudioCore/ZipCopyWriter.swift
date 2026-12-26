import Foundation
import zlib

/// Emit ZIP32 stored entries from the validated import or rebuilt archive manifest.
enum ZipCopyWriter {
    static func writeArchive(workflow: Data, assets: [InspectedArchiveAsset], to file: FileHandle) throws {
        var entries: [String: ZipArchiveEntry] = [
            "workflow.json": ZipArchiveEntry(name: "workflow.json", uncompressedSize: UInt32(workflow.count), data: workflow),
        ]
        var manifest: [WorkflowArchiveManifestAsset] = []
        manifest.reserveCapacity(assets.count)
        for (index, asset) in assets.enumerated() {
            let safeName = WorkflowArchiveInspector.safeArchiveName(asset.fileName)
            let entryPath = "assets/\(index + 1)-\(safeName)"
            entries[entryPath] = ZipArchiveEntry(
                name: entryPath,
                uncompressedSize: UInt32(asset.data.count),
                data: asset.data
            )
            manifest.append(WorkflowArchiveManifestAsset(
                url: asset.url,
                entry: entryPath,
                fileName: safeName,
                type: asset.mimeType
            ))
        }
        let encoder = JSONEncoder()
        encoder.outputFormatting = [.withoutEscapingSlashes]
        let manifestData = try encoder.encode(manifest)
        entries["assets.json"] = ZipArchiveEntry(
            name: "assets.json",
            uncompressedSize: UInt32(manifestData.count),
            data: manifestData
        )
        try write(entries, workflow: workflow, to: file)
    }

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
