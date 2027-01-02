import SwiftUI

struct CoverageButton: View {
  let event: StoryEvent
  let open: () -> Void

  var body: some View {
    Button(action: open) {
      HStack(spacing: 5) {
        Image(systemName: "square.stack").foregroundStyle(Color.readerAction)
        Text("\(event.articleCount) articles").fontWeight(.semibold)
        if event.sourceCount > 1 { Text("· \(event.sourceCount) sources") }
        Text(Image(systemName: "chevron.right")).font(.caption2.bold())
      }.font(.footnote).foregroundStyle(.secondary)
        .padding(.horizontal, 10).padding(.vertical, 6)
        .background(.secondary.opacity(0.09), in: Capsule())
        .frame(minHeight: 44).contentShape(Rectangle())
    }.buttonStyle(.plain)
      .accessibilityLabel(
        "Event coverage, \(event.articleCount) articles, \(event.sourceCount) sources")
  }
}

struct CoverageSheet: View {
  @Environment(\.dismiss) private var dismiss
  let api: API
  let origin: Article
  let event: StoryEvent
  var embedded = false
  var close: (() -> Void)?
  let open: (Article) -> Void
  @State private var members: [Article]?
  @State private var otherSources = false
  @State private var failure: String?

  var body: some View {
    NavigationStack {
      VStack(alignment: .leading, spacing: 10) {
        VStack(alignment: .leading, spacing: 8) {
          Text(event.generatedName ?? event.name ?? origin.headline).font(.title2.bold())
          HStack {
            Label("\(event.articleCount) articles", systemImage: "square.stack")
            Label("\(event.sourceCount) sources", systemImage: "antenna.radiowaves.left.and.right")
            if event.sourceCount > 4 {
              Text(event.sourceCount > 6 ? "Major event" : "Trending").foregroundStyle(Color.readerAction)
                .bold()
            }
          }.font(.footnote).foregroundStyle(.secondary)
          if event.sourceCount > 1, origin.feed?.id != nil {
            Picker("Coverage", selection: $otherSources) {
              Text("All coverage").tag(false)
              Text("Other sources").tag(true)
            }.pickerStyle(.segmented).padding(.top, 6)
          }
        }.padding(.horizontal).padding(.top, 8)
        if let members {
          let visible = members.filter { !otherSources || $0.feed?.id != origin.feed?.id }
          List(visible) { article in
            Button {
              if !embedded { dismiss() }
              open(article)
            } label: {
              VStack(alignment: .leading, spacing: 6) {
                if article.developing {
                  Label("Developing", systemImage: "arrow.up.right").font(.caption.bold())
                    .foregroundStyle(Color.readerAction)
                } else if article.id == event.representativeArticleId {
                  Label("Representative article", systemImage: "star.fill").font(.caption.bold())
                    .foregroundStyle(.secondary)
                }
                HStack(alignment: .top, spacing: 10) {
                  VStack(spacing: 0) {
                    Circle().fill(article.status == "unread" ? Color.readerAction : .secondary).frame(width: 9, height: 9)
                    Rectangle().fill(.secondary.opacity(0.35)).frame(width: 1)
                  }.padding(.top, 4)
                  VStack(alignment: .leading) {
                    if let date = article.publicationDate {
                      Text(date.formatted(date: .abbreviated, time: .shortened)).font(.caption).foregroundStyle(.secondary)
                    }
                    ArticleRow(article: article)
                  }
                }
              }.contentShape(Rectangle())
            }.buttonStyle(.plain)
              .listRowBackground(article.id == origin.id ? Color.blue.opacity(0.10) : Color.clear)
          }.listStyle(.plain)
            .overlay {
              if visible.isEmpty {
                ContentUnavailableView("No other coverage", systemImage: "square.stack")
              }
            }
        } else if let failure {
          ContentUnavailableView {
            Label("Coverage unavailable", systemImage: "wifi.exclamationmark")
          } description: {
            Text(failure)
          } actions: {
            Button("Try again") { Task { await load() } }
          }
        } else {
          ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity)
        }
      }.navigationTitle("Story timeline").navigationBarTitleDisplayMode(.inline)
        .toolbar { Button("Done") { if let close { close() } else { dismiss() } } }
        .task { await load() }
    }.presentationDetents([.large]).presentationDragIndicator(.visible).tint(.readerAction)
  }

  private func load() async {
    failure = nil
    do { members = try await api.eventArticles(event) } catch {
      failure = error.localizedDescription
    }
  }
}
