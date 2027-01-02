import SwiftUI

struct FeedDirectory<Transfer: View>: View {
  let store: ManagementStore
  let wide: Bool
  let choose: (Int) -> Void
  @ViewBuilder let transfer: () -> Transfer
  @State private var search = ""
  @State private var warnings = false

  var body: some View {
    let matches = Dictionary(
      grouping: store.feeds.filter {
        (!warnings || $0.warning)
          && (search.isEmpty || $0.feedName.localizedCaseInsensitiveContains(search)
            || $0.url.localizedCaseInsensitiveContains(search))
      }, by: \.categoryId)
    List {
      Section {
        HStack {
          Image(systemName: "magnifyingglass").foregroundStyle(.secondary)
          TextField("Search feeds", text: $search).autocorrectionDisabled()
          if !search.isEmpty {
            Button("Clear", systemImage: "xmark.circle.fill") { search = "" }.labelStyle(.iconOnly)
          }
        }.padding(9).background(.secondary.opacity(0.13), in: RoundedRectangle(cornerRadius: 12))
        Picker("Status", selection: $warnings) {
          Text("All").tag(false)
          Text("Needs attention").tag(true)
        }.pickerStyle(.segmented)
      }.listRowBackground(Color.clear).listRowInsets(
        EdgeInsets(top: 5, leading: 0, bottom: 5, trailing: 0)
      ).listRowSeparator(.hidden)
      if matches.isEmpty && !store.busy {
        ContentUnavailableView(
          warnings ? "No issues found" : "No matching feeds",
          systemImage: "antenna.radiowaves.left.and.right")
      }
      ForEach(store.categories) { category in
        if let feeds = matches[category.id] {
          Section(category.name) {
            ForEach(feeds) { feed in
              Button {
                choose(feed.id)
              } label: {
                HStack(spacing: 10) {
                  FeedIcon(address: feed.favicon, size: 38, crop: true)
                  VStack(alignment: .leading, spacing: 3) {
                    Text(feed.feedName).font(.headline).lineLimit(2)
                    Text(URL(string: feed.url)?.host ?? feed.url).font(.subheadline)
                      .foregroundStyle(.secondary).lineLimit(1)
                  }
                  Spacer()
                  if feed.warning {
                    Image(systemName: "exclamationmark.triangle.fill").foregroundStyle(Color.readerAction)
                      .accessibilityLabel("Needs attention")
                  }
                  if !wide {
                    Image(systemName: "chevron.right").font(.caption.bold()).foregroundStyle(
                      .tertiary)
                  }
                }.foregroundStyle(.primary).padding(.vertical, 3).contentShape(Rectangle())
              }.buttonStyle(.plain).accessibilityIdentifier("feed-" + feed.feedName)
                .listRowBackground(
                  wide && store.selection == .feed(feed.id)
                    ? Color.blue.opacity(0.14) : Color(uiColor: .secondarySystemGroupedBackground))
            }
          }
        }
      }
      if !wide { Section { transfer() } }
    }
  }
}

