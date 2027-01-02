import SwiftUI

struct InterestList: View {
  let api: API
  var wide = false
  @Environment(\.dismiss) private var dismiss
  @State private var selected: Int?
  @State private var topics: [Topic]?
  @State private var failure: String?
  @State private var search = ""

  var body: some View {
    if wide {
      HStack(spacing: 0) {
        NavigationStack {
          list
            .toolbar { Button("Close interests") { dismiss() } }
        }.frame(minWidth: 250, idealWidth: 320, maxWidth: 350)
        Divider()
        NavigationStack {
          if let topic = topics?.first(where: { $0.id == selected }) {
            detail(topic).id(topic.id)
          } else {
            ContentUnavailableView("Select an interest", systemImage: "scope")
          }
        }
      }
    } else {
      list
    }
  }

  private func detail(_ topic: Topic) -> some View {
    InterestDetail(api: api, topic: topic) { changed in
      if let i = topics?.firstIndex(where: { $0.id == changed.id }) { topics?[i] = changed }
    }
  }

  private func topicLabel(_ topic: Topic) -> some View {
    VStack(alignment: .leading, spacing: 5) {
      Text(topic.name).font(.headline)
      Text(topic.muted ? "Muted" : "\(topic.polarity.capitalized) · \(topic.lifecycle)")
        .font(.subheadline).foregroundStyle(.secondary)
      ProgressView(value: topic.evidenceStrength, total: 100).tint(.readerAction)
        .accessibilityLabel("Preference strength")
    }.padding(.vertical, 4)
  }

  private var list: some View {
    List {
      Section {
        if let topics {
          ForEach(
            topics.filter { search.isEmpty || $0.name.localizedCaseInsensitiveContains(search) }
          ) { topic in
            if wide {
              Button {
                selected = topic.id
              } label: {
                topicLabel(topic)
              }.tint(.primary)
                .listRowBackground(
                  selected == topic.id
                    ? Color.blue.opacity(0.13) : Color(uiColor: .secondarySystemGroupedBackground))
            } else {
              NavigationLink {
                detail(topic)
              } label: {
                topicLabel(topic)
              }
            }
          }
          if topics.isEmpty { Text("Interests appear as the server learns from your reading.") }
        } else if let failure {
          Text(failure)
        } else {
          ProgressView()
        }
      } header: {
        Text("Topics learned from your reading")
      }
      Section("Reading activity") {
        NavigationLink {
          ReadingActivity()
        } label: {
          Label("Reading activity", systemImage: "book")
        }
        NavigationLink {
          MutedFeeds(api: api)
        } label: {
          Label("Muted feeds", systemImage: "speaker.slash")
        }
      }
    }.navigationTitle("Your Interests").searchable(text: $search)
      .task {
        do {
          topics = try await api.topics()
          if wide, selected == nil { selected = self.topics?.first?.id }
        } catch { failure = error.localizedDescription }
      }
  }
}

struct ReadingActivity: View {
  @EnvironmentObject private var store: OfflineStore
  var body: some View {
    Form {
      Section {
        Toggle(
          "Personalize from reading",
          isOn: Binding(get: { store.personalize }, set: { store.setPersonalization($0) }))
      } footer: {
        Text(
          "On this device, use active reading time and scrolling to improve recommendations. Turning this off discards unsent observations. Saved articles, feedback and reading positions still sync."
        )
      }
      Section("Signals used") {
        Label("Time spent reading", systemImage: "clock")
        Label("Scroll depth", systemImage: "arrow.down.to.line")
        Label("Deep reads", systemImage: "text.book.closed")
      }
      if store.personalize {
        Label(
          store.queuedSamples == 0 ? "Activity synced" : "\(store.queuedSamples) waiting to sync",
          systemImage: store.queuedSamples == 0 ? "checkmark.icloud" : "icloud.and.arrow.up")
      }
    }.navigationTitle("Reading activity")
  }
}

