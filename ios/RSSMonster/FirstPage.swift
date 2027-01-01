import CryptoKit
import Foundation

// Only restore a preview. The server issues a new snapshot and cursor on launch.
struct FirstPage: Codable {
  let savedAt: Date
  let selection: Selection
  let style: ReadingStyle
  let quality: QualityFilters?
  let overview: Overview
  let articles: [Article]
}

extension API {
  var firstPageURL: URL {
    let identity = serverAddress + "|" + accountKey
    let key = SHA256.hash(data: Data(identity.utf8)).map { String(format: "%02x", $0) }.joined()
    return URL.cachesDirectory.appending(path: "first-page-" + key + ".json")
  }

  func clearFirstPage() {
    try? FileManager.default.removeItem(at: firstPageURL)
  }

  func cachedPage(for selection: Selection) -> FirstPage? {
    guard let data = try? Data(contentsOf: firstPageURL),
      let page = try? JSONDecoder().decode(FirstPage.self, from: data),
      page.selection == selection, Date().timeIntervalSince(page.savedAt) < 86400
    else { return nil }
    return page
  }

  func cachePage(
    _ articles: [Article], overview: Overview, selection: Selection, filter: ArticleFilter
  ) {
    guard filter.search.isEmpty, filter.hours == 0, !filter.unreadOnly, selection != .search else {
      return
    }
    if case .folder = selection { return }
    let rows = Array(articles.prefix(20))
    guard !rows.isEmpty, rows.allSatisfy({ $0.bodyDeferred == true }) else {
      clearFirstPage()
      return
    }
    let page = FirstPage(
      savedAt: Date(), selection: selection, style: filter.style, quality: filter.quality,
      overview: overview, articles: rows)
    try? JSONEncoder().encode(page).write(
      to: firstPageURL, options: [.atomic, .completeFileProtection])
  }
}
