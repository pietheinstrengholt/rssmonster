import CryptoKit
import SwiftUI

extension API {
  var offlineURL: URL {
    let identity = serverAddress + "|" + accountKey
    let key = SHA256.hash(data: Data(identity.utf8)).map { String(format: "%02x", $0) }.joined()
    return URL.cachesDirectory.appending(path: "saved-" + key + ".json")
  }
}

struct OfflineReading: View {
  let api: API
  @State private var articles: [Article] = []
  @State private var downloading = false
  @State private var failure: String?

  var body: some View {
    List {
      Section {
        Button("Download Saved", systemImage: "arrow.down.circle") {
          Task {
            downloading = true
            defer { downloading = false }
            do {
              let page = try await api.articles(
                in: .saved, cursor: nil, filter: ArticleFilter(), since: nil, headlinesOnly: false)
              let data = try JSONEncoder().encode(page.articles)
              try data.write(to: api.offlineURL, options: [.atomic, .completeFileProtection])
              articles = page.articles
              failure = nil
            } catch { failure = error.localizedDescription }
          }
        }.disabled(downloading)
        if downloading { ProgressView() }
        if let failure { Text(failure).foregroundStyle(.red) }
      } footer: {
        Text(
          "Keep a read-only copy of up to 20 recent Saved Articles on this device. Download again to refresh. Images require a connection. Signing out removes the copy."
        )
      }
      ForEach(articles) { article in
        NavigationLink {
          Reader(article: article)
        } label: {
          Text(article.headline)
        }
      }
      if !articles.isEmpty {
        Button("Remove download", role: .destructive) {
          do {
            try FileManager.default.removeItem(at: api.offlineURL)
            articles = []
          } catch { failure = error.localizedDescription }
        }
      }
    }.navigationTitle("Offline reading")
      .task {
        if let data = try? Data(contentsOf: api.offlineURL) {
          articles = (try? JSONDecoder().decode([Article].self, from: data)) ?? []
        }
      }
  }
}
