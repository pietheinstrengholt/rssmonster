import SwiftUI

struct ArticleInspector: View {
  let api: API
  let article: Article
  let intelligent: Bool
  let close: () -> Void
  let timeline: () -> Void
  let changed: () -> Void
  @State private var full: Article?
  @State private var editing = false
  @State private var confirming = false
  @State private var busy = false
  @State private var notice: String?
  @State private var failure: String?
  @State private var showQuality = false

  var body: some View {
    NavigationStack {
      List {
        if let failure { Text(failure).foregroundStyle(.red) }
        if let notice { Label(notice, systemImage: "checkmark.circle").foregroundStyle(.secondary) }
        if intelligent {
          Section {
            if let reasons = (full ?? article).recommendation?.reasons, !reasons.isEmpty {
              ForEach(Array(reasons.enumerated()), id: \.offset) { _, reason in
                reasonLabel(reason)
              }
            } else if full == nil && failure == nil {
              ProgressView()
            } else {
              Text("No recommendation details available.").foregroundStyle(.secondary)
            }
          } header: {
            Text("Why this article?").font(.title3.bold()).textCase(nil).foregroundStyle(.primary)
          }
          Section {
            Button("More like this", systemImage: "hand.thumbsup") { send(true) }
            Button("Not interested", systemImage: "hand.thumbsdown") { send(false) }
            if let feed = article.feed, let id = feed.id {
              Button("Mute feed…", systemImage: "speaker.slash") { confirming = true }
                .tint(.secondary)
                .confirmationDialog(
                  "Mute \(feed.feedName)?", isPresented: $confirming, titleVisibility: .visible
                ) {
                  Button("Mute for 7 days") {
                    perform("Feed muted for 7 days") { try await api.mute(id, enabled: true) }
                  }
                } message: {
                  Text(
                    "Pause new articles for this feed. Existing articles stay in your library. Unmute in Settings."
                  )
                }
            }
          }.disabled(busy)
          if article.event != nil {
            Button("Story timeline", systemImage: "square.stack", action: timeline)
          }
        }
        Section {
          ForEach((full ?? article).tags ?? [], id: \.id) { tag in
            Label(tag.name, systemImage: "tag")
          }
          Button("Edit tags", systemImage: "pencil") { editing = true }
        } header: {
          Text("Tags")
        }
        if intelligent, let row = full {
          Section("Quality & trust") {
            DisclosureGroup("Article quality", isExpanded: $showQuality) {
              if row.analysisReady {
                meter("Overall", row.quality.map { Int(($0 * 100).rounded()) })
                meter("Writing", row.qualityScore)
                meter("Tone", row.toneScore)
                meter("Ad-free", row.advertisementScore)
                Text(
                  "Higher scores indicate clearer writing, more neutral tone or less advertising."
                )
                .font(.footnote).foregroundStyle(.secondary)
              } else {
                Text("Analysis unavailable").foregroundStyle(.secondary)
              }
            }
            if let trust = row.feed?.feedTrust {
              meter("Source trust", Int((trust * 100).rounded()))
              Text("Based on this feed’s history across articles.").font(.footnote).foregroundStyle(
                .secondary)
            }
          }
        }
      }.navigationTitle("Article info").navigationBarTitleDisplayMode(.inline)
        .toolbar { Button("Close", systemImage: "xmark", action: close) }
        .sheet(isPresented: $editing) {
          NavigationStack {
            Tags(
              api: api, article: article,
              saved: {
                changed()
                Task { await load() }
              })
          }
        }
        .task(id: article.id) { await load() }
    }.tint(.readerAction)
  }

  @ViewBuilder private func meter(_ label: String, _ value: Int?) -> some View {
    if let value {
      VStack {
        LabeledContent(label, value: "\(value) / 100")
        ProgressView(value: Double(value), total: 100).tint(.readerAction)
      }
    }
  }

  @ViewBuilder private func reasonLabel(_ reason: Article.Recommendation.Reason) -> some View {
    switch reason.code {
    case "interest_match":
      Label(
        reason.island?.generatedLabel ?? reason.island?.name ?? "Matches your interests",
        systemImage: "target")
    case "semantic_affinity": Label("Similar to your interests", systemImage: "sparkles")
    case "source_diversity":
      Label(
        "\(reason.sourceCount ?? article.event?.sourceCount ?? 0) sources",
        systemImage: "square.stack")
    case "freshness": Label("Recently published", systemImage: "clock")
    case "rule_match": Label("Matches a rule", systemImage: "tag")
    case "quality": Label("Article quality", systemImage: "checkmark.seal")
    default: EmptyView()
    }
  }

  private func load() async {
    do {
      full = try await api.detail(article.id)
      if full == nil { throw APIError.sync }
    } catch { if !Task.isCancelled { failure = error.localizedDescription } }
  }

  private func perform(_ message: String, work: @escaping () async throws -> Void) {
    busy = true
    failure = nil
    notice = nil
    Task {
      defer { busy = false }
      do {
        try await work()
        notice = message
        UINotificationFeedbackGenerator().notificationOccurred(.success)
      } catch { failure = error.localizedDescription }
    }
  }

  private func send(_ positive: Bool) {
    perform(positive ? "More like this · Feedback saved" : "Not interested · Feedback saved") {
      try await api.feedback(article.id, positive: positive)
    }
  }
}
