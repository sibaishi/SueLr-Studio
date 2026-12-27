import Foundation
import Security

public enum EngineProcessError: Error, LocalizedError {
    case missingNodeExecutable(String)
    case missingBackendEntry(String)
    case startupTimeout(String)
    case exitedPrematurely(Int32, String)
    case handshakeIdentityMismatch

    public var errorDescription: String? {
        switch self {
        case .missingNodeExecutable(let path):
            return "未找到 Node 可执行文件：\(path)"
        case .missingBackendEntry(let path):
            return "未找到后端入口文件：\(path)"
        case .startupTimeout(let stderr):
            return "本地引擎启动超时：\(stderr)"
        case .exitedPrematurely(let code, let stderr):
            return "本地引擎提前退出（退出码 \(code)）：\(stderr)"
        case .handshakeIdentityMismatch:
            return "本地引擎启动握手失败：子进程身份校验不通过"
        }
    }
}

public struct RunningEngineConnection: Sendable, Equatable {
    public let baseURL: URL
    public let port: Int
    public let pid: Int32?
    public let processInstanceId: String
    public let sessionToken: String?
    public let isExternalDebugEngine: Bool
}

private final class HandshakeState: @unchecked Sendable {
    private let lock = NSLock()
    private var settled = false
    private var stdoutBuffer = ""
    private var stderrBuffer = ""
    private let stdoutPipe: Pipe
    private let stderrPipe: Pipe
    private let continuation: CheckedContinuation<EngineHandshake, Error>

    init(
        stdoutPipe: Pipe,
        stderrPipe: Pipe,
        continuation: CheckedContinuation<EngineHandshake, Error>
    ) {
        self.stdoutPipe = stdoutPipe
        self.stderrPipe = stderrPipe
        self.continuation = continuation
    }

    func appendStdout(_ chunk: String) -> [String] {
        lock.withLock {
            stdoutBuffer.append(chunk)
            let lines = stdoutBuffer.split(separator: "\n", omittingEmptySubsequences: false).map(String.init)
            if !stdoutBuffer.hasSuffix("\n"), let last = lines.last {
                stdoutBuffer = last
            } else {
                stdoutBuffer = ""
            }
            return lines
        }
    }

    func appendStderr(_ chunk: String) {
        lock.withLock {
            stderrBuffer.append(chunk)
        }
    }

    func currentStderr() -> String {
        lock.withLock { stderrBuffer }
    }

    func finish(_ result: Result<EngineHandshake, Error>) {
        let shouldResume = lock.withLock { () -> Bool in
            guard !settled else { return false }
            settled = true
            return true
        }
        guard shouldResume else { return }

        // Keep draining logs while the child runs, otherwise its pipe can fill.
        for pipe in [stdoutPipe, stderrPipe] {
            pipe.fileHandleForReading.readabilityHandler = { handle in
                if handle.availableData.isEmpty { handle.readabilityHandler = nil }
            }
        }
        continuation.resume(with: result)
    }
}

/// Manages a dedicated loopback Node engine subprocess with per-launch session credentials and strict storage isolation.
public final class EngineProcess: @unchecked Sendable {
    private let lock = NSLock()
    private var managedProcess: Process?
    private var activeConnection: RunningEngineConnection?

    public init() {}

    deinit {
        stop()
    }

    public static func generateSessionToken(byteCount: Int = 32) -> String {
        var bytes = [UInt8](repeating: 0, count: byteCount)
        let status = SecRandomCopyBytes(kSecRandomDefault, byteCount, &bytes)
        if status != errSecSuccess {
            for idx in bytes.indices {
                bytes[idx] = UInt8.random(in: 0...255)
            }
        }
        return bytes.map { String(format: "%02x", $0) }.joined()
    }

    public var currentConnection: RunningEngineConnection? {
        lock.withLock { activeConnection }
    }

    private func setActiveConnection(_ connection: RunningEngineConnection?) {
        lock.withLock {
            activeConnection = connection
        }
    }

    private func setManagedProcess(_ process: Process?) {
        lock.withLock {
            managedProcess = process
        }
    }

