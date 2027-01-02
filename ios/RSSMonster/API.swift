import Foundation

struct Overview: Codable {
  let categories: [Category]
  let unreadCount: Int
  let individualUnreadCount: Int?
  let savedCount: Int
  var briefingCount: Int?
  var briefingMarkAsReadOnScroll: Bool?
}

enum SearchField: String, CaseIterable {
  case any = "All text"
  case title = "Title"
  case author = "Author"
  var icon: String {
    switch self {
    case .any: "magnifyingglass"
    case .title: "textformat"
    case .author: "person"
    }
  }
}

struct ArticleFilter: Hashable {
  var field = SearchField.any
  var expression: String {
    guard field != .any else { return search }
    let phrase = search.replacingOccurrences(of: "\"", with: " ")
    return "\(field.rawValue.lowercased()):\"\(phrase)\""
  }
  var search = ""
  var style = ReadingStyle()
  var quality: QualityFilters?
  var hours = 0
  var unreadOnly = false
}

enum Selection: Hashable, Codable {
  case all, unread, saved, search, briefing
  case tag(String)
  case category(Int)
  case folder(Int, String)
  case feed(id: Int, categoryID: Int)

  var onlineOnly: Bool {
    switch self { case .tag, .briefing: true; default: false }
  }

  var status: String {
    switch self {
    case .briefing: "briefing"
    case .unread: "unread"
    case .saved: "saved"
    default: "%"
    }
  }

  func includes(_ article: Article) -> Bool {
    switch self {
    case .unread: article.status == "unread"
    case .saved: article.savedInd == 1
    default: true
    }
  }
}

struct Category: Codable, Identifiable {
  let id: Int
  let name: String
  let unreadCount: Int
  let feeds: [Feed]
}

struct Feed: Codable, Identifiable {
  let id: Int
  let categoryId: Int
  let feedName: String
  let favicon: String?
  let unreadCount: Int
}

struct ArticleTag: Codable { let id: Int; let name: String }

struct Article: Codable, Identifiable {
  let id: Int
  let event: StoryEvent?
  let quality: Double?
  let aiAnalysisStatus: String?
  var contentSummaryBullets: [String]?
  var qualityScore: Int?
  var toneScore: Int?
  var advertisementScore: Int?
  var tags: [ArticleTag]?
  var recommendation: Recommendation?

  struct Recommendation: Codable {
    let reasons: [Reason]
    struct Reason: Codable {
      let code: String
      let sourceCount: Int?
      let island: Topic?
      struct Topic: Codable { let name: String?; let generatedLabel: String? }
    }
  }

  var analysisReady: Bool { aiAnalysisStatus == "complete" }

  struct Source: Codable {
    let id: Int?
    let feedName: String
    let feedTrust: Double?
    let favicon: String?
  }

  let feed: Source?
  let imageUrl: String?
  let publishedAt: String?
  let title: String?

  var publicationDate: Date? {
    guard let publishedAt else { return nil }
    return try? Date.ISO8601FormatStyle(includingFractionalSeconds: true).parse(publishedAt)
  }
  var status: String
  var savedInd: Int
  var openedOriginalCount: Int?
  let contentHtml: String?
  let descriptionHtml: String?
  let contentText: String?
  let descriptionText: String?
  let author: String?
  let readerPreview: String?
  let bodyDeferred: Bool?
  let url: String?

  var headline: String { if let title, !title.isEmpty { title } else { "Untitled article" } }
  var text: String {
    [contentText, descriptionText, readerPreview].compactMap { $0 }.first { !$0.isEmpty } ?? ""
  }
}

enum APIError: LocalizedError {
  case address, denied, expired, keychain, sync, duplicateFeed, invalidFeed
  case response(Int)

  var errorDescription: String? {
    switch self {
    case .duplicateFeed: "You already subscribe to this Feed."
    case .invalidFeed: "Couldn’t find a Feed at that address. Check the URL and try again."
    case .keychain: "Couldn’t access the session in Keychain."
    case .sync: "Couldn’t synchronize this article. Refresh and try again."
    case .address: "Use your RSSMonster site URL with https:// or a local http://localhost address."
    case .denied: "Sign-in failed. Check your username and password."
    case .expired: "Session expired. Sign out and reconnect."
    case .response(let status): "RSSMonster returned HTTP \(status)."
    }
  }
}

