import SwiftUI

struct MorningSummary: View {
  let api: API
  let open: (Article) -> Void
  @State private var summary: Briefing?
  @State private var articles: [Int: Article] = [:]
  @State private var failure: String?
  @State private var retry = 0

  var body: some View {
    VStack(alignment: .leading, spacing: 12) {
      if let summary {
        Text(Date.now.formatted(.dateTime.weekday(.wide).day().month(.wide))).font(.headline)
        Text("\(summary.context.articleCount) articles · \(summary.context.sourceCount) sources")
          .foregroundStyle(.secondary).font(.subheadline)
        ForEach(summary.morningSummary?.items ?? [], id: \.representativeArticleId) { story in
          if let row = articles[story.representativeArticleId] {
            Button {
              open(row)
            } label: {
              VStack(alignment: .leading, spacing: 7) {
                if story.representativeArticleId
                  == summary.morningSummary?.items.first?.representativeArticleId
                {
                  AsyncImage(url: imageURL(row.imageUrl)) { phase in
                    if let image = phase.image {
                      Color.clear.aspectRatio(1.95, contentMode: .fit)
                        .overlay(image.resizable().scaledToFill()).clipShape(
                          RoundedRectangle(cornerRadius: 12))
                    }
                  }
                }
                HStack(alignment: .top) {
                  Text(story.headline ?? row.headline).font(.title3.bold())
                  Spacer()
                  if story.representativeArticleId
                    != summary.morningSummary?.items.first?.representativeArticleId,
                    row.imageUrl != nil
                  {
                    FeedIcon(address: row.imageUrl, size: 52, crop: true)
                  }
                }
                if let text = story.text {
                  Text(text).font(.system(.body, design: .serif)).lineLimit(4)
                }
                if let event = row.event {
                  Label("\(event.sourceCount) sources", systemImage: "square.stack").font(.footnote)
                    .foregroundStyle(Color.readerAction)
                }
              }.frame(maxWidth: .infinity, alignment: .leading).contentShape(Rectangle())
            }.buttonStyle(.plain)
            Divider()
          }
        }
        Text("All briefing articles").font(.headline)
      } else if let failure {
        Text(failure).font(.footnote)
        Button("Retry summary") { retry += 1 }.buttonStyle(.borderless)
      } else {
        ProgressView("Preparing briefing…")
      }
    }.padding(.vertical, 6).task(id: retry) {
      do {
        let data = try await api.briefing()
        let ids = data.morningSummary?.items.map(\.representativeArticleId) ?? []
        if !ids.isEmpty {
          let rows = try await api.details(ids)
          articles = Dictionary(rows.map { ($0.id, $0) }, uniquingKeysWith: { first, _ in first })
        }
        summary = data
      } catch { if !Task.isCancelled { failure = error.localizedDescription } }
    }
  }
}

struct BriefingSettings: View {
  let api: API
  let saved: () -> Void
  @Environment(\.dismiss) private var dismiss
  @State private var draft: BriefingPreferences?
  @State private var failure: String?
  @State private var saving = false

  var body: some View {
    Form {
      if let prefs = Binding($draft) {
        Section("Period") {
          Picker("Period", selection: prefs.selectionPeriod) {
            Text("24 hours").tag("24h")
            Text("7 days").tag("7d")
          }.pickerStyle(.segmented)
          Toggle("Unread only", isOn: prefs.includeOnlyUnreadArticles)
            .onChange(of: prefs.wrappedValue.includeOnlyUnreadArticles) {
              if !prefs.wrappedValue.includeOnlyUnreadArticles { draft?.markAsReadOnScroll = false }
            }
          if prefs.wrappedValue.includeOnlyUnreadArticles {
            Toggle("Mark as read while scrolling", isOn: prefs.markAsReadOnScroll)
          }
          Toggle("Include Hot", isOn: prefs.includeHotArticles)
          Stepper(
            "Minimum sources · \(prefs.wrappedValue.minDistinctSources)",
            value: prefs.minDistinctSources, in: 1...127)
        }
        Section("Show") {
          Picker(
            "Articles",
            selection: Binding(
              get: {
                prefs.wrappedValue.showOnlyInterestMatchedArticles
                  ? 1 : prefs.wrappedValue.showOnlyDevelopingEventArticles ? 2 : 0
              },
              set: {
                draft?.showOnlyInterestMatchedArticles = $0 == 1
                draft?.showOnlyDevelopingEventArticles = $0 == 2
              })
          ) {
            Text("All").tag(0)
            Text("Interest matches").tag(1)
            Text("Developing stories").tag(2)
          }
        }
        Section {
          Toggle("Developing coverage", isOn: prefs.includeDevelopingEvents)
          Toggle("Recommended order", isOn: prefs.prioritizeHighTrust)
        } header: {
          Text("Summary")
        } footer: {
          Text("Synced across your devices.")
        }
      } else if failure == nil {
        ProgressView()
      }
      if let failure { Text(failure).foregroundStyle(.red) }
    }
    .navigationTitle("Briefing").navigationBarTitleDisplayMode(.inline)
    .disabled(saving)
    .toolbar {
      Button("Save") {
        guard let draft else { return }
        saving = true
        Task {
          defer { saving = false }
          do {
            _ = try await api.preferences(draft)
            saved()
            dismiss()
          } catch { failure = error.localizedDescription }
        }
      }.disabled(draft == nil || saving)
    }
    .task {
      do { draft = try await api.preferences() } catch { failure = error.localizedDescription }
    }
  }
}
