import Foundation

public struct EngineHandshake: Sendable, Equatable, Codable {
    public let type: String
    public let host: String
    public let port: Int
    public let pid: Int32
    public let processInstanceId: String
    public let version: String
    public let sessionAuthEnabled: Bool
}

public struct EngineStatusResponse: Sendable, Equatable, Codable {
    public struct Payload: Sendable, Equatable, Codable {
        public let ok: Bool
        public let version: String
        public let processInstanceId: String
        public let sessionAuthEnabled: Bool?
        public let storageRootSource: String?
    }

    public let success: Bool
    public let data: Payload?
}

public struct SSEEventFrame: Sendable, Equatable {
    public let event: String
    public let data: String

    public init(event: String, data: String) {
        self.event = event
        self.data = data
    }
}

/// Incremental SSE event parser matching backend `/api/execute/stream` and `/api/agent/chat` frames.
public struct SSEEventParser: Sendable {
    private var buffer = ""

    public init() {}

    public mutating func feed(_ chunk: String) -> [SSEEventFrame] {
        buffer.append(chunk.replacingOccurrences(of: "\r\n", with: "\n"))
        var frames: [SSEEventFrame] = []

        while let range = buffer.range(of: "\n\n") {
            let rawBlock = String(buffer[..<range.lowerBound])
            buffer.removeSubrange(..<range.upperBound)

            var eventName = "message"
            var dataLines: [String] = []
            for line in rawBlock.split(separator: "\n", omittingEmptySubsequences: false) {
                if line.hasPrefix(":") { continue }
                if line.hasPrefix("event:") {
                    eventName = line.dropFirst("event:".count).trimmingCharacters(in: .whitespaces)
                } else if line.hasPrefix("data:") {
                    let payload = line.dropFirst("data:".count)
                    dataLines.append(payload.hasPrefix(" ") ? String(payload.dropFirst()) : String(payload))
                }
            }
            if !dataLines.isEmpty {
                frames.append(SSEEventFrame(event: eventName, data: dataLines.joined(separator: "\n")))
            }
        }

        return frames
    }
}

public enum StudioAPIError: Error, LocalizedError, Equatable {
    case invalidEndpoint(String)
    case httpStatus(Int, String)
    case handshakeMismatch

    public var errorDescription: String? {
        switch self {
        case .invalidEndpoint(let path):
            return "无效的本地引擎接口路径：\(path)"
        case .httpStatus(let code, let detail):
            return "本地引擎返回 HTTP \(code)：\(detail)"
        case .handshakeMismatch:
            return "本地引擎握手校验失败：子进程实例标识不匹配"
        }
    }
}

/// Loopback HTTP client for communicating with the local SueLr engine.
/// Always sends session credentials via HTTP headers and never places tokens in URLs.
public struct StudioAPIClient: Sendable {
    public let baseURL: URL
    public let sessionToken: String?
    private let session: URLSession

    public init(baseURL: URL, sessionToken: String?, session: URLSession = .shared) {
        self.baseURL = baseURL
        self.sessionToken = sessionToken?.trimmingCharacters(in: .whitespacesAndNewlines)
        self.session = session
    }

    public func makeRequest(path: String, method: String = "GET", body: Data? = nil, contentType: String? = nil) throws -> URLRequest {
        let normalizedPath = path.hasPrefix("/") ? String(path.dropFirst()) : path
        guard baseURL.scheme == "http", ["127.0.0.1", "localhost", "[::1]"].contains(baseURL.host),
              let url = URL(string: normalizedPath, relativeTo: baseURL)?.absoluteURL,
              url.scheme == baseURL.scheme, url.host == baseURL.host, url.port == baseURL.port,
              url.user == nil, url.password == nil, url.path.hasPrefix("/api/") else {
            throw StudioAPIError.invalidEndpoint(path)
        }
        var request = URLRequest(url: url)
        request.httpMethod = method
        request.httpBody = body
        if let contentType {
            request.setValue(contentType, forHTTPHeaderField: "Content-Type")
        }
        if let token = sessionToken, !token.isEmpty {
            request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
            request.setValue(token, forHTTPHeaderField: "X-Studio-Session-Token")
        }
        return request
    }

    public func fetchStatus() async throws -> EngineStatusResponse.Payload {
        let request = try makeRequest(path: "/api/status", method: "GET")
        let (data, response) = try await session.data(for: request)
        guard let http = response as? HTTPURLResponse else {
            throw StudioAPIError.httpStatus(0, "无有效 HTTP 响应")
        }
        guard (200..<300).contains(http.statusCode) else {
            let text = String(data: data, encoding: .utf8) ?? ""
            throw StudioAPIError.httpStatus(http.statusCode, text)
        }
        let decoded = try JSONDecoder().decode(EngineStatusResponse.self, from: data)
        guard decoded.success, let payload = decoded.data else {
            throw StudioAPIError.httpStatus(http.statusCode, "状态响应缺少 data")
        }
        return payload
    }

    public func fetchMediaData(relativeAPIPath: String) async throws -> Data {
        let request = try makeRequest(path: relativeAPIPath, method: "GET")
        let (data, response) = try await session.data(for: request)
        guard let http = response as? HTTPURLResponse else {
            throw StudioAPIError.httpStatus(0, "无有效 HTTP 响应")
        }
        guard (200..<300).contains(http.statusCode) else {
            let text = String(data: data, encoding: .utf8) ?? ""
            throw StudioAPIError.httpStatus(http.statusCode, text)
        }
        return data
    }
}
