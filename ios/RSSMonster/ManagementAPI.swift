import Foundation

struct Subscription: Decodable, Identifiable {
  let id, categoryId: Int
  let feedName, url, health: String
  let favicon, lastCrawlAt, lastSuccessfulCrawlAt, lastSuccessAt, errorMessage: String?
  var warning: Bool { ["DEGRADED", "FAILING", "DISABLED"].contains(health) }
}
struct CrawlHistory: Decodable {
  struct Check: Decodable, Identifiable {
    let id: Int
    let completedAt, status: String
    let errorCategory: String?
  }
  let recentCrawls: [Check]
}

struct SmartFolder: Codable, Identifiable, Hashable {
  var id: Int?
  var name = ""
  var query = "unread:true @lastweek sort:desc grouping:none"
  var limitCount = 50
  var markAsReadOnScroll = false
  var articleCount: Int?
  enum CodingKeys: String, CodingKey {
    case id, name, query, limitCount, markAsReadOnScroll
    case articleCount = "ArticleCount"
  }
}
struct FolderCollection: Decodable {
  var smartFolders: [SmartFolder]
  let revision: String
}
struct TransferPreview: Codable {
  struct Entry: Codable {
    let inputUrl: String
    let title, description, categoryName, connectionStatus: String?
    let alreadySubscribed, duplicateInFile: Bool
    var selectedForImport: Bool
    var duplicate: Bool { alreadySubscribed || duplicateInFile }
  }
  var subscriptions: [Entry]
}
struct ImportResult: Decodable {
  let feedsCreated, feedsFailed, feedsExisting: Int
}
struct ManagementError: LocalizedError {
  let errorDescription: String?
  init(_ message: String) { errorDescription = message }
}

extension API {
  func management<T: Decodable>(_ path: String) async throws -> T {
    try JSONDecoder().decode(T.self, from: await managementData(path))
  }
  func change(_ path: String, _ fields: [String: Any], method: String = "POST") async throws {
    _ = try await managementData(
      path, method: method, data: JSONSerialization.data(withJSONObject: fields))
  }
  func subscriptions() async throws -> [Subscription] {
    struct Result: Decodable { let feeds: [Subscription] }
    let result: Result = try await management("feeds")
    return result.feeds
  }
  func folders() async throws -> FolderCollection { try await management("smartfolders") }
  func saveFolders(_ collection: FolderCollection) async throws -> [SmartFolder] {
    struct Payload: Encodable {
      let smartFolders: [SmartFolder]
      let revision: String
    }
    struct Result: Decodable { let smartFolders: [SmartFolder] }
    let definitions = collection.smartFolders.map { folder in
      var definition = folder
      definition.articleCount = nil
      return definition
    }
    let data = try JSONEncoder().encode(
      Payload(smartFolders: definitions, revision: collection.revision))
    do {
      let result = try await managementData("smartfolders", method: "POST", data: data)
      return try JSONDecoder().decode(Result.self, from: result).smartFolders
    } catch APIError.response(409) {
      throw ManagementError(
        "Smart Folders changed on another device. Close and reopen the editor to reload.")
    } catch APIError.response(400) {
      throw ManagementError("Check your filters. Mark as read while scrolling requires Unread.")
    }
  }
  func previewOPML(_ file: Data) async throws -> TransferPreview {
    struct Job: Decodable {
      let previewId, status: String
      let preview: TransferPreview?
      let error: String?
    }
    guard file.count <= 1024 * 1024 else {
      throw ManagementError("Choose an OPML file up to 1 MB.")
    }
    let boundary = UUID().uuidString
    var body = Data(
      "--\(boundary)\r\nContent-Disposition: form-data; name=\"opmlFile\"; filename=\"subscriptions.opml\"\r\nContent-Type: application/xml\r\n\r\n"
        .utf8)
    body.append(file)
    body.append(Data("\r\n--\(boundary)--\r\n".utf8))
    let response = try await managementData(
      "opml/preview", method: "POST", data: body,
      contentType: "multipart/form-data; boundary=\(boundary)")
    var job = try JSONDecoder().decode(Job.self, from: response)
    let deadline = ContinuousClock.now.advanced(by: .seconds(300))
    while job.status == "running" && ContinuousClock.now < deadline {
      try await Task.sleep(for: .seconds(1))
      job = try await management("opml/preview/\(job.previewId)/status")
    }
    guard let preview = job.preview else {
      throw ManagementError(job.error ?? "Preview timed out. Try a smaller file.")
    }
    return preview
  }
  func importOPML(_ preview: TransferPreview) async throws -> ImportResult {
    let data = try await managementData(
      "opml/import", method: "POST", data: JSONEncoder().encode(preview))
    return try JSONDecoder().decode(ImportResult.self, from: data)
  }
}
