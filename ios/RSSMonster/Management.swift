import SwiftUI

enum ManagementTab: String, CaseIterable, Identifiable {
  case feeds = "Manage Feeds"
  case categories = "Categories"
  case folders = "Smart Folders"
  case transfer = "Subscriptions"
  var id: Self { self }
  var icon: String {
    switch self {
    case .feeds: "antenna.radiowaves.left.and.right"
    case .categories: "folder"
    case .folders: "folder.badge.gearshape"
    case .transfer: "arrow.up.arrow.down"
    }
  }
}

enum Editor: Hashable {
  case feed(Int)
  case category(Int?)
  case folder(Int?)
}

@MainActor @Observable final class ManagementStore {
  let api: API
  let intelligent: Bool
  var tab: ManagementTab
  var selection: Editor?
  var categories: [Category]
  var feeds: [Subscription] = []
  var collection: FolderCollection?
  var busy = false
  var failure: String?
  var notice: String?
  var changed = false
  init(api: API, tab: ManagementTab, categories: [Category], intelligent: Bool) {
    self.api = api
    self.tab = tab
    self.categories = categories
    self.intelligent = intelligent
  }
  func run(_ action: @escaping @MainActor () async throws -> Void) {
    guard !busy else { return }
    busy = true
    notice = nil
    Task {
      defer { busy = false }
      do { try await action() } catch { failure = error.localizedDescription }
    }
  }
  func update(_ action: @escaping @MainActor () async throws -> Void, close: Bool = true) {
    run {
      self.changed = true
      do { try await action() } catch {
        try? await self.reload()
        throw error
      }
      if close { self.selection = nil }
      try await self.reload()
    }
  }
  func reload() async throws {
    categories = try await api.overview(ReadingStyle()).categories
    if tab == .feeds || tab == .transfer { feeds = try await api.subscriptions() }
    if tab == .folders { collection = try await api.folders() }
  }
  func selectTab(_ new: ManagementTab) {
    tab = new
    selection = nil
    load()
  }
  func load() {
    run {
      try await self.reload()
      if self.tab == .feeds, let first = self.feeds.first(where: { $0.warning }) ?? self.feeds.first
      {
        self.selection = .feed(first.id)
      }
      if self.tab == .folders, let first = self.collection?.smartFolders.first {
        self.selection = .folder(first.id)
      }
    }
  }
}

struct Management: View {
  @State var store: ManagementStore
  let finished: (Bool, Selection?) -> Void
  @State private var add = false
  @State private var path: [Editor] = []
  @State private var showingTransfer: TransferAction?
  var body: some View {
    GeometryReader { geo in
      let wide = geo.size.width >= 950
      HStack(spacing: 0) {
        if wide {
          if store.tab != .folders && store.tab != .transfer {
            sidebar.frame(width: geo.size.width * 0.22)
            Divider()
          }
          NavigationStack { master(wide: true) }
            .frame(width: store.tab == .transfer ? nil : geo.size.width * 0.30)
          if store.tab != .transfer {
            Divider()
            if let selected = store.selection {
              NavigationStack { editor(selected, wide: true) }.id(selected)
            } else {
              ContentUnavailableView("Select an item", systemImage: store.tab.icon)
            }
          }
        } else {
          NavigationStack(path: $path) {
            master(wide: false)
              .navigationDestination(for: Editor.self) { editor($0, wide: false) }
          }
        }
      }
      .onChange(of: store.selection) { _, new in if new == nil { path = [] } }
      .onChange(of: wide) { if !$1 { path = [] } }
    }
    .tint(.readerAction)
    .disabled(store.busy)
    .overlay {
      if store.busy {
        ProgressView().padding(20).background(
          .regularMaterial, in: RoundedRectangle(cornerRadius: 16))
      }
    }
    .task { store.load() }
    .alert(
      "Subscriptions",
      isPresented: Binding(get: { store.failure != nil }, set: { if !$0 { store.failure = nil } })
    ) {
      Button("OK") {}
    } message: {
      Text(store.failure ?? "")
    }
    .sheet(isPresented: $add) {
      AddFeed(
        categories: store.categories,
        createCategory: { name in
          let id = try await store.api.createCategory(name)
          store.changed = true
          try await store.reload()
          return id
        }
      ) { url, id in
        try await store.api.subscribe(url: url, category: id)
        store.changed = true
        try await store.reload()
      }
    }
    .sheet(item: $showingTransfer) { action in TransferSheet(store: store, action: action) }
    .safeAreaInset(edge: .bottom) {
      if let notice = store.notice {
        Button {
          store.notice = nil
        } label: {
          Label(notice, systemImage: "xmark.circle").padding(12)
        }.background(.regularMaterial, in: Capsule())
      }
    }
  }

