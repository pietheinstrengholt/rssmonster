import Foundation

struct BriefingPreferences: Codable {
  var includeHotArticles, includeOnlyUnreadArticles, markAsReadOnScroll,
    includeDevelopingEvents: Bool
  var showOnlyInterestMatchedArticles, showOnlyDevelopingEventArticles, prioritizeHighTrust: Bool
  var minDistinctSources: Int
  var selectionPeriod: String
}

struct Briefing: Decodable {
  struct Context: Decodable { let articleCount, sourceCount: Int }
  struct Summary: Decodable {
    struct Story: Decodable {
      let representativeArticleId: Int
      let headline, text: String?
    }
    let items: [Story]
  }
  let context: Context
  let morningSummary: Summary?
}

struct Topic: Decodable, Identifiable {
  let id: Int
  let name, polarity, lifecycle: String
  let evidenceStrength: Double
  let muted: Bool
  let representativeArticles: [Suggestion]?
  let evidence: [String: Int]?
}

struct Suggestion: Codable, Identifiable {
  let id: Int
  let title, imageUrl: String?
  struct Source: Codable { let feedName: String? }
  let feed, Feed: Source?
  var sourceName: String? { feed?.feedName ?? Feed?.feedName }
}

struct TagCount: Decodable {
  let name: String
  let count: Int?
}
struct Mute: Decodable, Identifiable {
  let id: Int
  let feedName: String
  let mutedUntil: String?
  var until: Date? {
    mutedUntil.flatMap { try? Date.ISO8601FormatStyle(includingFractionalSeconds: true).parse($0) }
  }
}

extension API {
  private struct Receipt: Decodable {}
  private struct TagResult: Decodable { let tags: [ArticleTag] }

  func briefing() async throws -> Briefing {
    try await request(base.appending(path: "articles/briefing"))
  }

  func preferences(_ changes: BriefingPreferences? = nil) async throws -> BriefingPreferences {
    struct Result: Decodable { let preferences: BriefingPreferences }
    let url = base.appending(path: "briefing/preferences")
    let result: Result
    if let changes {
      let value = try JSONSerialization.jsonObject(with: JSONEncoder().encode(changes))
      result = try await request(url, body: ["preferences": value], method: "PUT")
    } else {
      result = try await request(url)
    }
    return result.preferences
  }

  func topics() async throws -> [Topic] {
    struct Result: Decodable { let interests: [Topic] }
    let result: Result = try await request(base.appending(path: "interests"))
    return result.interests
  }

  func topic(_ id: Int, muted: Bool? = nil) async throws -> Topic {
    struct Result: Decodable { let interest: Topic }
    let url = base.appending(path: "interests/\(id)")
    if let muted {
      let _: Result = try await request(url, body: ["muted": muted], method: "PATCH")
    }
    let result: Result = try await request(url)
    return result.interest
  }

  func related(_ id: Int) async throws -> [Suggestion] {
    struct Result: Decodable { let articles: [Suggestion] }
    let result: Result = try await request(base.appending(path: "articles/\(id)/recommendations"))
    return result.articles
  }

  func feedback(_ id: Int, positive: Bool) async throws {
    let action = positive ? "markmorelikethis" : "marknotinterested"
    let _: Receipt = try await request(base.appending(path: "articles/\(action)/\(id)"), body: [:])
  }

  func mute(_ id: Int, enabled: Bool) async throws {
    let until = Calendar.current.date(byAdding: .day, value: enabled ? 7 : -1, to: Date())!
    let _: Receipt = try await request(
      base.appending(path: "feeds/mute/\(id)"), body: ["mutedUntil": until.ISO8601Format()])
  }

  func mutedFeeds() async throws -> [Mute] {
    struct Result: Decodable { let feeds: [Mute] }
    let result: Result = try await request(base.appending(path: "feeds"))
    return result.feeds.filter { ($0.until ?? .distantPast) > Date() }
  }

  func tagList(_ search: String) async throws -> [TagCount] {
    struct Result: Decodable { let tags: [TagCount] }
    var url = base.appending(path: "tags")
    if !search.isEmpty { url.append(queryItems: [.init(name: "search", value: search)]) }
    let result: Result = try await request(url)
    return result.tags
  }

  func editTags(_ id: Int, current: [ArticleTag], selected: Set<String>) async throws {
    let url = base.appending(path: "articles/\(id)/tags")
    let added = selected.subtracting(current.map(\.name))
    if !added.isEmpty {
      let _: TagResult = try await request(url, body: ["tags": Array(added)])
    }
    for tag in current where !selected.contains(tag.name) {
      let _: TagResult = try await request(url.appending(path: String(tag.id)), method: "DELETE")
    }
  }

  func observe(_ rows: [Int: ReadingSample]) async throws {
    let observations: [[String: Any]] = rows.map { id, sample in
      ["articleId": id, "visibleSeconds": sample.seconds, "engagedSeconds": sample.engaged]
    }
    let _: Receipt = try await request(
      base.appending(path: "articles/observations"), body: ["observations": observations])
  }
}

struct ReadingSample: Codable, Equatable {
  var seconds = 0
  var engaged = 0
}