    /// Attaches to an explicit developer debug engine URL without taking ownership of its process lifecycle.
    public func attachExternalDebugEngine(baseURL: URL, sessionToken: String? = nil) async throws -> RunningEngineConnection {
        let client = StudioAPIClient(baseURL: baseURL, sessionToken: sessionToken)
        let status = try await client.fetchStatus()
        let connection = RunningEngineConnection(
            baseURL: baseURL,
            port: baseURL.port ?? 3001,
            pid: nil,
            processInstanceId: status.processInstanceId,
            sessionToken: sessionToken,
            isExternalDebugEngine: true
        )
        setActiveConnection(connection)
        return connection
    }

    public struct ResolvedEngineLaunchTarget: Sendable, Equatable {
        public let nodeExecutableURL: URL
        public let backendEntryURL: URL
        public let isDevFallback: Bool
    }

    /// Resolves engine paths for app startup: prefers the signed `.app` bundle layout and
    /// only falls back to explicit developer env vars (`SUELR_NATIVE_DEV_NODE` / `SUELR_NATIVE_DEV_BACKEND`)
    /// when running outside a packaged app bundle (e.g. `npm run native:dev`).
    public static func resolveLaunchTarget(
        bundle: Bundle = .main,
        environment: [String: String] = ProcessInfo.processInfo.environment,
        fileManager: FileManager = .default
    ) throws -> ResolvedEngineLaunchTarget {
        if let contents = bundle.resourceURL?.deletingLastPathComponent() {
            let bundledNode = contents.appendingPathComponent("Helpers/node")
            let bundledBackend = contents.appendingPathComponent("Resources/engine/backend/server.ts")
            if fileManager.isExecutableFile(atPath: bundledNode.path),
               fileManager.fileExists(atPath: bundledBackend.path) {
                return ResolvedEngineLaunchTarget(
                    nodeExecutableURL: bundledNode,
                    backendEntryURL: bundledBackend,
                    isDevFallback: false
                )
            }
        }

        if bundle.bundleURL.pathExtension.lowercased() != "app",
           let devNode = environment["SUELR_NATIVE_DEV_NODE"]?.trimmingCharacters(in: .whitespacesAndNewlines),
           !devNode.isEmpty,
           let devBackend = environment["SUELR_NATIVE_DEV_BACKEND"]?.trimmingCharacters(in: .whitespacesAndNewlines),
           !devBackend.isEmpty {
            return ResolvedEngineLaunchTarget(
                nodeExecutableURL: URL(fileURLWithPath: devNode),
                backendEntryURL: URL(fileURLWithPath: devBackend),
                isDevFallback: true
            )
        }

        guard let contents = bundle.resourceURL?.deletingLastPathComponent() else {
            throw EngineProcessError.missingNodeExecutable("请使用原生应用包")
        }
        return ResolvedEngineLaunchTarget(
            nodeExecutableURL: contents.appendingPathComponent("Helpers/node"),
            backendEntryURL: contents.appendingPathComponent("Resources/engine/backend/server.ts"),
            isDevFallback: false
        )
    }

    public func startBundled(
        storageLayout: MacNativeStorageLayout,
        bundle: Bundle = .main,
        environment: [String: String] = ProcessInfo.processInfo.environment
    ) async throws -> RunningEngineConnection {
        let target = try Self.resolveLaunchTarget(bundle: bundle, environment: environment)
        return try await startManaged(
            nodeExecutableURL: target.nodeExecutableURL,
            backendEntryURL: target.backendEntryURL,
            storageLayout: storageLayout
        )
    }