  private var sidebar: some View {
    List {
      HStack {
        Image("Mascot").resizable().scaledToFit().frame(width: 48, height: 52)
        Text("RSSMonster").font(.title3.bold())
      }
      Section("Library") {
        ForEach(ManagementTab.allCases.filter { $0 != .transfer }) { tab in
          Button {
            store.selectTab(tab)
          } label: {
            Label(tab.rawValue, systemImage: tab.icon).foregroundStyle(Color.primary)
          }.listRowBackground(tab == store.tab ? Color.blue.opacity(0.15) : Color.clear)
        }
      }
      Section("Transfer") { transferButtons }
    }.listStyle(.sidebar)
  }
  private var transferButtons: some View {
    ForEach(TransferAction.allCases) { action in
      Button(action.rawValue, systemImage: action.icon) { showingTransfer = action }
    }
  }
  private func open(_ item: Editor, wide: Bool) {
    store.selection = item
    if !wide { path = [item] }
  }
  private func master(wide: Bool) -> some View {
    Group {
      switch store.tab {
      case .feeds:
        FeedDirectory(store: store, wide: wide) {
          open(.feed($0), wide: wide)
        } transfer: {
          transferButtons
        }
      case .categories:
        CategoryDirectory(store: store) { open(.category($0), wide: wide) }
      case .folders:
        FolderDirectory(store: store, wide: wide) { open(.folder($0), wide: wide) }
      case .transfer:
        Form {
          HStack {
            Image("Mascot").resizable().scaledToFit().frame(width: 66, height: 66)
            VStack(alignment: .leading) {
              Text("RSSMonster").font(.headline)
              Label("Connected", systemImage: "circle.fill").font(.caption).foregroundStyle(.green)
            }
          }
          Section {
            transferButtons
          } header: {
            Text("Transfer")
          } footer: {
            Text("Move feeds and categories between readers.")
          }
          Section("Library") {
            ForEach(ManagementTab.allCases.filter { $0 != .transfer }) { tab in
              Button(tab.rawValue, systemImage: tab.icon) { store.selectTab(tab) }
            }
          }
        }
      }
    }
    .navigationTitle(store.tab.rawValue)
    .navigationBarTitleDisplayMode(.large)
    .toolbar {
      ToolbarItem(placement: .cancellationAction) {
        Button("Done") { finished(store.changed, nil) }
      }
      if store.tab != .transfer {
        ToolbarItem(placement: .primaryAction) {
          Button {
            switch store.tab {
            case .feeds: add = true
            case .categories: open(.category(nil), wide: wide)
            case .folders: open(.folder(nil), wide: wide)
            case .transfer: break
            }
          } label: {
            Image(systemName: "plus")
          }.accessibilityLabel(
            store.tab == .feeds
              ? "Add Feed" : store.tab == .folders ? "New Smart Folder" : "New Category")
        }
      }
    }
    .refreshable {
      do { try await store.reload() } catch { store.failure = error.localizedDescription }
    }
  }
  @ViewBuilder private func editor(_ selected: Editor, wide: Bool) -> some View {
    switch selected {
    case .feed(let id):
      if let feed = store.feeds.first(where: { $0.id == id }) {
        FeedEditor(store: store, feed: feed) {
          finished(store.changed, .feed(id: id, categoryID: feed.categoryId))
        }
      }
    case .category(let id):
      CategoryEditor(store: store, category: store.categories.first(where: { $0.id == id }))
    case .folder(let id):
      if let collection = store.collection {
        FolderEditor(store: store, collection: collection, id: id, wide: wide)
      }
    }
  }
}