enum ArticleAction: Equatable, Codable {
  case read(Bool)
  case save(Bool)

  var inverse: ArticleAction {
    switch self {
    case .read(let value): .read(!value)
    case .save(let value): .save(!value)
    }
  }
  func changes(_ article: Article) -> Bool {
    switch self {
    case .read(let value): (article.status == "read") != value
    case .save(let value): (article.savedInd == 1) != value
    }
  }
  var description: String {
    switch self {
    case .read(true): "Marked read"
    case .read(false): "Marked unread"
    case .save(true): "Saved"
    case .save(false): "Removed from Saved"
    }
  }
}

struct API: Codable {
  let accountKey: String
  let base: URL
  var serverAddress: String { base.deletingLastPathComponent().absoluteString }
  private let token: String
  private static let session = URLSession(configuration: .ephemeral)

  static func login(address: String, username: String, password: String) async throws -> API {
    guard let url = URL(string: address), let host = url.host, !host.isEmpty,
      url.user == nil, url.password == nil, url.query == nil, url.fragment == nil,
      url.scheme == "https" || (url.scheme == "http" && ["localhost", "127.0.0.1"].contains(host))
    else { throw APIError.address }

    struct Login: Decodable {
      struct User: Decodable { let accountKey: String }
      let token: String
      let user: User
    }
    let base = url.lastPathComponent == "api" ? url : url.appending(path: "api")
    var request = URLRequest(url: base.appending(path: "auth/login"))
    request.httpMethod = "POST"
    request.setValue("application/json", forHTTPHeaderField: "Content-Type")
    request.httpBody = try JSONSerialization.data(withJSONObject: [
      "username": username, "password": password, "rememberMe": true,
    ])
    let login: Login = try await send(request)
    return API(accountKey: login.user.accountKey, base: base, token: login.token)
  }

  func setApplePush(installation: String, token: String?, alerts: Bool, badge: Bool) async throws {
    struct Result: Decodable { let subscribed: Bool }
    var body: [String: Any] = [
      "accountKey": accountKey, "installation": installation, "alerts": alerts, "badge": badge
    ]
    if let token {
      body["token"] = token
      #if DEBUG
        body["sandbox"] = true
      #else
        body["sandbox"] = false
      #endif
    }
    let result: Result = try await request(base.appending(path: "push/apple"), body: body)
    guard result.subscribed == (alerts || badge) else { throw APIError.sync }
  }

  func readingSettings() async throws -> ReadingSettings {
    try await request(base.appending(path: "setting"))
  }

  func eventArticles(_ event: StoryEvent) async throws -> [Article] {
    struct Result: Decodable { let articles: [Article] }
    let result: Result = try await request(
      base.appending(path: "events/articles"), body: ["eventId": event.id])
    return result.articles
  }

  func overview(_ style: ReadingStyle) async throws -> Overview {
    try await request(
      base.appending(path: "manager/overview"),
      body: [
        "grouping": style.events ? "event" : "none", "includeDevelopingEvents": style.developing,
      ])
  }

  private func parameters(_ selection: Selection, _ filter: ArticleFilter, _ since: Date?)
    -> [URLQueryItem]
  {
    var categoryID = "%"
    var feedID = "%"
    if case .feed(let id, let category) = selection {
      categoryID = String(category)
      feedID = String(id)
    }
    if case .category(let id) = selection { categoryID = String(id) }
    var query = [
      URLQueryItem(name: "categoryId", value: categoryID),
      URLQueryItem(name: "feedId", value: feedID),
      URLQueryItem(name: "status", value: filter.unreadOnly ? "unread" : selection.status),
      URLQueryItem(name: "sort", value: filter.style.order.rawValue),
      URLQueryItem(name: "grouping", value: filter.style.events ? "event" : "none"),
      URLQueryItem(name: "persistSettings", value: "false"),
    ]
    if case .tag(let name) = selection { query.append(.init(name: "tag", value: name)) }
    if let quality = filter.quality { query += quality.parameters }
    if case .folder(_, let expression) = selection {
      query.append(.init(name: "search", value: expression))
    } else if !filter.search.isEmpty {
      // Text searches relax the server's status default. Preserve the explicit Unread scope.
      let unread = selection == .unread || filter.unreadOnly
      let expression = unread ? filter.expression + " unread:true" : filter.expression
      query.append(.init(name: "search", value: expression))
    }
    if filter.style.developing {
      query.append(.init(name: "includeDevelopingEvents", value: "true"))
    }
    if let since { query.append(.init(name: "publishedAfter", value: since.ISO8601Format())) }
    return query
  }