    /// Starts a managed loopback engine subprocess on an ephemeral port with isolated storage and per-launch session token.
    public func startManaged(
        nodeExecutableURL: URL,
        backendEntryURL: URL,
        storageLayout: MacNativeStorageLayout,
        timeoutSeconds: TimeInterval = 12
    ) async throws -> RunningEngineConnection {
        try storageLayout.requireAvailable()
        stop()

        guard FileManager.default.isExecutableFile(atPath: nodeExecutableURL.path) else {
            throw EngineProcessError.missingNodeExecutable(nodeExecutableURL.path)
        }
        guard FileManager.default.fileExists(atPath: backendEntryURL.path) else {
            throw EngineProcessError.missingBackendEntry(backendEntryURL.path)
        }

        let sessionToken = Self.generateSessionToken()
        let process = Process()
        process.executableURL = nodeExecutableURL
        process.arguments = ["--experimental-strip-types", backendEntryURL.path]
        process.currentDirectoryURL = backendEntryURL.deletingLastPathComponent()
        process.environment = storageLayout.engineEnvironment(sessionToken: sessionToken)

        let stdoutPipe = Pipe()
        let stderrPipe = Pipe()
        process.standardInput = Pipe()
        process.standardOutput = stdoutPipe
        process.standardError = stderrPipe

        try process.run()
        setManagedProcess(process)

        do {
            let handshake = try await waitForHandshake(
                process: process,
                stdoutPipe: stdoutPipe,
                stderrPipe: stderrPipe,
                timeoutSeconds: timeoutSeconds
            )

            guard handshake.host == "127.0.0.1", (1...65535).contains(handshake.port), handshake.pid == process.processIdentifier, handshake.sessionAuthEnabled else {
                throw EngineProcessError.handshakeIdentityMismatch
            }

            let baseURL = URL(string: "http://\(handshake.host):\(handshake.port)")!
            let client = StudioAPIClient(baseURL: baseURL, sessionToken: sessionToken)
            let status = try await client.fetchStatus()
            guard status.processInstanceId == handshake.processInstanceId, status.sessionAuthEnabled == true else {
                throw EngineProcessError.handshakeIdentityMismatch
            }

            let connection = RunningEngineConnection(
                baseURL: baseURL,
                port: handshake.port,
                pid: handshake.pid,
                processInstanceId: handshake.processInstanceId,
                sessionToken: sessionToken,
                isExternalDebugEngine: false
            )
            setActiveConnection(connection)
            return connection
        } catch {
            stop()
            throw error
        }
    }

    /// Stops only the managed child engine process; external debug engines are never terminated.
    public func stop() {
        let process = lock.withLock { () -> Process? in
            let current = managedProcess
            managedProcess = nil
            activeConnection = nil
            return current
        }

        guard let process else { return }
        if process.isRunning {
            try? (process.standardInput as? Pipe)?.fileHandleForWriting.close()
            process.terminate()
            let deadline = Date().addingTimeInterval(3.0)
            while process.isRunning && Date() < deadline {
                Thread.sleep(forTimeInterval: 0.05)
            }
            if process.isRunning {
                kill(process.processIdentifier, SIGKILL)
            }
        }
    }

    private func waitForHandshake(
        process: Process,
        stdoutPipe: Pipe,
        stderrPipe: Pipe,
        timeoutSeconds: TimeInterval
    ) async throws -> EngineHandshake {
        try await withCheckedThrowingContinuation { continuation in
            let state = HandshakeState(
                stdoutPipe: stdoutPipe,
                stderrPipe: stderrPipe,
                continuation: continuation
            )

            stdoutPipe.fileHandleForReading.readabilityHandler = { handle in
                let data = handle.availableData
                guard !data.isEmpty, let chunk = String(data: data, encoding: .utf8) else { return }
                let lines = state.appendStdout(chunk)
                for line in lines {
                    let trimmed = line.trimmingCharacters(in: .whitespacesAndNewlines)
                    guard trimmed.hasPrefix("{"), let lineData = trimmed.data(using: .utf8) else { continue }
                    if let decoded = try? JSONDecoder().decode(EngineHandshake.self, from: lineData),
                       decoded.type == "suelr-engine-ready" {
                        state.finish(.success(decoded))
                        return
                    }
                }
            }

            stderrPipe.fileHandleForReading.readabilityHandler = { handle in
                let data = handle.availableData
                guard !data.isEmpty, let chunk = String(data: data, encoding: .utf8) else { return }
                state.appendStderr(chunk)
            }

            process.terminationHandler = { terminated in
                state.finish(.failure(EngineProcessError.exitedPrematurely(terminated.terminationStatus, state.currentStderr())))
            }

            DispatchQueue.global().asyncAfter(deadline: .now() + timeoutSeconds) {
                state.finish(.failure(EngineProcessError.startupTimeout(state.currentStderr())))
            }
        }
    }
}