struct InterestDetail: View {
  let api: API
  @State var topic: Topic
  let updated: (Topic) -> Void
  @State private var busy = false
  @State private var failure: String?
  var body: some View {
    List {
      if let url = imageURL(topic.representativeArticles?.first?.imageUrl) {
        AsyncImage(url: url) { phase in
          if let image = phase.image {
            Color.clear.aspectRatio(2.6, contentMode: .fit).overlay(
              image.resizable().scaledToFill()
            ).clipped()
          }
        }.listRowInsets(EdgeInsets())
      }
      Section {
        Label(
          "\(topic.polarity.capitalized) preference · \(topic.evidenceStrength.formatted()) / 100",
          systemImage: "star.fill")
        Picker(
          "Preference",
          selection: Binding(
            get: { topic.muted },
            set: { value in
              Task { await load(value) }
            })
        ) {
          Text("Automatic").tag(false)
          Text("Muted").tag(true)
        }.pickerStyle(.segmented).disabled(busy)
      } footer: {
        Text("Muted interests no longer influence recommendations.")
      }
      if let failure { Text(failure).foregroundStyle(.red) }
      Section("What shaped this") {
        if let evidence = topic.evidence {
          ForEach(["saved", "openedOriginals", "deepReads", "negativeFeedback"], id: \.self) {
            key in
            if let count = evidence[key] {
              LabeledContent(
                [
                  "saved": "Saved", "openedOriginals": "Opened originals",
                  "deepReads": "Deep reads",
                  "negativeFeedback": "Not interested",
                ][key] ?? key, value: count.formatted())
            }
          }
        }
        ForEach(topic.representativeArticles ?? []) { item in
          NavigationLink {
            SupportingArticle(api: api, id: item.id)
          } label: {
            SuggestionRow(item: item)
          }
        }
      }
    }.navigationTitle(topic.name).task { await load(nil) }
  }
  private func load(_ value: Bool?) async {
    busy = true
    failure = nil
    defer { busy = false }
    do {
      topic = try await api.topic(topic.id, muted: value)
      updated(topic)
    } catch { failure = error.localizedDescription }
  }
}

struct SuggestionRow: View {
  let item: Suggestion
  var body: some View {
    HStack {
      VStack(alignment: .leading, spacing: 5) {
        Text(item.title ?? "Untitled article").font(.headline)
        Text(item.sourceName ?? "").font(.caption).foregroundStyle(.secondary)
      }
      Spacer()
      if item.imageUrl != nil { FeedIcon(address: item.imageUrl, size: 62, crop: true) }
    }
  }
}

private struct SupportingArticle: View {
  let api: API
  let id: Int
  @State private var article: Article?
  @State private var failure: String?
  var body: some View {
    Group {
      if let article {
        Reader(article: article)
      } else if let failure {
        Text(failure)
      } else {
        ProgressView()
      }
    }.task {
      do {
        article = try await api.detail(id)
        if article == nil { failure = "Article unavailable" }
      } catch { failure = error.localizedDescription }
    }
  }
}

struct MutedFeeds: View {
  let api: API
  @State private var feeds: [Mute]?
  @State private var failure: String?
  var body: some View {
    List {
      if let failure { Text(failure).foregroundStyle(.red) }
      if let feeds {
        if feeds.isEmpty { Text("No muted feeds").foregroundStyle(.secondary) }
        ForEach(feeds) { feed in
          VStack(alignment: .leading) {
            Text(feed.feedName).font(.headline)
            if let date = feed.until { Text("Paused until \(date.formatted())").font(.caption) }
            Button("Unmute") {
              Task {
                do {
                  try await api.mute(feed.id, enabled: false)
                  self.feeds?.removeAll { $0.id == feed.id }
                } catch { failure = error.localizedDescription }
              }
            }
          }
        }
      }
    }.navigationTitle("Muted feeds").task {
      do { feeds = try await api.mutedFeeds() } catch { failure = error.localizedDescription }
    }
  }
}
