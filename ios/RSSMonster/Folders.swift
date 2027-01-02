import SwiftUI

struct FolderRules: Equatable {
  var category: Int?
  var status = ""
  var date = ""
  var extra = ""
  var style = ReadingStyle()
  var limit = 50

  init(_ folder: SmartFolder) {
    limit = folder.limitCount
    // Keep quoted phrases and advanced web filters intact when changing a picker.
    var other: [String] = []
    for match in folder.query.matches(of: #/(?:[A-Za-z]+:)?"(?:\\.|[^"\\])*"|\S+/#) {
      let token = String(match.0)
      let value = String(token.drop(while: { $0 != ":" }).dropFirst())
      switch token.lowercased() {
      case "unread:true", "read:true", "saved:true":
        if status.isEmpty { status = token.lowercased() } else { other.append(token) }
      case "@today", "@yesterday", "@lastweek": date = token.lowercased()
      case "grouping:event": style.events = true
      case "grouping:none": style.events = false
      default:
        if token.lowercased().hasPrefix("category:"), let id = Int(value) {
          category = id
        } else if token.lowercased().hasPrefix("limit:"), let size = Int(value) {
          limit = size
        } else if token.lowercased().hasPrefix("sort:"),
          let order = ArticleOrder.allCases.first(where: {
            $0.rawValue.lowercased() == value.lowercased()
          })
        {
          style.order = order
        } else {
          other.append(token)
        }
      }
    }
    extra = other.joined(separator: " ")
  }
  var query: String {
    [
      category.map { "category:\($0)" } ?? "", status, date, extra.trimmed,
      "sort:" + style.order.rawValue, style.events ? "grouping:event" : "grouping:none",
      "limit:\(limit)",
    ].filter { !$0.isEmpty }.joined(separator: " ")
  }
}

struct FolderDirectory: View {
  let store: ManagementStore
  let wide: Bool
  let choose: (Int?) -> Void
  var body: some View {
    List {
      if wide {
        HStack {
          Image("Mascot").resizable().scaledToFit().frame(width: 48, height: 52)
          Text("RSSMonster").font(.title3.bold())
        }.listRowBackground(Color.clear)
      }
      ForEach(store.collection?.smartFolders ?? []) { folder in
        Button {
          choose(folder.id)
        } label: {
          HStack {
            Image(systemName: "folder.badge.gearshape").foregroundStyle(Color.readerAction)
            Text(folder.name).fontWeight(.medium)
            Spacer()
            if let count = folder.articleCount { Text("\(count)").foregroundStyle(.secondary) }
            if !wide { Image(systemName: "chevron.right").foregroundStyle(.tertiary) }
          }.contentShape(Rectangle()).padding(.vertical, 4)
        }.buttonStyle(.plain).accessibilityIdentifier("folder-" + folder.name)
          .listRowBackground(
            wide && store.selection == .folder(folder.id)
              ? Color.blue.opacity(0.13) : Color(uiColor: .secondarySystemGroupedBackground))
      }
      Button("New Smart Folder", systemImage: "plus") { choose(nil) }.disabled(
        store.collection == nil)
      if wide {
        Button("Manage Feeds", systemImage: "antenna.radiowaves.left.and.right") {
          store.selectTab(.feeds)
        }
      }
    }
  }
}

