import Foundation

// Run against the disposable Intelligent Reading library on the updated server.
@main
struct FirstPageChecks {
  static func main() async throws {
    let api = try await API.login(
      address: "http://127.0.0.1:18765", username: "irphone", password: "fixture")
    let other = try await API.login(
      address: "http://127.0.0.1:18765", username: "irpad", password: "fixture")
    precondition(api.firstPageURL != other.firstPageURL)
    defer { api.clearFirstPage() }
    var filter = ArticleFilter(quality: QualityFilters())
    filter.style.order = .recommended
    filter.style.events = true
    let overview = try await api.overview(filter.style)
    let first = try await api.articles(in: .all, cursor: nil, filter: filter, since: nil)
    guard case .ranked = first.nextCursor else { preconditionFailure("Missing ranked cursor") }
    let second = try await api.articles(
      in: .all, cursor: first.nextCursor, filter: filter, since: nil)
    precondition(first.articles.count == 20 && second.articles.count == 20)
    let ids = first.articles.map(\.id)
    precondition(Set(ids).isDisjoint(with: second.articles.map(\.id)))
    api.cachePage(
      first.articles + second.articles, overview: overview, selection: .all, filter: filter)
    precondition(api.cachedPage(for: .saved) == nil)
    filter.search = "private query"
    api.cachePage(second.articles, overview: overview, selection: .all, filter: filter)
    var times: [Double] = []
    for _ in 0..<50 {
      let start = ProcessInfo.processInfo.systemUptime
      let restored = api.cachedPage(for: .all)
      times.append((ProcessInfo.processInfo.systemUptime - start) * 1000)
      precondition(restored?.articles.map(\.id) == ids)
      precondition(restored?.quality == filter.quality && restored?.style == filter.style)
    }
    print("Restore median and p95 (ms)", times.sorted()[25], times.sorted()[47])
    try Data("invalid".utf8).write(to: api.firstPageURL)
    precondition(api.cachedPage(for: .all) == nil)
    api.clearFirstPage()
    precondition(!FileManager.default.fileExists(atPath: api.firstPageURL.path))
  }
}
