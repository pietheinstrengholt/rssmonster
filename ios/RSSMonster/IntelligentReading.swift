import Foundation

enum ArticleOrder: String, Codable, CaseIterable {
  case recommended, topStories, quality, desc, asc

  var label: String {
    switch self {
    case .recommended: "Recommended"
    case .topStories: "Top Stories"
    case .quality: "Quality & source trust"
    case .desc: "Newest first"
    case .asc: "Oldest first"
    }
  }

  var symbol: String {
    switch self {
    case .recommended: "sparkles"
    case .topStories: "flame"
    case .quality: "checkmark.shield"
    case .desc: "arrow.down"
    case .asc: "arrow.up"
    }
  }

  var ranked: Bool { self != .desc && self != .asc }
}

struct ReadingSettings: Decodable {
  private enum CodingKeys: String, CodingKey {
    case aiEnabled = "AIEnabled"
    case sort, grouping, includeDevelopingEvents
    case minOverallQualityScore, minQualityScore, minToneScore, minAdvertisementScore
  }

  let aiEnabled: Bool
  let sort: String?
  let grouping: String?
  let includeDevelopingEvents: Bool?
  let minOverallQualityScore: Int?
  let minQualityScore: Int?
  let minToneScore: Int?
  let minAdvertisementScore: Int?
}

struct ReadingStyle: Codable, Hashable {
  var order: ArticleOrder = .desc
  var events = false
  var developing = false

  init() {}

  init(settings: ReadingSettings, saved: ReadingStyle?) {
    let order = saved?.order ?? settings.sort.flatMap(ArticleOrder.init(rawValue:))
    guard settings.aiEnabled else {
      self.order = order == .asc ? .asc : .desc
      return
    }
    self.order = order ?? .recommended
    events = saved?.events ?? (settings.grouping != "none")
    developing = saved?.developing ?? settings.includeDevelopingEvents ?? true
  }
}

struct QualityFilters: Codable, Hashable {
  var overall = 0
  var writing = 0
  var tone = 0
  var adFree = 0

  init(_ settings: ReadingSettings? = nil) {
    overall = settings?.minOverallQualityScore ?? 0
    writing = settings?.minQualityScore ?? 0
    tone = settings?.minToneScore ?? 0
    adFree = settings?.minAdvertisementScore ?? 0
  }

  var parameters: [URLQueryItem] {
    [
      .init(name: "minOverallQualityScore", value: String(overall)),
      .init(name: "minQualityScore", value: String(writing)),
      .init(name: "minToneScore", value: String(tone)),
      .init(name: "minAdvertisementScore", value: String(adFree)),
    ]
  }
}

struct StoryEvent: Codable, Identifiable {
  let id: Int
  let name: String?
  let generatedName: String?
  let articleCount: Int
  let sourceCount: Int
  let representativeArticleId: Int?
  let developingArticleId: Int?
}

extension Article {
  var developing: Bool {
    guard let event else { return false }
    return status == "unread" && event.developingArticleId == id
      && event.representativeArticleId != id
  }
}

// Keep legacy ID lists only when the server does not support ranked cursors.
enum ArticleContinuation: Equatable {
  case cursor(String)
  case ranked(String)
  case remaining(ArraySlice<Int>)
}

struct Page {
  let articles: [Article]
  let nextCursor: ArticleContinuation?
  let boundary: Int?
  var total: Int? = nil
  var hasMore: Bool { nextCursor != nil }
}
