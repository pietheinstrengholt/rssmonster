import Foundation

// Run only with the disposable simulator accounts created by discoveryLibrary.mjs.
@main
struct DiscoveryChecks {
  static func main() async throws {
    let run = CommandLine.arguments[1]
    precondition(run.range(of: "^[0-9]{6,14}$", options: .regularExpression) != nil)
    let port = Int(ProcessInfo.processInfo.environment["RSS_TEST_PORT"] ?? "18762")!
    for device in ["phone", "pad"] {
      let api = try await API.login(
        address: "http://127.0.0.1:\(port)/api",
        username: "discover" + run + device, password: "fixture")
      let prefs = try await api.preferences()
      let summary = try await api.briefing()
      precondition(prefs.selectionPeriod == "24h" && summary.context.sourceCount == 4)
      let style = ReadingStyle(settings: try await api.readingSettings(), saved: nil)
      let filter = ArticleFilter(style: style)
      let page = try await api.articles(in: .briefing, cursor: nil, filter: filter, since: nil)
      precondition(!page.articles.isEmpty)
      let research = try await api.articles(
        in: .tag("research"), cursor: nil, filter: filter, since: nil)
      precondition(research.articles.count == 1)
      guard let article = try await api.detail(research.articles[0].id), let event = article.event,
        let feed = article.feed?.id
      else { throw APIError.sync }
      precondition(
        article.recommendation?.reasons.contains { $0.code == "source_diversity" } == true)
      precondition(article.contentSummaryBullets?.count == 2 && article.qualityScore == 91)
      let coverage = try await api.eventArticles(event)
      let related = try await api.related(article.id)
      precondition(coverage.count == 4 && !related.isEmpty && related[0].sourceName != nil)
      precondition(Set(coverage.map(\.id)).isDisjoint(with: related.map(\.id)))
      let topics = try await api.topics()
      precondition(topics.first?.muted == true)
      let topic = try await api.topic(topics[0].id, muted: false)
      precondition(!topic.muted && topic.representativeArticles?.count == 3)
      let muted = try await api.mutedFeeds()
      precondition(muted.contains { $0.id == feed })
      try await api.mute(feed, enabled: false)
      let current = try await api.mutedFeeds()
      precondition(current.isEmpty)
      try await api.editTags(article.id, current: article.tags ?? [], selected: ["astronomy"])
      let refreshed = try await api.detail(article.id)
      precondition(refreshed?.tags?.map(\.name) == ["astronomy"])
      print(
        device, "verified briefing, sources, recommendations, summaries, quality, tags and unmuting"
      )
    }
  }
}