  func newerCount(in selection: Selection, filter: ArticleFilter, since: Date?, after boundary: Int)
    async throws -> Int
  {
    struct Result: Decodable { let newerArticleCount: Int }
    let query =
      parameters(selection, filter, since) + [
        URLQueryItem(name: "newerThanArticleId", value: String(boundary))
      ]
    let result: Result = try await request(
      base.appending(path: "articles").appending(queryItems: query))
    return result.newerArticleCount
  }

  func articles(
    in selection: Selection, cursor: ArticleContinuation?, filter: ArticleFilter, since: Date?,
    headlinesOnly: Bool = true
  ) async throws -> Page {
    struct Result: Decodable {
      struct Snapshot: Decodable { let snapshotMaxArticleId: Int }
      struct CursorPage: Decodable {
        let articles: [Article]
        let nextCursor: String?
        let hasMore: Bool
      }
      let totalCount: Int?
      let snapshot: Snapshot?
      let page: CursorPage?
      let itemIds: [Int]?
      let firstPage: [Article]?
    }
    let size = 20
    if case .remaining(let ids) = cursor {
      let chunk = Array(ids.prefix(size))
      let items = try await details(chunk, headlinesOnly: headlinesOnly)
      return Page(
        articles: items, nextCursor: ids.count > size ? .remaining(ids.dropFirst(size)) : nil,
        boundary: nil)
    }
    var query = parameters(selection, filter, since)
    if headlinesOnly { query.append(.init(name: "projection", value: "headlines")) }
    let url = base.appending(path: "articles").appending(queryItems: query)
    var ranked = filter.style.order.ranked
    if case .ranked = cursor { ranked = true }
    let result: Result
    while true {
      var paging = [
        URLQueryItem(name: "pagination", value: ranked ? "ranked" : "cursor"),
        URLQueryItem(name: "pageSize", value: String(size)),
      ]
      // Older servers ignore ranked pagination and include the legacy first page.
      if ranked { paging.append(.init(name: "includeFirstPage", value: "true")) }
      switch cursor {
      case .cursor(let value), .ranked(let value):
        paging.append(.init(name: "cursor", value: value))
      default: break
      }
      do {
        result = try await request(url.appending(queryItems: paging))
        break
      } catch APIError.response(422) where cursor == nil {
        if ranked {
          result = try await request(
            url.appending(queryItems: [.init(name: "includeFirstPage", value: "true")]))
          break
        }
        // Trusted-first Unread and computed filters can require runtime ordering.
        ranked = true
      }
    }
    if let page = result.page {
      let continuation = ranked ? ArticleContinuation.ranked : ArticleContinuation.cursor
      return Page(
        articles: page.articles,
        nextCursor: page.hasMore ? page.nextCursor.map(continuation) : nil,
        boundary: result.snapshot?.snapshotMaxArticleId, total: result.totalCount)
    }
    guard let ids = result.itemIds else { throw APIError.sync }
    let items: [Article]
    if let first = result.firstPage {
      items = Array(first.prefix(size))
    } else if ids.isEmpty {
      items = []
    } else {
      items = try await details(Array(ids.prefix(size)), headlinesOnly: headlinesOnly)
    }
    return Page(
      articles: items, nextCursor: ids.count > size ? .remaining(ids.dropFirst(size)) : nil,
      boundary: result.snapshot?.snapshotMaxArticleId, total: ids.count)
  }