struct FeedEditor: View {
  let store: ManagementStore
  let feed: Subscription
  let open: () -> Void
  @State private var name: String
  @State private var address: String
  @State private var category: Int
  @State private var removing = false
  @State private var health = false
  @FocusState private var editingURL: Bool
  init(store: ManagementStore, feed: Subscription, open: @escaping () -> Void) {
    self.store = store
    self.feed = feed
    self.open = open
    _name = State(initialValue: feed.feedName)
    _address = State(initialValue: feed.url)
    _category = State(initialValue: feed.categoryId)
  }
  private var valid: Bool {
    guard !name.trimmed.isEmpty, let url = URL(string: address.trimmed), let host = url.host,
      !host.isEmpty
    else { return false }
    return ["https", "http"].contains(url.scheme?.lowercased() ?? "")
  }
  private var refresh: some View {
    Button("Refresh now", systemImage: "arrow.clockwise") {
      store.update(
        {
          do { try await store.api.change("feeds/\(feed.id)/retry", [:]) } catch APIError.response(
            409)
          { throw ManagementError("This Feed is already being refreshed.") }
          store.notice = "Refresh finished. Check Feed Health for details."
        }, close: false)
    }
  }
  private func timestamp(_ value: String?) -> String {
    guard let value,
      let date = try? Date.ISO8601FormatStyle(includingFractionalSeconds: true).parse(value)
    else { return "Never" }
    return date.formatted(date: .abbreviated, time: .shortened)
  }
  @ViewBuilder private var times: some View {
    LabeledContent("Last checked", value: timestamp(feed.lastCrawlAt))
    LabeledContent(
      "Last success", value: timestamp(feed.lastSuccessfulCrawlAt ?? feed.lastSuccessAt))
  }
  private var status: some View {
    Label(
      feed.warning ? "Needs attention" : feed.health.capitalized,
      systemImage: feed.warning ? "exclamationmark.triangle.fill" : "waveform.path.ecg"
    ).foregroundStyle(feed.warning ? Color.readerAction : Color.primary)
  }
  var body: some View {
    Form {
      HStack(spacing: 16) {
        FeedIcon(address: feed.favicon, size: 68, crop: true)
        VStack(alignment: .leading) {
          Text(feed.feedName).font(.title2.bold())
          Text(URL(string: feed.url)?.host ?? "").foregroundStyle(.secondary)
        }
      }.padding(.vertical, 6)
      Section {
        LabeledContent("Name") {
          TextField("Feed name", text: $name).multilineTextAlignment(.trailing)
        }
        LabeledContent("Feed URL") {
          TextField("Feed URL", text: $address).keyboardType(.URL).textInputAutocapitalization(
            .never
          ).autocorrectionDisabled().multilineTextAlignment(.trailing).focused($editingURL)
        }
        Picker("Category", selection: $category) {
          ForEach(store.categories) { Text($0.name).tag($0.id) }
        }
      }
      Section("Feed health") {
        Button {
          health = true
        } label: {
          HStack {
            status
            Spacer()
            Image(systemName: "chevron.right").foregroundStyle(.secondary)
          }
        }.accessibilityIdentifier("feed-health")
        if let message = feed.errorMessage, feed.warning {
          Text(message).font(.footnote).foregroundStyle(.secondary)
        }
        LabeledContent(
          "Last success", value: timestamp(feed.lastSuccessfulCrawlAt ?? feed.lastSuccessAt))
        refresh
      }
      Button("Open Feed", systemImage: "newspaper", action: open)
      Button("Unsubscribe", systemImage: "trash", role: .destructive) { removing = true }
    }.navigationDestination(isPresented: $health) { history }.navigationTitle("Edit Feed")
      .navigationBarTitleDisplayMode(.inline)
      .toolbar {
        Button("Save") {
          store.update {
            var fields: [String: Any] = ["feedName": name.trimmed, "categoryId": category]
            if address.trimmed != feed.url { fields["url"] = address.trimmed }
            do {
              try await store.api.change("feeds/\(feed.id)", fields, method: "PUT")
            } catch APIError.response(409) { throw APIError.duplicateFeed }
          }
        }.disabled(!valid)
      }
      .alert("Unsubscribe from \(feed.feedName)?", isPresented: $removing) {
        Button("Unsubscribe", role: .destructive) {
          store.update {
            _ = try await store.api.managementData("feeds/\(feed.id)", method: "DELETE")
          }
        }
        Button("Cancel", role: .cancel) {}
      } message: {
        Text("This removes the Feed and its Articles from your library.")
      }
  }
  @State private var checks: [CrawlHistory.Check]?
  private var history: some View {
    List {
      Section {
        status.font(.headline)
        times
        if let message = feed.errorMessage { Text(message).font(.footnote) }
      }
      Section("Recent checks") {
        if let checks {
          if checks.isEmpty { Text("No checks yet").foregroundStyle(.secondary) }
          ForEach(checks) { check in
            HStack {
              Circle().fill(check.status == "FAILED" ? .orange : .green).frame(width: 9, height: 9)
              Text(timestamp(check.completedAt))
              Spacer()
              Text(
                (check.errorCategory ?? check.status).replacingOccurrences(of: "_", with: " ")
                  .capitalized
              )
              .foregroundStyle(check.status == "FAILED" ? Color.readerAction : .secondary)
            }.font(.subheadline)
          }
        } else {
          ProgressView()
        }
      }
      Section {
        refresh
        Button("Edit feed URL", systemImage: "pencil") {
          health = false
          editingURL = true
        }
      }
    }.navigationTitle("Feed Health")
      .task(id: feed.lastCrawlAt) {
        do {
          let response: CrawlHistory = try await store.api.management(
            "feeds/\(feed.id)/observability")
          checks = response.recentCrawls
        } catch {
          if !Task.isCancelled {
            checks = []
            store.failure = error.localizedDescription
          }
        }
      }
  }
}

extension String {
  var trimmed: String { trimmingCharacters(in: .whitespacesAndNewlines) }
}