struct FolderEditor: View {
  let store: ManagementStore
  @State private var collection: FolderCollection
  let wide: Bool
  @State private var draft: SmartFolder
  @State private var rules: FolderRules
  @State private var deleting = false
  @State private var advanced = false
  @State private var selectingTag = false
  @State private var page: Page?
  @State private var problem: String?
  @State private var preview = false
  init(store: ManagementStore, collection: FolderCollection, id: Int?, wide: Bool) {
    self.store = store
    _collection = State(initialValue: collection)
    self.wide = wide
    let folder =
      collection.smartFolders.first { $0.id == id }
      ?? SmartFolder(
        query: store.intelligent
          ? "unread:true @lastweek sort:recommended grouping:event"
          : "unread:true @lastweek sort:desc grouping:none")
    _draft = State(initialValue: folder)
    let initial = FolderRules(folder)
    _rules = State(initialValue: initial)
    _advanced = State(initialValue: !initial.extra.isEmpty)
  }
  private func save(remove: Bool) {
    var copy = collection
    var folder = draft
    folder.name = folder.name.trimmed
    folder.query = rules.query
    folder.limitCount = rules.limit
    if rules.status != "unread:true" { folder.markAsReadOnScroll = false }
    if let index = copy.smartFolders.firstIndex(where: { $0.id == folder.id }) {
      if remove { copy.smartFolders.remove(at: index) } else { copy.smartFolders[index] = folder }
    } else if !remove {
      copy.smartFolders.append(folder)
    }
    store.update { _ = try await store.api.saveFolders(copy) }
  }
  var body: some View {
    HStack(spacing: 0) {
      Form {
        Section("Name") { TextField("Folder name", text: $draft.name) }
        Section("Filters") {
          Picker("Category", selection: $rules.category) {
            Text("All categories").tag(Int?.none)
            if let id = rules.category, !store.categories.contains(where: { $0.id == id }) {
              Text("Unavailable").tag(Optional(id))
            }
            ForEach(store.categories) { Text($0.name).tag(Optional($0.id)) }
          }.accessibilityIdentifier("folder-category")
          Picker("Status", selection: $rules.status) {
            Text("All").tag("")
            Text("Unread").tag("unread:true")
            Text("Read").tag("read:true")
            Text("Saved").tag("saved:true")
          }
          Picker("Published", selection: $rules.date) {
            Text("Any time").tag("")
            Text("Today").tag("@today")
            Text("Yesterday").tag("@yesterday")
            Text("Last 7 days").tag("@lastweek")
          }
          Button("Choose tag", systemImage: "tag") { selectingTag = true }
          if advanced {
            TextField("Additional filters", text: $rules.extra, axis: .vertical)
              .autocorrectionDisabled().textInputAutocapitalization(.never)
            Text("Try title:space or quality:>=0.8").font(.caption).foregroundStyle(.secondary)
          } else {
            Button("Add filter", systemImage: "plus.circle.fill") { advanced = true }
          }
        }
        Section("Display") {
          Picker("Sort", selection: $rules.style.order) {
            ForEach(
              ArticleOrder.allCases.filter {
                store.intelligent || !$0.ranked || $0 == rules.style.order
              }, id: \.self
            ) { Text($0.label).tag($0) }
          }
          if store.intelligent || rules.style.events {
            Picker("Group by", selection: $rules.style.events) {
              Text("Events").tag(true)
              Text("None").tag(false)
            }
          }
          Picker("Maximum articles", selection: $rules.limit) {
            ForEach(Set([50, 100, 250, 500, rules.limit]).sorted(), id: \.self) {
              Text("\($0)").tag($0)
            }
          }
          if rules.status == "unread:true" {
            Toggle("Mark as read while scrolling", isOn: $draft.markAsReadOnScroll)
          }
        }
        if !wide {
          Button(
            page.map { "Preview \($0.total ?? $0.articles.count) articles" } ?? "Preview",
            systemImage: "eye"
          ) { preview = true }.disabled(page == nil)
          if let problem { Text(problem) }
        }
        if draft.id != nil {
          Button("Delete Smart Folder", systemImage: "trash", role: .destructive) {
            deleting = true
          }
        }
      }.contentMargins(.horizontal, wide ? 16 : nil, for: .scrollContent).frame(
        maxWidth: wide ? 365 : nil)
      if wide {
        Divider()
        VStack(alignment: .leading, spacing: 4) {
          Text("Preview").font(.largeTitle.bold()).padding(.horizontal)
          results
        }
      }
    }.navigationTitle(draft.id == nil ? "New Smart Folder" : "Edit Smart Folder")
      .navigationBarTitleDisplayMode(.inline)
      .toolbar { Button("Save") { save(remove: false) }.disabled(draft.name.trimmed.isEmpty) }
      .navigationDestination(isPresented: $preview) { results.navigationTitle("Preview") }
      .sheet(isPresented: $selectingTag) {
        NavigationStack {
          Tags(api: store.api, choose: { name in
            let escaped = name.replacingOccurrences(of: "\\", with: "\\\\")
              .replacingOccurrences(of: "\"", with: "\\\"")
            rules.extra = (rules.extra + " tag:\"\(escaped)\"").trimmed
            advanced = true
          })
        }.tint(.readerAction)
      }
      .alert("Delete this Smart Folder?", isPresented: $deleting) {
        Button("Delete", role: .destructive) { save(remove: true) }
        Button("Cancel", role: .cancel) {}
      } message: {
        Text("The matching articles will stay in your library.")
      }
      .task(id: rules.query) {
        page = nil
        problem = nil
        do {
          try await Task.sleep(for: .milliseconds(400))
          let filter = ArticleFilter(search: rules.query, style: rules.style)
          let result = try await store.api.articles(
            in: .all, cursor: nil, filter: filter, since: nil)
          if !Task.isCancelled { page = result }
        } catch { if !Task.isCancelled { problem = error.localizedDescription } }
      }
  }
  @ViewBuilder private var results: some View {
    if let page {
      List {
        Text("\(page.total ?? page.articles.count) matching articles").font(.subheadline)
          .foregroundStyle(.secondary)
        ForEach(page.articles) { article in
          NavigationLink {
            OnlineReader(
              api: store.api, article: article,
              positionKey: "library.\(store.api.accountKey).position.\(article.id)")
          } label: {
            ArticleRow(article: article, showDate: true)
          }
        }
        if page.hasMore {
          Text("Showing the first 20 articles").font(.caption).foregroundStyle(.secondary)
        }
      }.listStyle(.plain).contentMargins(.horizontal, 16, for: .scrollContent)
    } else if let problem {
      Text(problem).padding()
    } else {
      ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity)
    }
  }
}