  func detail(_ id: Int) async throws -> Article? {
    try await details([id]).first { $0.id == id }
  }
  func details(_ ids: [Int], headlinesOnly: Bool = false) async throws -> [Article] {
    var body = ["articleIds": ids.map(String.init).joined(separator: ",")]
    if headlinesOnly { body["projection"] = "headlines" }
    let details: [Article] = try await request(base.appending(path: "articles/details"), body: body)
    return details
  }

  func delete(_ id: Int) async throws {
    struct Deleted: Decodable { let articleId: String }
    var request = URLRequest(url: base.appending(path: "articles/\(id)"))
    request.httpMethod = "DELETE"
    request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
    let deleted: Deleted = try await Self.send(request)
    guard deleted.articleId == String(id) else { throw APIError.sync }
  }

  func opened(_ id: Int) async throws -> Int {
    struct Result: Decodable { let openedOriginalCount: Int }
    let result: Result = try await request(
      base.appending(path: "articles/mark-opened-original/\(id)"), body: [:])
    return result.openedOriginalCount
  }

  struct State: Decodable {
    let id: Int
    let status: String
    let savedInd: Int
  }
  struct Batch {
    let states: [State]
    let applied: [Int]
    let rejected: Bool
    var retry = false
  }

  // Older servers have no preview route. Never probe the write endpoint for support.
  func previewEventRead(_ ids: [Int]) async throws -> [Int]? {
    struct Preview: Decodable { let articleIds: [Int] }
    var seen = Set<Int>()
    var targets: [Int] = []
    do {
      for start in stride(from: 0, to: ids.count, by: 1000) {
        let response: Preview = try await request(
          base.appending(path: "articles/markasread/preview"),
          body: ["articleIds": Array(ids[start..<min(start + 1000, ids.count)])])
        targets += response.articleIds.filter { seen.insert($0).inserted }
      }
      return targets
    } catch APIError.response(404) {
      return nil
    }
  }

  func markRead(_ ids: [Int], expandEvents: Bool) async throws -> Batch {
    struct Response: Decodable { let articles: [State] }
    let result: Response = try await request(
      base.appending(path: "articles/markasread"),
      body: ["articleIds": ids, "grouping": expandEvents ? "event" : "none"])
    return Batch(states: result.articles, applied: result.articles.map(\.id), rejected: false)
  }

  // The sync endpoint accepts up to 50 assignments. Only applied changes can be undone.
  func synchronize(_ action: ArticleAction, ids: [Int], actionIDs: [String]? = nil) async throws -> Batch {
    struct Response: Decodable {
      struct Receipt: Decodable {
        let actionId: String
        let outcome: String
      }
      let results: [Receipt]
      let articles: [State]
    }
    let keys = actionIDs ?? ids.map { _ in UUID().uuidString.lowercased() }
    let assignments = zip(keys, ids).map { key, id -> [String: Any] in
      var assignment: [String: Any] = ["actionId": key, "articleId": id]
      switch action {
      case .read(let read):
        assignment["kind"] = "set-status"
        assignment["value"] = read ? "read" : "unread"
      case .save(let saved):
        assignment["kind"] = "set-saved"
        assignment["value"] = saved
      }
      return assignment
    }
    let result: Response = try await request(
      base.appending(path: "articles/sync-actions"),
      body: ["accountKey": accountKey, "actions": assignments])
    let valid = Set(result.articles.map(\.id))
    var applied: [Int] = []
    var rejected = false
    for (key, id) in zip(keys, ids) {
      guard let receipt = result.results.first(where: { $0.actionId == key }),
        ["applied", "noop", "duplicate"].contains(receipt.outcome), valid.contains(id)
      else {
        rejected = true
        continue
      }
      if receipt.outcome == "applied" { applied.append(id) }
    }
    // Missing or mismatched receipts must not remove pending edits from the offline queue.
    let incomplete = result.results.count != keys.count || Set(result.results.map(\.actionId)) != Set(keys)
    return Batch(states: result.articles, applied: applied, rejected: rejected,
                 retry: incomplete || result.results.contains { !["applied", "noop", "duplicate", "rejected"].contains($0.outcome) })
  }

