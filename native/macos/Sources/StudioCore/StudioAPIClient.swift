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
    let session: URLSession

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

    // MARK: - Image & Capability Extension Endpoints

    private func postJSON(path: String, payload: [String: JSONValue]?, timeout: TimeInterval = 120,
                          method: String = "POST") async throws -> JSONValue {
        let body = try payload.map { try JSONEncoder().encode(JSONValue.object($0)) }
        var request = try makeRequest(path: path, method: method, body: body, contentType: body == nil ? nil : "application/json")
        request.timeoutInterval = timeout
        let (data, response) = try await session.data(for: request)
        guard let http = response as? HTTPURLResponse else {
            throw StudioAPIError.httpStatus(0, "无有效 HTTP 响应")
        }
        let parsed = try? JSONDecoder().decode(JSONValue.self, from: data)
        guard (200..<300).contains(http.statusCode), parsed?["success"]?.boolValue == true, let resultData = parsed?["data"] else {
            let msg = parsed?["error"]?["message"]?.stringValue
                ?? parsed?["error"]?.stringValue
                ?? String(data: data, encoding: .utf8)
                ?? "请求失败"
            throw StudioAPIError.httpStatus(http.statusCode, msg)
        }
        return resultData
    }

    public func listLibraryAssets(search: String, type: String, category: String, favorites: Bool,
                                  page: Int, source: String = "all", sort: String = "newest",
                                  group: String = "none") async throws -> JSONValue {
        var url = URLComponents()
        url.path = "/api/assets"
        url.queryItems = [
            .init(name: "search", value: String(search.prefix(200))),
            .init(name: "type", value: type),
            .init(name: "category", value: category),
            .init(name: "favorite", value: favorites ? "true" : "all"),
            .init(name: "page", value: String(page)),
            .init(name: "source", value: source),
            .init(name: "sort", value: sort),
            .init(name: "group", value: group),
        ]
        return try await postJSON(path: url.string ?? "/api/assets", payload: nil, method: "GET")
    }

    public func favoriteLibraryAsset(id: String, favorite: Bool) async throws {
        _ = try await postJSON(path: "/api/assets/\(id)", payload: ["favorite": .bool(favorite)], method: "PATCH")
    }

    public func renameLibraryAsset(id: String, name: String) async throws {
        _ = try await postJSON(path: "/api/assets/\(id)", payload: ["name": .string(name)], method: "PATCH")
    }

    public func removeLibraryAssets(ids: [String]) async throws {
        _ = try await postJSON(path: "/api/assets/batch", payload: [
            "action": .string("remove"), "ids": .array(ids.map(JSONValue.string)),
        ])
    }

    public func organizeLibraryAssets(ids: [String], patch: [String: JSONValue]) async throws {
        _ = try await postJSON(path: "/api/assets/batch", payload: [
            "action": .string("edit"), "ids": .array(ids.map(JSONValue.string)), "patch": .object(patch),
        ])
    }

    public func recoverExecutionVideo(runId: String, recoveryId: String) async throws -> String {
        let allowed = CharacterSet(charactersIn: "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789._-")
        guard let run = runId.addingPercentEncoding(withAllowedCharacters: allowed),
              let recovery = recoveryId.addingPercentEncoding(withAllowedCharacters: allowed),
              !run.isEmpty, !recovery.isEmpty, ![".", ".."].contains(run), ![".", ".."].contains(recovery) else {
            throw StudioAPIError.httpStatus(400, "视频任务标识无效。")
        }
        let data = try await postJSON(path: "/api/execute/runs/\(run)/videos/\(recovery)/recover", payload: nil, timeout: 125)
        guard let output = data["output"]?.stringValue, output.hasPrefix("/api/outputs/") else {
            throw StudioAPIError.httpStatus(502, "本地引擎未返回有效的视频产物。")
        }
        return output
    }

    public func splitImageGrid(imageURL: String, rows: Int, cols: Int) async throws -> [String] {
        let data = try await postJSON(path: "/api/images/split-grid", payload: [
            "image": .string(imageURL),
            "rows": .int(Int64(rows)),
            "cols": .int(Int64(cols)),
            "format": .string("png"),
        ])
        return data["images"]?.arrayValue?.compactMap(\.stringValue) ?? []
    }

    public func stitchImages(imageURLs: [String], layout: String = "grid") async throws -> String? {
        let data = try await postJSON(path: "/api/images/stitch", payload: [
            "images": .array(imageURLs.map { .string($0) }),
            "layout": .string(layout),
            "format": .string("png"),
        ])
        return data["image"]?.stringValue
    }

    public func extractControlMap(imageURL: String, kind: String) async throws -> (imageURL: String?, colors: [String]) {
        let data = try await postJSON(path: "/api/images/extract-control", payload: [
            "image": .string(imageURL),
            "kind": .string(kind),
            "format": .string("png"),
        ])
        let img = data["image"]?.stringValue
        let hexes = data["colors"]?.arrayValue?.compactMap { $0["hex"]?.stringValue } ?? []
        return (img, hexes)
    }

    public func optimizePrompt(prompt: String, targetMode: String, action: String) async throws -> String {
        let data = try await postJSON(path: "/api/capabilities/optimize-prompt", payload: [
            "prompt": .string(prompt),
            "targetMode": .string(targetMode),
            "action": .string(action),
        ])
        guard let optimized = data["prompt"]?.stringValue, !optimized.isEmpty else {
            throw StudioAPIError.httpStatus(200, "未返回优化后的提示词")
        }
        return optimized
    }

    public func fetchReadableURL(_ urlString: String) async throws -> (title: String, content: String) {
        let data = try await postJSON(path: "/api/capabilities/fetch-url", payload: [
            "url": .string(urlString),
        ])
        let title = data["title"]?.stringValue ?? ""
        let content = data["content"]?.stringValue ?? ""
        return (title, content)
    }

    public func parseDocument(fileName: String, data: Data) async throws -> (text: String, format: String, charCount: Int) {
        let res = try await postJSON(path: "/api/capabilities/parse-document", payload: [
            "fileName": .string(fileName),
            "dataBase64": .string(data.base64EncodedString()),
        ])
        let text = res["text"]?.stringValue ?? ""
        let format = res["format"]?.stringValue ?? "text"
        let charCount = res["charCount"]?.intValue ?? text.count
        return (text, format, charCount)
    }

    public func transcribeAudio(mediaURL: String) async throws -> String {
        let res = try await postJSON(path: "/api/capabilities/transcribe-audio", payload: [
            "mediaUrl": .string(mediaURL),
        ], timeout: 180)
        guard let text = res["text"]?.stringValue, !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else {
            throw StudioAPIError.httpStatus(200, "未识别到语音文字内容")
        }
        return text
    }

    public func generatePromptVariations(
        prompt: String,
        targetMode: String = "image",
        count: Int = 4,
        dimension: String = "mixed"
    ) async throws -> [(title: String, prompt: String)] {
        let res = try await postJSON(path: "/api/capabilities/prompt-variations", payload: [
            "prompt": .string(prompt),
            "targetMode": .string(targetMode),
            "count": .int(Int64(max(2, min(8, count)))),
            "dimension": .string(dimension),
        ], timeout: 120)
        guard let arr = res["variations"]?.arrayValue, !arr.isEmpty else {
            throw StudioAPIError.httpStatus(200, "未生成任何裂变变体")
        }
        return arr.enumerated().compactMap { idx, item in
            guard let p = item["prompt"]?.stringValue?.trimmingCharacters(in: .whitespacesAndNewlines), !p.isEmpty else {
                return nil
            }
            let title = item["title"]?.stringValue?.trimmingCharacters(in: .whitespacesAndNewlines)
            return (title?.isEmpty == false ? title! : "裂变 \(idx + 1)", p)
        }
    }
}
