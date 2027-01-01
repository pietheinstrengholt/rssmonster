import Foundation

// Run only with fresh managementLibrary.mjs fixtures on the isolated API.
@main
struct ManagementChecks {
  static func main() async throws {
    let run = CommandLine.arguments[1]
    precondition(run.range(of: "^[0-9]{6,14}$", options: .regularExpression) != nil)
    let api = try await API.login(
      address: "http://127.0.0.1:18764", username: "manage" + run + "phone", password: "fixture")
    let original = try await api.overview(ReadingStyle())
    precondition(original.categories.count == 5 && original.categories.first?.name == "Science")
    let science = original.categories[0]
    let feeds = try await api.subscriptions()
    let item = feeds.first { $0.feedName == "Observatory" }!
    let health: CrawlHistory = try await api.management("feeds/\(item.id)/observability")
    precondition(item.warning && health.recentCrawls.count == 3)
    let created = try await api.createCategory("Test category")
    try await api.change("categories/\(created)", ["name": "Research"], method: "PUT")
    let order = [created] + original.categories.map(\.id)
    try await api.change("manager/updateorder", ["order": order])
    try await api.change(
      "feeds/\(item.id)", ["categoryId": created, "feedName": "Orbit"], method: "PUT")
    let updated = try await api.overview(ReadingStyle())
    precondition(
      updated.categories.first?.name == "Research"
        && updated.categories.first?.feeds.first?.feedName == "Orbit")
    let initial = try await api.folders()
    var edited = initial
    let query = "category:\(created) unread:true sort:desc grouping:none limit:50"
    edited.smartFolders.append(SmartFolder(name: "Research", query: query))
    _ = try await api.saveFolders(edited)
    do {
      _ = try await api.saveFolders(initial)
      preconditionFailure("Accepted stale revision")
    } catch is ManagementError {}
    var saved = try await api.folders()
    let folder = saved.smartFolders.first { $0.name == "Research" }!
    let rows = try await api.articles(
      in: .folder(folder.id!, folder.query), cursor: nil, filter: ArticleFilter(), since: nil)
    precondition(
      rows.articles.count == 4 && folder.articleCount == 4
        && rows.articles.allSatisfy { $0.feed?.id == item.id })
    try await api.change("manager/changecategory", ["feedId": item.id, "categoryId": science.id])
    let moved = try await api.folders()
    precondition(moved.smartFolders.first { $0.id == folder.id }?.articleCount == 0)
    saved.smartFolders.removeAll { $0.id == folder.id }
    _ = try await api.saveFolders(saved)
    _ = try await api.managementData("categories/\(created)", method: "DELETE")
    let export = try await api.managementData("opml/export")
    let duplicates = try await api.previewOPML(export)
    precondition(
      duplicates.subscriptions.count == 6
        && duplicates.subscriptions.allSatisfy { $0.duplicate && !$0.selectedForImport })
    try await api.change("feeds/\(item.id)/retry", [:])
    let checks: CrawlHistory = try await api.management("feeds/\(item.id)/observability")
    precondition(checks.recentCrawls.count == 4)
    _ = try await api.managementData("feeds/\(item.id)", method: "DELETE")
    let remaining = try await api.subscriptions()
    precondition(remaining.count == 5 && !remaining.contains { $0.id == item.id })
    print("Management checks passed")
  }
}