  struct Manifest: Decodable {
    struct Item: Decodable {
      let id: Int
      let updatedAt: String
      let status: String
      let savedInd: Int
    }
    let items: [Item]
    let moreSaved: Bool
  }

  func manifest(limit: Int, days: Int, saved: Bool) async throws -> Manifest {
    try await request(base.appending(path: "articles/offline"), body: [
      "accountKey": accountKey, "limit": limit, "days": days, "saved": saved,
    ])
  }

  struct Position: Codable, Equatable {
    let progress: Int
    let changedAt: Int64
  }

  func position(_ id: Int, update: Position? = nil) async throws -> Position {
    var body: [String: Any] = ["accountKey": accountKey, "articleId": id]
    if let update {
      body["progress"] = update.progress
      body["changedAt"] = update.changedAt
    }
    return try await request(base.appending(path: "articles/position"), body: body)
  }

  func request<T: Decodable>(_ url: URL, body: [String: Any]? = nil, method: String? = nil) async throws -> T {
    var request = URLRequest(url: url)
    if url.query()?.contains("pagination=ranked") == true {
      request.timeoutInterval = 180
    }
    if let body {
      request.httpMethod = "POST"
      request.setValue("application/json", forHTTPHeaderField: "Content-Type")
      request.httpBody = try JSONSerialization.data(withJSONObject: body)
    }
    if let method { request.httpMethod = method }
    request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
    return try await Self.send(request)
  }

  private static func send<T: Decodable>(_ request: URLRequest) async throws -> T {
    try JSONDecoder().decode(T.self, from: await responseData(request))
  }

  private static func responseData(_ request: URLRequest) async throws -> Data {
    let (data, response) = try await session.data(for: request)
    guard let http = response as? HTTPURLResponse else { throw URLError(.badServerResponse) }
    switch http.statusCode {
    case 200...299: return data
    case 401, 403:
      throw request.value(forHTTPHeaderField: "Authorization") == nil
        ? APIError.denied : APIError.expired
    default: throw APIError.response(http.statusCode)
    }
  }
}

extension API {
  func trustedFirst(_ value: Bool? = nil) async throws -> Bool {
    struct Settings: Decodable { let prioritizeHighTrust: Bool }
    var request = URLRequest(
      url: base.appending(path: value == nil ? "setting" : "setting/prioritize-high-trust"))
    request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
    if let value {
      request.httpMethod = "PATCH"
      request.setValue("application/json", forHTTPHeaderField: "Content-Type")
      request.httpBody = try JSONEncoder().encode(["prioritizeHighTrust": value])
    }
    let settings: Settings = try await Self.send(request)
    return settings.prioritizeHighTrust
  }
}

extension API {
  func createCategory(_ name: String) async throws -> Int {
    struct Created: Decodable { let id: Int }
    let category: Created = try await request(
      base.appending(path: "categories"), body: ["name": name])
    return category.id
  }

  func subscribe(url: String, category: Int?) async throws {
    struct Created: Decodable {
      struct Added: Decodable { let id: Int }
      let feed: Added
    }
    var body: [String: Any] = ["url": url]
    if let category { body["categoryId"] = category }
    do {
      let _: Created = try await request(base.appending(path: "feeds"), body: body)
    } catch APIError.response(409) { throw APIError.duplicateFeed } catch APIError.response(400) {
      throw APIError.invalidFeed
    }
  }
}

extension API {
  func managementData(
    _ path: String, method: String = "GET", data: Data? = nil,
    contentType: String = "application/json"
  ) async throws -> Data {
    var request = URLRequest(url: base.appending(path: path))
    request.httpMethod = method
    request.setValue("Bearer " + token, forHTTPHeaderField: "Authorization")
    request.cachePolicy = .reloadIgnoringLocalCacheData
    if let data {
      request.httpBody = data
      request.setValue(contentType, forHTTPHeaderField: "Content-Type")
    }
    return try await Self.responseData(request)
  }
}
