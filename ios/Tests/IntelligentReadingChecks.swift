import Foundation

// Read-only integration checks for the same disposable library as IntelligentTests.
@main
struct IntelligentReadingChecks {
  static func main() async throws {
    let api = try await API.login(
      address: "http://127.0.0.1:18762", username: "irphone", password: "fixture")
    let settings = try await api.readingSettings()
    precondition(settings.aiEnabled)
    var filter = ArticleFilter(
      style: ReadingStyle(settings: settings, saved: nil), quality: QualityFilters())
    filter.style.events = true
    filter.style.developing = true
    let grouped = try await api.overview(filter.style)
    precondition(grouped.unreadCount > 40)
    var baseline = Set<Int>()
    for order in ArticleOrder.allCases {
      filter.style.order = order
      let list = try await articles(api, filter)
      let ids = Set(list.map(\.id))
      if baseline.isEmpty { baseline = ids }
      precondition(list.count == grouped.unreadCount && ids == baseline)
      if order == .recommended {
        let lead = list[0]
        precondition(lead.developing)
        precondition(lead.bodyDeferred == true && !lead.text.isEmpty && lead.contentHtml == nil)
        let detail = try await api.detail(lead.id)
        precondition(detail?.contentHtml?.isEmpty == false && detail?.bodyDeferred != true)
        guard let event = lead.event else { preconditionFailure("Missing Event") }
        let members = try await api.eventArticles(event)
        precondition(members.count == event.articleCount)
        precondition(Set(members.compactMap { $0.feed?.id }).count == event.sourceCount)
      }
      print(order.label, list.count)
    }
    filter.style.developing = false
    let withoutDeveloping = try await articles(api, filter)
    precondition(withoutDeveloping.count == baseline.count - 1)
    filter.style.events = false
    let individual = try await api.overview(filter.style)
    let all = try await articles(api, filter)
    precondition(all.count == individual.unreadCount && all.count > grouped.unreadCount)
    filter.style.order = .quality
    filter.quality?.overall = 85
    let filtered = try await articles(api, filter)
    precondition(!filtered.isEmpty && filtered.count < all.count)
    precondition(filtered.allSatisfy { ($0.quality ?? 0) >= 0.85 })
    print("Individual", all.count, "Quality ≥ 85", filtered.count)
  }

  static func articles(_ api: API, _ filter: ArticleFilter) async throws -> [Article] {
    var next: ArticleContinuation?
    var result: [Article] = []
    repeat {
      let page = try await api.articles(in: .unread, cursor: next, filter: filter, since: nil)
      precondition(page.articles.count <= 20 && (!page.hasMore || page.articles.count == 20))
      if case .remaining(let ids) = next {
        precondition(page.articles.map(\.id) == Array(ids.prefix(20)))
      }
      precondition(!page.hasMore || !page.articles.isEmpty)
      result += page.articles
      next = page.nextCursor
    } while next != nil
    precondition(Set(result.map(\.id)).count == result.count)
    return result
  }
}
