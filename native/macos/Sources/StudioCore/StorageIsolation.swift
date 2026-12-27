import Foundation

public struct LegacyElectronLibrarySummary: Sendable, Equatable {
    public let directoryURL: URL
    public let exists: Bool
    public let workflowFileCount: Int
}

/// Canonical isolated storage paths for the macOS native client.
/// Uses an independent App Support root and Bundle ID so it never mutates Electron's `SueLr-Studio` data root.
public struct MacNativeStorageLayout: Sendable, Equatable {
    public static let bundleIdentifier = "com.suelr.studio.macos"
    public static let nativeAppSupportDirectoryName = "SueLr-Studio-Mac"
    public static let legacyElectronDirectoryName = "SueLr-Studio"
    static let nativeLibraryMarker = ".suelr-native-library"
    private static let activeRootPreference = "suelr.native.activeStorageRoot"

    public let rootDirectory: URL
    public let configDirectory: URL
    public let bootstrapFile: URL
    public let logsDirectory: URL
    public let draftsDirectory: URL
    public let legacyElectronRoot: URL
    public let requiresExistingLibrary: Bool

    public init(rootDirectory: URL, legacyElectronRoot: URL? = nil, requiresExistingLibrary: Bool = false) {
        let normalizedRoot = rootDirectory.standardizedFileURL
        self.rootDirectory = normalizedRoot
        self.requiresExistingLibrary = requiresExistingLibrary
        self.configDirectory = normalizedRoot.appendingPathComponent("config", isDirectory: true)
        self.bootstrapFile = self.configDirectory.appendingPathComponent("bootstrap.json", isDirectory: false)
        self.logsDirectory = normalizedRoot.appendingPathComponent("logs", isDirectory: true)
        self.draftsDirectory = normalizedRoot.appendingPathComponent("drafts", isDirectory: true)
        if let legacyElectronRoot {
            self.legacyElectronRoot = legacyElectronRoot.standardizedFileURL
        } else {
            let appSupport = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first
                ?? FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent("Library/Application Support", isDirectory: true)
            self.legacyElectronRoot = appSupport
                .appendingPathComponent(Self.legacyElectronDirectoryName, isDirectory: true)
                .standardizedFileURL
        }
    }

    public static func defaultLayout(fileManager: FileManager = .default) -> MacNativeStorageLayout {
        let appSupport = fileManager.urls(for: .applicationSupportDirectory, in: .userDomainMask).first
            ?? fileManager.homeDirectoryForCurrentUser.appendingPathComponent("Library/Application Support", isDirectory: true)
        let nativeRoot = appSupport.appendingPathComponent(nativeAppSupportDirectoryName, isDirectory: true)
        let legacyRoot = appSupport.appendingPathComponent(legacyElectronDirectoryName, isDirectory: true)
        return MacNativeStorageLayout(rootDirectory: nativeRoot, legacyElectronRoot: legacyRoot)
    }

    public static func activeLayout(defaults: UserDefaults = .standard) -> MacNativeStorageLayout {
        let fallback = defaultLayout()
        guard let path = defaults.string(forKey: activeRootPreference), path.hasPrefix("/") else { return fallback }
        return MacNativeStorageLayout(rootDirectory: URL(fileURLWithPath: path, isDirectory: true),
                                      legacyElectronRoot: fallback.legacyElectronRoot, requiresExistingLibrary: true)
    }

    public func rememberAsActive(defaults: UserDefaults = .standard) {
        if requiresExistingLibrary {
            defaults.set(rootDirectory.path, forKey: Self.activeRootPreference)
        } else {
            defaults.removeObject(forKey: Self.activeRootPreference)
        }
    }

    public var isAvailable: Bool {
        guard requiresExistingLibrary else { return true }
        let marker = rootDirectory.appendingPathComponent(Self.nativeLibraryMarker)
        return (try? marker.resourceValues(forKeys: [.isRegularFileKey, .isSymbolicLinkKey]))
            .map { $0.isRegularFile == true && $0.isSymbolicLink != true } ?? false
    }

    public func requireAvailable() throws {
        guard isAvailable else { throw NativeLibraryTransfer.TransferError.sourceUnavailable }
    }

    /// Environment variables passed to the managed local Node engine to guarantee strict storage and session isolation.
    public func engineEnvironment(
        sessionToken: String,
        baseEnvironment: [String: String] = ProcessInfo.processInfo.environment
    ) -> [String: String] {
        var env = baseEnvironment
        for key in ["APP_STORAGE_DIR", "APP_FRONTEND_DIST", "APP_EMBEDDED_BACKEND", "NODE_OPTIONS", "NODE_PATH"] {
            env.removeValue(forKey: key)
        }
        env["APP_NATIVE_SESSION_KEYS"] = "1"
        env["APP_EXIT_ON_STDIN_CLOSE"] = "1"
        env["APP_HOST"] = "127.0.0.1"
        env["APP_PORT"] = "0"
        env["APP_CONFIG_DIR"] = rootDirectory.path
        env["APP_STORAGE_BOOTSTRAP_FILE"] = bootstrapFile.path
        env["APP_DISABLE_LEGACY_STORAGE_MIGRATION"] = "1"
        env["APP_SESSION_TOKEN"] = sessionToken
        env["APP_ENGINE_READY_STDOUT"] = "1"
        return env
    }

    /// Read-only inspection of the Electron library directory. Never creates, writes, or modifies any file.
    public func probeLegacyElectronLibrary(fileManager: FileManager = .default) -> LegacyElectronLibrarySummary {
        struct LegacyBootstrap: Decodable { let storageRootOverride: String? }
        let bootstrap = legacyElectronRoot.appendingPathComponent("config/bootstrap.json")
        let configured = (try? Data(contentsOf: bootstrap))
            .flatMap { try? JSONDecoder().decode(LegacyBootstrap.self, from: $0) }?
            .storageRootOverride?.trimmingCharacters(in: .whitespacesAndNewlines)
        let electronRoot = configured.flatMap { path in
            path.hasPrefix("/") ? URL(fileURLWithPath: path, isDirectory: true).standardizedFileURL : nil
        } ?? legacyElectronRoot
        var isDir: ObjCBool = false
        let exists = fileManager.fileExists(atPath: electronRoot.path, isDirectory: &isDir) && isDir.boolValue
        guard exists else {
            return LegacyElectronLibrarySummary(directoryURL: electronRoot, exists: false, workflowFileCount: 0)
        }
        let workflowsDir = electronRoot.appendingPathComponent("workflows", isDirectory: true)
        let entries = (try? fileManager.contentsOfDirectory(at: workflowsDir, includingPropertiesForKeys: [.isRegularFileKey],
                                                            options: [.skipsHiddenFiles])) ?? []
        let count = entries.filter {
            $0.pathExtension.lowercased() == "json" && (try? $0.resourceValues(forKeys: [.isRegularFileKey]).isRegularFile) == true
        }.count
        return LegacyElectronLibrarySummary(directoryURL: electronRoot, exists: true, workflowFileCount: count)
    }
}
