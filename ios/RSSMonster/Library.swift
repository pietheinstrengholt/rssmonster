import SwiftUI

struct Library: View {
  let api: API
  let signOut: (Bool) -> Void
  @EnvironmentObject private var offline: OfflineStore
  @EnvironmentObject private var notifications: Notifications
  @Environment(\.colorScheme) private var colorScheme
  @Environment(\.scenePhase) private var phase
  @Environment(\.horizontalSizeClass) private var widthClass
  @Environment(\.dynamicTypeSize) private var textSize
  @Environment(\.verticalSizeClass) private var heightClass
  @State private var passage = ReadingPassage()
  @State private var inspect: Article?
  @State private var editingTags: Article?
  @State private var showTags = false
  @State private var tagSelection = false
  @State private var briefingVersion = 0
  @State private var showInterests = false
  @State private var showBriefing = false
  @State private var muteTarget: Article?
  @State private var feedbackNotice: String?
  @State private var portrait = false
  @State private var columns = NavigationSplitViewVisibility.all
  @State private var overview: Overview?
  @State private var countsGrouped = false
  @State private var returnToRow: Int?
  @State private var confirmSignOut = false
  @State private var onboardingImport: ManagementStore?
  @State private var selection: Selection?
  @State private var articleID: Int?
  @State private var rows: [Article] = []
  @State private var next: ArticleContinuation?
  @State private var loading = false
  @State private var previewing = false
  @State private var slowRanking = false
  @State private var backgrounded = false
  @State private var writing = false
  @State private var preparing = false
  @State private var choosing = false
  @State private var checked = Set<Int>()
  @State private var pendingRead: ReadRequest?
  @State private var deleting: Article?
  @State private var undo: ReadingUndo?
  @State private var onScreen = Set<Int>()
  @State private var showLatest = 0
  @State private var boundary: Int?
  @State private var arrivals = 0
  @State private var checkID = UUID()
  @State private var scrollStart: Int?
  @State private var scrolledFeedID: Int?
  @State private var scrollUndo: ReadingUndo?
  @State private var userScrolling = false
  @State private var protectedUnread = Set<Int>()
  @State private var passed = Set<Int>()
  @State private var pendingScroll = Set<Int>()
  @State private var resumeID: Int?
  @State private var launchPreview: FirstPage?
  @AppStorage("readOnScroll") private var readOnScroll = false
  @State private var failure: String?

  @AppStorage("byDate") private var byDate = true
  @AppStorage("compact") private var compact = false
  @AppStorage("autoRead") private var autoRead = false
  @AppStorage("inAppLinks") private var inAppLinks = false
  @AppStorage("paper") private var paper = Paper.system
  @State private var collapsed = Set<Int>()
  @State private var filter = ArticleFilter()
  @State private var scope = Selection.all
  @State private var search = ""
  @State private var localSearch = false
  @State private var cutoff: Date?
  @State private var showingSettings = false
  @State private var intelligent = false
  @State private var coverage: Article?
  @State private var relatedID: Int?
  @State private var defaultQuality: QualityFilters?
  @State private var showingFilter = false
  @State private var showingAppearance = false
  @State private var adding = false
  @State private var manager: ManagementTab?
  @State private var folders: [SmartFolder] = []
  @State private var priorStyle: ReadingStyle?
  @State private var folderStatus: String?
  private var currentFolder: SmartFolder? {
    guard case .folder(let id, _) = selection else { return nil }
    return folders.first { $0.id == id }
  }
  private var effectiveScroll: Bool {
    selection == .briefing ? overview?.briefingMarkAsReadOnScroll == true : currentFolder?.markAsReadOnScroll ?? readOnScroll
  }

  @State private var revision = 0
  @State private var loadID = UUID()
  @State private var updated: Date?
  @FocusState private var searching: Bool

  private var title: String? {
    switch selection {
    case .briefing: "Daily Briefing"
    case .tag(let name): "# " + name
    case .all: "All Feeds"
    case .unread: "Unread"
    case .saved: "Saved"
    case .search: "Search"
    case .folder: currentFolder?.name
    case .category(let id): overview?.categories.first { $0.id == id }?.name
    case .feed: selectedFeed?.feedName
    case nil: nil
    }
  }

  private var regular: Bool { widthClass == .regular }
  private var active: Selection? { selection == .search ? scope : selection }
  private var visible: [Article] {
    rows.filter { row in
      row.id == articleID || passed.contains(row.id)
        || (active?.includes(row) == true && (!filter.unreadOnly || row.status == "unread")
          && (folderStatus != "unread:true" || row.status == "unread")
          && (folderStatus != "read:true" || row.status == "read")
          && (folderStatus != "saved:true" || row.savedInd == 1))
    }
  }
  private var selectedFeed: Feed? {
    guard case .feed(let id, _) = selection else { return nil }
    return overview?.categories.lazy.flatMap(\.feeds).first { $0.id == id }
  }
  private var singleFeed: Bool { selectedFeed != nil }
  private var canFilterUnread: Bool {
    switch selection {
    case .category, .feed: true
    default: false
    }
  }
  private var defaultsKey: String { "library." + api.accountKey }
  private var focused: Bool { columns == .detailOnly }

  private var split: some View {
    NavigationSplitView(columnVisibility: $columns) {
      sidebar.navigationSplitViewColumnWidth(min: 220, ideal: 268, max: 320)
    } content: {
      if regular, let coverage, let event = coverage.event {
        CoverageSheet(api: api, origin: coverage, event: event, embedded: true,
          close: { self.coverage = nil }, open: { openRelated($0, after: coverage.id) })
      } else if let title {
        articleList.navigationTitle(singleFeed && scrolledFeedID != selectedFeed?.id ? "" : title).navigationBarTitleDisplayMode(
          usesLargeTitle ? .large : .inline
        )
        .toolbar {
          if regular && !singleFeed {
            ToolbarItem(placement: .principal) {
              Text(title).font(.title2.bold()).lineLimit(1).minimumScaleFactor(0.8)
                .frame(maxWidth: .infinity, alignment: .leading)
            }
          }
        }
        .navigationSplitViewColumnWidth(min: 280, ideal: 368, max: 450)
      } else {
        ContentUnavailableView {
          Label("Select a feed", systemImage: "newspaper")
        } actions: {
          Button("Show feeds") { columns = .all }
        }
      }
    } detail: {
      if let article = rows.first(where: { $0.id == articleID }) {
        detail(article)
      } else {
        ContentUnavailableView("Select an article", systemImage: "doc.plaintext")
      }
    }
    .navigationSplitViewStyle(.balanced)
    .modifier(ArticleLinks())
    .focusedSceneValue(\.libraryCommands, readerObscured || choosing || manager != nil || showingFilter ? nil : LibraryCommands(
      find: {
        if localSearch || selection == .search { searching = true }
        else { selection = .search }
        if focused { columns = .doubleColumn }
      },
      refresh: { Task { await refresh() } }
    ))
    .onGeometryChange(for: Bool.self) {
      $0.size.height > $0.size.width
    } action: {
      scrollStart = nil
      portrait = $0
    }
    .onChange(of: selection) {
      coverage = nil
      inspect = nil
      if selection != nil && portrait && regular { columns = .doubleColumn }
      localSearch = false
      let previousGrouping = filter.style.events
      if let currentFolder {
        priorStyle = priorStyle ?? filter.style
        let rules = FolderRules(currentFolder)
        folderStatus = rules.status
        filter = ArticleFilter(style: rules.style, quality: defaultQuality)
      } else {
        filter = ArticleFilter(style: priorStyle ?? filter.style, quality: defaultQuality)
        priorStyle = nil
        folderStatus = nil
      }
      if filter.style.events != previousGrouping { Task { await loadCounts() } }
      search = ""
      scope = .all
      if selection != .search {
        UserDefaults.standard.set(try? JSONEncoder().encode(selection), forKey: defaultsKey)
      }
    }
    .onChange(of: collapsed) {
      UserDefaults.standard.set(Array(collapsed), forKey: defaultsKey + ".collapsed")
    }
    .tint(.readerAction)
    .sheet(isPresented: $showingSettings) { settings }
    .sheet(isPresented: Binding(
      get: { onboardingImport != nil },
      set: { if !$0 { onboardingImport = nil } }
    ), onDismiss: { Task { await refresh() } }) {
      if let onboardingImport { TransferSheet(store: onboardingImport, action: .upload) }
    }
    .sheet(isPresented: $adding) {
      AddFeed(categories: overview?.categories ?? [], createCategory: createCategory) {
        address, category in
        try await api.subscribe(url: address, category: category)
        await refresh()
      }
    }
  }
  private func openRelated(_ picked: Article, after origin: Int) {
    if !rows.contains(where: { $0.id == picked.id }) {
      if let relatedID { rows.removeAll { $0.id == relatedID } }
      let index = rows.firstIndex { $0.id == origin } ?? -1
      rows.insert(picked, at: index + 1)
      relatedID = picked.id
    }
    articleID = picked.id
  }

  private func changedBriefing() {
    briefingVersion += 1
    revision += 1
    Task { await loadCounts() }
  }

  private func sendFeedback(_ row: Article, positive: Bool) {
    Task {
      do {
        try await api.feedback(row.id, positive: positive)
        feedbackNotice = positive ? "More like this · Feedback saved" : "Not interested · Feedback saved"
        UINotificationFeedbackGenerator().notificationOccurred(.success)
      } catch { report(error) }
    }
  }

  private func info(_ row: Article) -> some View {
    ArticleInspector(api: api, article: row, intelligent: intelligent,
      close: { inspect = nil }, timeline: { inspect = nil; coverage = row },
      changed: { if case .tag = selection { Task { await refresh() } } }).id(row.id)
  }

  // An inspector attached in compact width can leave an empty column when the
  // window expands. Install the column only in layouts that can present it.
  @ViewBuilder private var inspectedSplit: some View {
    // Keep the large split layout out of both branches of the conditional type.
    // Duplicating it exhausts the main thread stack on device during sign-in.
    let layout = AnyView(split)
    if regular {
      layout.inspector(isPresented: Binding(get: { inspect != nil }, set: { if !$0 { inspect = nil } })) {
        if let inspect { info(inspect).inspectorColumnWidth(min: 290, ideal: 320, max: 410) }
      }
    } else {
      layout
    }
  }

  private var discovery: some View {
    inspectedSplit
      .sheet(item: Binding(get: { regular ? nil : coverage }, set: { coverage = $0 })) { origin in
        if let event = origin.event {
          CoverageSheet(api: api, origin: origin, event: event) { openRelated($0, after: origin.id) }
        }
      }
      .sheet(isPresented: $tagSelection) {
        NavigationStack {
          Tags(api: api, bulk: checked.sorted(), saved: { endSelection(); Task { await refresh() } })
        }.tint(.readerAction)
      }
      .sheet(isPresented: $showTags) {
        NavigationStack { Tags(api: api, choose: { selection = .tag($0) }) }.tint(.readerAction)
      }
      .sheet(item: $editingTags) { row in
        NavigationStack { Tags(api: api, article: row, saved: { if case .tag = selection { revision += 1 } }) }.tint(.readerAction)
      }
      .sheet(isPresented: $showBriefing) {
        NavigationStack {
          BriefingSettings(api: api, saved: changedBriefing)
            .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Cancel") { showBriefing = false } } }
        }.tint(.readerAction)
      }
      .sheet(item: Binding(get: { regular ? nil : inspect }, set: { inspect = $0 })) { row in
        info(row).presentationDetents([.large])
      }
      .confirmationDialog("Mute " + (muteTarget?.feed?.feedName ?? "feed") + "?",
        isPresented: Binding(get: { muteTarget != nil }, set: { if !$0 { muteTarget = nil } }),
        titleVisibility: .visible, presenting: muteTarget) { row in
          Button("Mute for 7 days") {
            guard let id = row.feed?.id else { return }
            Task {
              do { try await api.mute(id, enabled: true); feedbackNotice = "Feed muted for 7 days" }
              catch { report(error) }
            }
          }
        } message: { _ in Text("Pause new articles for this feed. Existing articles stay in your library. Unmute in Settings.") }
      .overlay(alignment: .bottom) {
        if let feedbackNotice {
          Text(feedbackNotice).font(.subheadline.bold()).padding().background(.regularMaterial, in: Capsule())
            .padding(.bottom, 55).task(id: feedbackNotice) {
              do { try await Task.sleep(for: .seconds(2)); self.feedbackNotice = nil } catch {}
            }
        }
      }
  }

  private var library: some View {
    discovery
    .task {
      offline.connect(api)
      notifications.connect(api)
      if let saved = offline.snapshot {
        overview = offline.local ? offline.localOverview() : saved
      }
      var previous = UserDefaults.standard.data(forKey: defaultsKey).flatMap {
        try? JSONDecoder().decode(Selection.self, from: $0)
      }
      if offline.local && previous?.onlineOnly == true { previous = .all }
      let last = UserDefaults.standard.integer(forKey: defaultsKey + ".last")
      let cached = offline.local ? nil : previous.flatMap { api.cachedPage(for: $0) }
      if let cached {
        launchPreview = cached
        overview = cached.overview
        countsGrouped = cached.style.events
        intelligent = cached.quality != nil
        defaultQuality = cached.quality
        filter = ArticleFilter(style: cached.style, quality: cached.quality)
        resumeID = last > 0 ? last : nil
        selection = cached.selection
      }
      if offline.snapshot != nil && cached == nil && selection == nil {
        if case .folder = previous {
          if offline.local { selection = .all }
        } else {
          resumeID = last > 0 ? last : nil
          selection = previous ?? (regular ? .unread : nil)
        }
      }
      let settings = offline.local ? nil : try? await api.readingSettings()
      guard !Task.isCancelled else { return }
      if cached == nil || selection == previous {
        if settings?.aiEnabled == false && selection == .briefing { selection = .all; previous = .all }
        applyReadingSettings(settings)
      }
      await loadCounts()
      let stored = UserDefaults.standard.array(forKey: defaultsKey + ".collapsed") as? [Int]
      collapsed = Set(stored ?? overview?.categories.dropFirst().map(\.id) ?? [])
      if cached == nil, selection == nil, let previous {
        resumeID = last > 0 ? last : nil
        if case .folder(let id, _) = previous {
          await loadFolders()
          selection = folders.first { $0.id == id }.map { .folder(id, $0.query) }
        } else {
          selection = previous
        }
        if title == nil {
          selection = nil
          resumeID = nil
        }
      }
      if regular && selection == nil { selection = .unread }
      if currentFolder == nil && !offline.local { await loadFolders() }
      openNotification()
      await offline.sync(automatic: true)
    }
    .onChange(of: offline.local) {
      if offline.local {
        overview = offline.localOverview()
        countsGrouped = false
        inspect = nil
        coverage = nil
        if currentFolder != nil || selection?.onlineOnly == true { selection = .all }
      } else {
        overview = offline.snapshot
        Task {
          if !intelligent, let settings = try? await api.readingSettings(), !offline.local {
            applyReadingSettings(settings)
          }
          await loadCounts()
          await loadFolders()
        }
      }
    }
    .onChange(of: offline.revision) {
      if offline.local { overview = offline.localOverview(); revision += 1 }
    }
    .onChange(of: notifications.openUnread) { openNotification() }
    .task(id: search) {
      guard selection == .search || localSearch else { return }
      do { try await Task.sleep(for: .milliseconds(300)) } catch { return }
      filter.search = search.trimmingCharacters(in: .whitespacesAndNewlines)
    }
    .task(id: query) {
      endSelection()
      returnToRow = nil
      pendingRead = nil
      undo = nil
      scrollUndo = nil
      scrollStart = nil
      userScrolling = false
      pendingScroll = []
      passed = []
      boundary = nil
      arrivals = 0
      rows = []
      previewing = false
      // Startup already decoded the last selection to restore its filters and counts.
      let restored = launchPreview
      launchPreview = nil
      if !offline.local, let selection, filter.search.isEmpty, !filter.unreadOnly, filter.hours == 0,
        let cached = restored ?? api.cachedPage(for: selection), cached.selection == selection,
        cached.style == filter.style, cached.quality == filter.quality
      {
        rows = cached.articles
        previewing = true
      }
      if !offline.local, rows.isEmpty, let active, filter.search.isEmpty, offline.count > 0,
        currentFolder == nil, selection != .search {
        rows = offline.page(active, filter: filter, cursor: nil).articles
        previewing = !rows.isEmpty
      }
      relatedID = nil
      next = nil
      articleID = nil
      loading = false
      slowRanking = false
      guard selection != .search || !filter.search.isEmpty else { return }
      await load()
    }
    .task(id: phase) {
      while phase == .active && !Task.isCancelled {
        do { try await Task.sleep(for: .seconds(20)) } catch { return }
        await checkForChanges()
      }
    }
    .onChange(of: articleID) {
      if inspect != nil { inspect = rows.first { $0.id == articleID } }
      scrollStart = nil
      if let relatedID, relatedID != articleID {
        rows.removeAll { $0.id == relatedID }
        self.relatedID = nil
      }
      if selection != .search {
        UserDefaults.standard.set(articleID, forKey: defaultsKey + ".last")
      }
      if previewing, articleID != nil { resumeID = nil }
      if !previewing, autoRead, let articleID, !protectedUnread.contains(articleID),
        let row = rows.first(where: { $0.id == articleID }), row.status == "unread"
      {
        Task { await update(.read(true), row) }
      }
    }
    .onChange(of: phase) {
      if phase == .background { backgrounded = true; offline.schedule() }
      if phase == .active { notifications.refreshPermissions() }
      if phase == .active && backgrounded {
        backgrounded = false
        Task { await checkForChanges() }
      }
    }
  }
  var body: some View {
    library.alert(
      "Delete article?",
      isPresented: Binding(get: { deleting != nil }, set: { if !$0 { deleting = nil } }),
      presenting: deleting
    ) { article in
      Button("Delete article", role: .destructive) { Task { await remove(article) } }
      Button("Cancel", role: .cancel) {}
    } message: { article in
      Text("“\(article.headline)” will be permanently deleted from your account.")
    }
    .alert(
      "Mark articles as read?",
      isPresented: Binding(get: { pendingRead != nil }, set: { if !$0 { pendingRead = nil } }),
      presenting: pendingRead
    ) { request in
      if !request.ids.isEmpty {
        Button("Mark read") {
          Task { await apply(.read(true), ids: request.ids, confirmed: request) }
        }
      }
      Button("Cancel", role: .cancel) {}
    } message: { request in
      Text(request.message)
    }
    .alert(
      "RSSMonster", isPresented: Binding(get: { failure != nil }, set: { if !$0 { failure = nil } })
    ) {
      Button("Refresh") { Task { await refresh() } }
      Button("Cancel", role: .cancel) {}
    } message: {
      Text(failure ?? "")
    }
    .onChange(of: failure) {
      // A modal error blocks Undo. Give the reader the full interval after dismissal.
      if failure == nil, let change = undo {
        undo = ReadingUndo(automatic: change.automatic, action: change.action, ids: change.ids)
      }
    }
  }

  private func openNotification() {
    guard notifications.openUnread, overview != nil else { return }
    notifications.openUnread = false
    resumeID = nil
    showingSettings = false
    articleID = nil
    selection = .unread
    revision += 1
  }

  private func applyReadingSettings(_ settings: ReadingSettings?) {
    if let settings { intelligent = settings.aiEnabled }
    let key = defaultsKey + (intelligent ? ".style" : ".chronology")
    let saved = UserDefaults.standard.data(forKey: key).flatMap {
      try? JSONDecoder().decode(ReadingStyle.self, from: $0)
    }
    if let settings {
      filter.style = ReadingStyle(settings: settings, saved: saved)
      defaultQuality = intelligent ? QualityFilters(settings) : nil
      filter.quality = defaultQuality
    } else if saved?.order == .asc {
      filter.style.order = .asc
    }
  }

  private var query: Query {
    Query(selection: selection, scope: scope, filter: filter, revision: revision, local: offline.local)
  }

  private struct Query: Hashable {
    let selection: Selection?
    let scope: Selection
    let filter: ArticleFilter
    let revision: Int
    let local: Bool
  }

  private var libraryHeader: some View {
    HStack(spacing: 8) {
      if regular && !textSize.isAccessibilitySize { mascot }
      VStack(alignment: .leading, spacing: 3) {
        if !textSize.isAccessibilitySize {
          Text("RSSMonster").font(regular ? .title3.bold() : .headline)
        }
        if textSize.isAccessibilitySize {
          Text("Library").font(.title2.bold())
        } else if !regular {
          Text("Library").font(.largeTitle.bold())
        }
      }.accessibilityAddTraits(.isHeader)
      Spacer(minLength: 0)
      if !regular {
        if !textSize.isAccessibilitySize { mascot }
        Button("Settings", systemImage: "gearshape") { showingSettings = true }
          .labelStyle(.iconOnly).buttonStyle(.plain).font(.title2)
          .frame(width: 44, height: 44)
      }
    }
    .listRowInsets(EdgeInsets(top: 4, leading: 14, bottom: 4, trailing: 12))
    .listRowSeparator(.hidden).listRowBackground(Color.clear)
  }

  private var mascot: some View {
    Image("Mascot").resizable().scaledToFit().frame(width: regular ? 54 : 86)
      .accessibilityHidden(true)
  }

  private var emptyLibrary: Bool {
    overview?.categories.allSatisfy { $0.feeds.isEmpty } == true && !previewing
  }

  private var firstSubscription: some View {
    VStack(alignment: .leading, spacing: 12) {
      Text("Start your library").font(.title2.bold())
      Text("Add a feed by URL or bring your subscriptions from another reader.")
        .font(.subheadline).foregroundStyle(.secondary)
      Button { adding = true } label: {
        Label("Add Feed", systemImage: "plus").frame(maxWidth: .infinity)
      }.buttonStyle(.borderedProminent).controlSize(.large)
      Button {
        onboardingImport = ManagementStore(
          api: api, tab: .transfer, categories: overview?.categories ?? [], intelligent: intelligent)
      } label: {
        Label("Import OPML", systemImage: "square.and.arrow.down").frame(maxWidth: .infinity)
      }.buttonStyle(.bordered).controlSize(.large)
    }.padding(.vertical, 12).listRowSeparator(.hidden)
  }

  private var downloadStatus: String {
    let size = ByteCountFormatter.string(fromByteCount: Int64(offline.articleBytes + offline.imageBytes), countStyle: .file)
    let sync = offline.lastSync.map {
      $0.formatted(date: Calendar.current.isDateInToday($0) ? .omitted : .abbreviated, time: .shortened)
    } ?? "Never"
    return "Editable · \(size) · Last sync: \(sync)"
  }

  @ViewBuilder private func libraryDestinations(_ overview: Overview) -> some View {
    // Smart Folders have their own rules. Downloads always use newest-first order.
    let style = offline.local ? ReadingStyle() : (priorStyle ?? filter.style)
    if intelligent && !offline.local {
      libraryLink(.briefing) {
        libraryLabel("Daily Briefing", symbol: "sunrise", count: overview.briefingCount ?? 0)
      }
    }
    libraryLink(.all) {
      libraryLabel("All Feeds", symbol: "square.3.layers.3d",
        unit: "\(style.order.label) · \(style.events ? "Grouped by event" : "Individual articles")")
    }
    libraryLink(.unread) {
      libraryLabel(
        "Unread", symbol: regular ? "circle.fill" : "circle", count: overview.unreadCount,
        unit: countsGrouped ? "Grouped by event" : "Individual articles")
    }
    libraryLink(.saved) {
      libraryLabel("Saved", symbol: "bookmark", count: overview.savedCount)
    }
    Button {
      let entering = !offline.local
      offline.setManual(entering)
      if entering { selection = .all }
    } label: {
      libraryLabel(offline.local ? "Reconnect" : "Downloads",
        symbol: offline.local ? "arrow.triangle.2.circlepath" : "arrow.down.circle",
        count: offline.count, unit: downloadStatus)
        .foregroundStyle(.primary)
    }
    if !offline.local {
      Button { showTags = true } label: { Label("Tags", systemImage: "tag") }.tint(.primary)
    }
  }

  private func libraryHeading(_ title: LocalizedStringKey) -> some View {
    Text(title).textCase(.uppercase).tracking(1).font(.footnote.bold())
      .foregroundStyle(.secondary).accessibilityAddTraits(.isHeader)
      .listRowSeparator(.hidden).listRowBackground(Color.clear)
      .listRowInsets(EdgeInsets(top: 16, leading: 18, bottom: 2, trailing: 12))
  }

  private var sidebar: some View {
    List(selection: regular ? nil : $selection) {
      libraryHeader
      if let overview {
        if emptyLibrary && !regular { firstSubscription }
        libraryLink(.search) {
          ViewThatFits(in: .horizontal) {
            HStack(spacing: 8) {
              Image(systemName: "magnifyingglass")
              Text("Search articles")
            }
            Text("Search").lineLimit(1).minimumScaleFactor(0.8)
          }
          .foregroundStyle(.secondary).padding(.horizontal, 12)
          .frame(maxWidth: .infinity, minHeight: 40, alignment: .leading)
          .background(.secondary.opacity(0.13), in: RoundedRectangle(cornerRadius: 12))
        }
        .accessibilityLabel("Search articles")
        .navigationLinkIndicatorVisibility(.hidden)
        .listRowSeparator(.hidden)
        .listRowInsets(EdgeInsets(top: 4, leading: 12, bottom: 10, trailing: 12))

        libraryDestinations(overview)
          .frame(minHeight: 38)
          .listRowInsets(EdgeInsets(top: 5, leading: 18, bottom: 5, trailing: 18))
        if !offline.local && !folders.isEmpty {
          libraryHeading("Smart Folders").offset(y: 5)
          ForEach(folders) { folder in
            if let id = folder.id {
              libraryLink(.folder(id, folder.query)) {
                libraryLabel(
                  folder.name, symbol: "folder.badge.gearshape", count: folder.articleCount ?? 0)
              }.listRowInsets(EdgeInsets(top: 3, leading: 18, bottom: 3, trailing: 18))
            }
          }
        }
        libraryHeading("Categories")
        ForEach(overview.categories) { category in categoryRows(category) }
      }
    }
    .overlay { if overview == nil { ProgressView("Loading feeds…") } }
    .listStyle(.plain)
    .environment(\.defaultMinListRowHeight, 44)
    .navigationTitle(regular ? "" : "Library").navigationBarTitleDisplayMode(.inline)
    .toolbar(regular ? .automatic : .hidden, for: .navigationBar)
    .toolbar {
      if regular {
        ToolbarItem(placement: .topBarTrailing) {
          Button("Settings", systemImage: "gearshape") { showingSettings = true }.tint(.primary)
        }
      }
    }
    .safeAreaInset(edge: .bottom, spacing: 0) {
      let stacked = regular && textSize.isAccessibilitySize
      VStack(spacing: 0) {
        if stacked, let updated {
          ViewThatFits(in: .horizontal) {
            Text("Updated \(updated, style: .time)")
            Text(updated, style: .time).accessibilityLabel("Updated \(updated, style: .time)")
          }
          .font(.caption).foregroundStyle(.secondary).padding(.top, 6)
          .accessibilityIdentifier("sidebar.updated")
        }
        HStack {
          Button("Refresh", systemImage: "arrow.clockwise") { Task { await refresh() } }
          Spacer()
          if !stacked, let updated {
            Text("Updated \(updated, style: .time)").font(.caption).foregroundStyle(.secondary)
          }
          Spacer()
          if !emptyLibrary || regular {
            Button("Add Feed", systemImage: "plus") { adding = true }
          }
        }.labelStyle(.iconOnly).buttonStyle(.borderless).padding(.horizontal, 22)
          .frame(minHeight: 50)
      }.background(.bar)
    }
    .refreshable { await refresh() }
  }

  private func libraryLabel(_ name: String, symbol: String, count: Int? = nil, unit: String? = nil) -> some View {
    let stacked = textSize.isAccessibilitySize
    let spokenCount = count.flatMap { $0 > 0 || unit != nil ? $0.formatted() : nil }
    let layout = stacked ? AnyLayout(VStackLayout(alignment: .leading, spacing: 6))
      : AnyLayout(HStackLayout(spacing: 12))
    return layout {
      if !stacked {
        Image(systemName: symbol).frame(width: 24)
          .foregroundStyle((symbol.hasPrefix("circle") || symbol == "sunrise") ? Color.readerAction : Color.secondary)
      }
      VStack(alignment: .leading, spacing: 2) {
        Text(name).font(.body.weight(.semibold))
        if let unit, !stacked { Text(unit).font(.caption).foregroundStyle(.secondary) }
      }
      if !stacked { Spacer(minLength: 2) }
      if let count, count > 0 || (stacked && unit != nil) {
        Text(count.formatted()).font(.subheadline.bold()).monospacedDigit()
          .lineLimit(1).minimumScaleFactor(0.7)
          .padding(.horizontal, 9).padding(.vertical, 3)
          .foregroundStyle(
            colorScheme == .dark ? Color.readerAction : Color(red: 0.72, green: 0.27, blue: 0)
          )
          .background(.orange.opacity(0.14), in: Capsule())
      }
      if stacked, let unit { Text(unit).font(.caption).foregroundStyle(.secondary) }
    }.padding(.vertical, stacked ? 4 : 0)
      .accessibilityElement(children: .ignore)
      .accessibilityLabel(name)
      .accessibilityValue([spokenCount, unit].compactMap { $0 }.joined(separator: ", "))
  }

  @ViewBuilder private func libraryLink<Content: View>(
    _ item: Selection, @ViewBuilder content: () -> Content
  ) -> some View {
    if regular {
      Button {
        selection = item
      } label: {
        content().frame(maxWidth: .infinity, alignment: .leading).contentShape(Rectangle())
      }
      .buttonStyle(.plain)
      .listRowBackground(
        RoundedRectangle(cornerRadius: 10).fill(
          selection == item ? Color.blue.opacity(0.13) : Color.clear
        ).padding(2))
    } else {
      NavigationLink(value: item, label: content)
    }
  }

  @ViewBuilder private func categoryRows(_ category: Category) -> some View {
    let closed = collapsed.contains(category.id)
    HStack(spacing: 4) {
      Button {
        withAnimation {
          if closed { collapsed.remove(category.id) } else { collapsed.insert(category.id) }
        }
      } label: {
        Image(systemName: closed ? "chevron.right" : "chevron.down")
          .font(.footnote.bold()).frame(width: 25, height: 44).contentShape(Rectangle())
      }.buttonStyle(.borderless).tint(.secondary).accessibilityLabel(
        closed ? "Expand \(category.name)" : "Collapse \(category.name)")
      libraryLink(Selection.category(category.id)) {
        Label(category.name, systemImage: closed ? "folder" : "folder.fill").fontWeight(.semibold)
          .tint(.secondary)
          .badge(category.unreadCount)
      }
    }
    .listRowInsets(EdgeInsets(top: 0, leading: 10, bottom: 0, trailing: 16))
    .listRowBackground(
      RoundedRectangle(cornerRadius: 10)
        .fill(
          selection == .category(category.id)
            ? Color.blue.opacity(0.14)
            : !closed && !regular ? Color.blue.opacity(0.08) : Color.clear
        ).padding(2))
    if !closed {
      ForEach(category.feeds) { item in
        libraryLink(Selection.feed(id: item.id, categoryID: item.categoryId)) {
          Label {
            Text(item.feedName)
          } icon: {
            FeedIcon(address: item.favicon, size: 25)
          }
          .padding(.leading, regular ? 12 : 24).badge(item.unreadCount)
        }.listRowInsets(EdgeInsets(top: 3, leading: 16, bottom: 3, trailing: 16))
      }
    }
  }

  private func createCategory(_ name: String) async throws -> Int {
    let id = try await api.createCategory(name)
    await loadCounts()
    collapsed.remove(id)
    return id
  }

  private var settings: some View {
    NavigationStack {
      Form {
        HStack {
          Image("Mascot").resizable().scaledToFit().frame(width: 74, height: 74)
          VStack(alignment: .leading) {
            Text("RSSMonster").font(.title2.bold())
            Label("Connected", systemImage: "circle.fill").font(.footnote).foregroundStyle(.green)
            Text(api.serverAddress).font(.caption).foregroundStyle(.secondary)
          }
        }
        Section("Reading") {
          NavigationLink {
            ListOptions(sample: rows.first, api: api)
          } label: {
            Label("Article List", systemImage: "list.bullet")
          }
          NavigationLink {
            Appearance(showWidth: regular)
          } label: {
            Label("Reader appearance", systemImage: "textformat")
          }
          Toggle("Mark as read while scrolling", systemImage: "scroll", isOn: $readOnScroll)
          if readOnScroll {
            Text("Swiping past articles marks them read, even during fast scrolling. Undo reverses consecutive passes in this list.")
              .font(.footnote).foregroundStyle(.secondary)
          }
          Toggle("Mark as read on open", systemImage: "checkmark.circle", isOn: $autoRead)
          Picker(selection: $inAppLinks) {
            Text("Browser").tag(false)
            Text("In-app").tag(true)
          } label: {
            Label("Open links", systemImage: "arrow.up.right.square")
          }
        }
        Section {
          NavigationLink { SyncPreferences(api: api) } label: {
            Label("Sync & Offline", systemImage: "arrow.triangle.2.circlepath.icloud")
          }
          NavigationLink {
            NotificationPreferences()
          } label: {
            Label("Notifications & Badges", systemImage: "bell.badge")
          }
        }
        if intelligent && !offline.local {
          Section("Discovery") {
            NavigationLink { BriefingSettings(api: api, saved: changedBriefing) } label: {
              Label("Daily Briefing", systemImage: "sunrise")
            }
            if regular {
              Button("Your Interests", systemImage: "scope") { showInterests = true }.tint(.primary)
            } else {
              NavigationLink { InterestList(api: api) } label: { Label("Your Interests", systemImage: "scope") }
            }
            NavigationLink { MutedFeeds(api: api) } label: { Label("Muted feeds", systemImage: "speaker.slash") }
          }
        }
        Section("Library") {
          ForEach(ManagementTab.allCases) { tab in
            Button {
              manager = tab
            } label: {
              HStack {
                Label(
                  tab == .feeds
                    ? "Manage feeds" : tab == .transfer ? "Import & Export OPML" : tab.rawValue,
                  systemImage: tab.icon)
                Spacer()
                Image(systemName: "chevron.right").font(.caption.bold()).foregroundStyle(.tertiary)
              }.foregroundStyle(Color.primary)
            }
          }
        }
        Button("Sign out", systemImage: "rectangle.portrait.and.arrow.right", role: .destructive) {
          if offline.pending > 0 { confirmSignOut = true } else { signOut(false) }
        }.disabled(writing)
          .confirmationDialog("Discard unsynced changes and downloads?", isPresented: $confirmSignOut) {
            Button("Discard and sign out", role: .destructive) { signOut(false) }
          }
      }.navigationTitle("Settings")
        .toolbar { Button("Done") { showingSettings = false } }
        .fullScreenCover(isPresented: $showInterests) { InterestList(api: api, wide: true).tint(.readerAction) }
        .fullScreenCover(item: $manager) { tab in
          Management(
            store: ManagementStore(
              api: api, tab: tab, categories: overview?.categories ?? [], intelligent: intelligent)
          ) { changed, open in
            manager = nil
            Task {
              if changed {
                await loadFolders()
                await loadCounts()
                if case .feed(let id, _) = selection,
                  let feed = overview?.categories.flatMap(\.feeds).first(where: { $0.id == id })
                {
                  selection = .feed(id: id, categoryID: feed.categoryId)
                }
                revision += 1
              }
              if let open {
                showingSettings = false
                selection = open
              }
            }
          }
        }
    }.tint(.readerAction)
  }
  private var compactSearch: Bool {
    heightClass == .compact || textSize.isAccessibilitySize
  }

  private var searchScope: some View {
    Picker("Scope", selection: $scope) {
      Text("All").tag(Selection.all)
      Text("Unread").tag(Selection.unread)
      Text("Saved").tag(Selection.saved)
    }
  }

  private var searchMiss: some View {
    let collection = localSearch ? (title ?? "this list")
      : scope == .saved ? "Saved" : scope == .unread ? "Unread" : "All Feeds"
    let source = offline.local ? "Downloads · " + collection : collection
    return ContentUnavailableView {
      Label("No results", systemImage: "magnifyingglass")
    } description: {
      Text("No matches for “\(filter.search)” in \(source) · \(filter.field.rawValue).")
    } actions: {
      Button("Clear Search") {
        search = ""
        filter.search = ""
        searching = true
      }
      if !localSearch && scope != .all {
        Button("Search All Feeds") { scope = .all }
      }
    }
  }

  private var searchControls: some View {
    VStack(spacing: 8) {
      HStack(spacing: 4) {
        Menu {
          Picker("Search field", selection: $filter.field) {
            ForEach(SearchField.allCases, id: \.self) { Text($0.rawValue).tag($0) }
          }
        } label: {
          Image(systemName: filter.field.icon).font(.system(size: 22)).frame(width: 44, height: 44)
        }.accessibilityLabel("Search field").accessibilityValue(filter.field.rawValue)
          .foregroundStyle(filter.field == .any ? Color.secondary : Color.readerAction)
        TextField("Search articles", text: $search)
          .focused($searching).onAppear { if search.isEmpty { searching = true } }
          .submitLabel(.search).onSubmit { searching = false }
          .autocorrectionDisabled().textInputAutocapitalization(.never)
          .padding(.vertical, 6)
        if !search.isEmpty {
          Button {
            search = ""
            searching = true
          } label: {
            Image(systemName: "xmark.circle.fill").font(.system(size: 22)).frame(width: 44, height: 44)
          }.accessibilityLabel("Clear").tint(.secondary)
        }
        if compactSearch && !localSearch {
          Menu { searchScope } label: {
            Image(systemName: "line.3.horizontal.decrease.circle" + (scope == .all ? "" : ".fill"))
              .font(.system(size: 22)).frame(width: 44, height: 44)
          }.accessibilityLabel("Scope").accessibilityValue(scope == .all ? "All" : scope == .saved ? "Saved" : "Unread")
        }
      }
      .background(.secondary.opacity(0.13), in: RoundedRectangle(cornerRadius: 12))
      if localSearch {
        Button("Close search") {
          localSearch = false
          search = ""
          filter.search = ""
          filter.field = .any
        }
      } else if !compactSearch {
        searchScope.pickerStyle(.segmented)
      }
    }.padding(.horizontal).padding(.bottom, 6)
  }

  private var usesLargeTitle: Bool { !regular && selection != .search && !singleFeed }

  private var readingOrder: some View {
    Button {
      showingFilter = true
    } label: {
      HStack(spacing: 6) {
        Image(systemName: filter.style.order.symbol).foregroundStyle(Color.readerAction)
        Text(filter.style.order.label).fontWeight(.semibold)
        Text("·")
        Text(filter.style.events ? "Events" : "All articles")
        Image(systemName: "chevron.down").font(.caption2.bold())
        Spacer()
      }.font(.subheadline).foregroundStyle(.secondary).padding(.horizontal).frame(minHeight: 40)
        .contentShape(Rectangle())
    }.buttonStyle(.plain).accessibilityLabel("Reading order").accessibilityValue(
      "\(filter.style.order.label), \(filter.style.events ? "Events" : "All articles")")
  }

  private var articleList: some View {
    let isSearch = selection == .search || localSearch
    let showReadingOrder = !offline.local && intelligent && !choosing && currentFolder == nil
      && !(isSearch && compactSearch) && !textSize.isAccessibilitySize
    return VStack(spacing: 0) {
      if isSearch { searchControls }
      if showReadingOrder && !usesLargeTitle { readingOrder }
      if offline.local {
        HStack {
          Label("Offline · \(offline.count) downloaded", systemImage: "icloud.slash")
          Spacer()
          Text("\(offline.pending) pending")
        }.font(.footnote.weight(.medium)).foregroundStyle(.secondary)
          .padding(.horizontal).padding(.vertical, 8).background(.orange.opacity(0.09))
      } else if previewing {
        if loading {
          ProgressView("Refreshing articles…").controlSize(.small).font(.footnote)
        } else {
          Button("Retry refresh") { Task { await load() } }
        }
      }
      if arrivals > 0 && !choosing {
        Button {
          Task { await refresh(showNew: true) }
        } label: {
          Label(
            arrivals == 1 ? "1 new article" : "\(arrivals) new articles", systemImage: "arrow.up"
          )
          .font(.subheadline.bold()).frame(maxWidth: .infinity, minHeight: 44)
          .background(.orange.opacity(0.1))
        }.disabled(writing || loading)
      }
      if preparing { ProgressView("Counting unread articles…").font(.footnote).padding(8) }
      ScrollViewReader { proxy in
        let articles = visible
        List(selection: regular ? nil : $articleID) {
          // Pull-to-refresh moves the large title, so its caption must travel with the list.
          if showReadingOrder && usesLargeTitle {
            readingOrder.listRowInsets(EdgeInsets()).listRowSeparator(.hidden)
          }
          if selection == .briefing && !offline.local && filter.search.isEmpty && !choosing {
            MorningSummary(api: api, open: { openRelated($0, after: $0.id) }).id(briefingVersion)
          }
          if !filter.search.isEmpty && !articles.isEmpty {
            let count = next == nil && articles.count == 1
              ? "1 result" : "\(articles.count)\(next == nil ? "" : "+") results"
            // Keep the full query in the scrolling content so it can't crowd out results.
            if textSize.isAccessibilitySize && !searching {
              Text("\(count) for “\(filter.search)”")
                .font(.subheadline.weight(.semibold)).foregroundStyle(.secondary)
                .fixedSize(horizontal: false, vertical: true)
                .accessibilityIdentifier("Search result summary")
            } else {
              Text(count).font(.subheadline.weight(.semibold)).foregroundStyle(.secondary)
            }
          }
          if let feed = selectedFeed {
            HStack(spacing: 10) {
              FeedIcon(address: feed.favicon, size: 36)
              Text(feed.feedName).font(.title2.bold()).accessibilityAddTraits(.isHeader)
            }.listRowSeparator(.hidden)
              .onScrollVisibilityChange(threshold: 0.01) { visible in
                if selectedFeed?.id == feed.id { scrolledFeedID = visible ? nil : feed.id }
              }
          }
          ForEach(Array(articles.enumerated()), id: \.element.id) { index, row in
            if byDate && !filter.style.order.ranked && filter.search.isEmpty,
              let date = row.publicationDate,
              index == 0
                || !Calendar.current.isDate(
                  date, inSameDayAs: articles[index - 1].publicationDate ?? .distantPast)
            {
              Text(dayLabel(date))
                .font(.footnote.bold()).tracking(0.7).foregroundStyle(.secondary).textCase(
                  .uppercase
                )
                .listRowInsets(EdgeInsets(top: 12, leading: 16, bottom: 2, trailing: 12))
                .listRowSeparator(.hidden)
            }
            rowLink(row).id(row.id)
              .onAppear {
                onScreen.insert(row.id)
                if articles.count - index <= 6 { prefetch() }
              }
              .onDisappear { onScreen.remove(row.id) }
          }
          if let next {
            Button("Load more") { Task { await load(cursor: next) } }
              .disabled(writing || loading).onAppear { prefetch() }
            if loading { ProgressView("Loading more…") }
          } else if loading && !previewing {
            ProgressView("Loading articles…")
              .task(id: loadID) {
                guard rows.isEmpty, filter.style.order.ranked else { return }
                do { try await Task.sleep(for: .seconds(4)) } catch { return }
                slowRanking = true
              }
            if slowRanking && rows.isEmpty && filter.style.order.ranked && currentFolder == nil {
              Button("Show newest first") { filter.style.order = .desc }
            }

          } else if articles.isEmpty && (selection != .search || !search.isEmpty) {
            if emptyLibrary && (selection == .all || selection == .unread) && !localSearch {
              firstSubscription
            } else {
              if !filter.search.isEmpty {
                searchMiss
              } else {
                ContentUnavailableView("No articles", systemImage: "tray")
              }
            }
          }
        }.listStyle(.plain)
          .id(query)
          .onScrollPhaseChange { _, phase in
            if phase == .interacting || phase == .decelerating {
              if !userScrolling {
                // Preserve an active Undo across a long drag and its network write.
                scrollUndo = undo.flatMap { $0.automatic && $0.expires > Date() ? $0 : nil }
                if scrollStart == nil {
                  scrollStart = visible.first { onScreen.contains($0.id) }?.id
                }
              }
              userScrolling = true
            } else if phase == .animating {
              scrollStart = nil
              userScrolling = false
            } else if phase == .idle {
              if userScrolling { finishScroll() }
              userScrolling = false
              flushScroll()
            }
          }
          .onChange(of: writing) {
            if !writing
              && (articles.isEmpty || articles.suffix(6).contains { onScreen.contains($0.id) })
            {
              prefetch()
            }
          }
          .onChange(of: readOnScroll) { scrollStart = nil }
          .onChange(of: choosing) { scrollStart = nil }
          .onChange(of: showLatest) {
            scrollStart = nil
            if let first = visible.first { proxy.scrollTo(first.id, anchor: .top) }
          }
          .onChange(of: articleID) { previous, current in
            // A new list already starts at the top. Only follow Reader navigation.
            if regular, previous != nil, let current { proxy.scrollTo(current) }
            if current == nil { restorePosition(proxy) }
          }
          .onAppear { restorePosition(proxy) }
          .refreshable { await refresh() }
      }
    }
    .safeAreaInset(edge: .bottom, spacing: 0) {
      if choosing {
        SelectionBar(count: checked.count) { action in
          let ids = visible.filter { checked.contains($0.id) && action.changes($0) }.map(\.id)
          if action == .read(true) {
            prepare(nil, selected: ids)
          } else {
            endSelection()
            Task { await apply(action, ids: ids) }
          }
        }.disabled(writing || loading)
      } else if (regular && !focused) || articleID == nil {
        undoNotice
      }
    }
    .toolbar {
      if choosing {
        if !offline.local {
          Button("Add tags", systemImage: "tag") { tagSelection = true }.disabled(checked.isEmpty)
        }
        Button("Done") { endSelection() }
      } else {
        if selection == .briefing {
          Button("Briefing preferences", systemImage: "slider.horizontal.3") { showBriefing = true }
        } else if !offline.local && currentFolder == nil {
          Button(
            "Filter & Sort",
            systemImage: filter.unreadOnly
              ? "line.3.horizontal.decrease.circle.fill" : "slider.horizontal.3"
          ) { showingFilter = true }
          .popover(isPresented: $showingFilter) {
            FilterSheet(
              draft: filter, intelligent: intelligent, canFilterUnread: canFilterUnread,
              unread: active == .unread, api: api
            ) { new in
              filter = new
              let key = defaultsKey + (intelligent ? ".style" : ".chronology")
              UserDefaults.standard.set(try? JSONEncoder().encode(new.style), forKey: key)
              revision += 1
              Task { await loadCounts() }
            }.frame(width: regular ? 414 : nil, height: regular ? 742 : nil)
              .presentationCompactAdaptation(.sheet)
          }
        }
        Menu {
          Button("Select articles", systemImage: "checkmark.circle") { choosing = true }.disabled(
            visible.isEmpty)
          if selection != .search && currentFolder == nil {
            Button("Search here", systemImage: "magnifyingglass") {
              localSearch = true
              searching = true
            }
          }
          Button(ReadRange.all.rawValue, systemImage: "checkmark.circle.fill") { prepare(.all) }
            .disabled(visible.isEmpty || writing || loading)
          Divider()
          Toggle("Compact", isOn: $compact)
          Toggle("Group by date", isOn: $byDate).disabled(filter.style.order.ranked)
        } label: {
          Label("List options", systemImage: "ellipsis")
        }
      }
    }
  }

  private func dayLabel(_ date: Date) -> String {
    if Calendar.current.isDateInToday(date) { return "Today" }
    if Calendar.current.isDateInYesterday(date) { return "Yesterday" }
    return date.formatted(date: .abbreviated, time: .omitted)
  }

  private func rowLink(_ row: Article) -> some View {
    let label = ArticleRow(
      article: row, singleFeed: singleFeed, search: filter.search,
      showDate: filter.style.order.ranked, showQuality: filter.style.order == .quality,
      showDeveloping: intelligent)
    return VStack(alignment: .leading, spacing: 0) {
      Group {
        if choosing {
          Button {
            if !checked.insert(row.id).inserted { checked.remove(row.id) }
          } label: {
            HStack {
              Image(systemName: checked.contains(row.id) ? "checkmark.circle.fill" : "circle")
                .foregroundStyle(checked.contains(row.id) ? Color.readerAction : Color.secondary)
              label
            }.contentShape(Rectangle())
          }.buttonStyle(.plain).accessibilityAddTraits(checked.contains(row.id) ? .isSelected : [])
        } else if regular {
          Button {
            articleID = row.id
          } label: {
            label.contentShape(Rectangle())
          }.buttonStyle(.plain)
        } else {
          NavigationLink(value: row.id) { label }.navigationLinkIndicatorVisibility(.hidden)
        }
      }.accessibilityValue("\(row.status)\(row.savedInd == 1 ? ", saved" : "")")
      if !offline.local, intelligent, !choosing, let event = row.event, event.articleCount > 1 {
        CoverageButton(event: event) { coverage = row }.padding(.leading, 12)
      }
    }
    .listRowInsets(
      EdgeInsets(top: regular ? 6 : 8, leading: 12, bottom: regular ? 6 : 8, trailing: 14)
    )
    .background {
      if regular && articleID == row.id {
        RoundedRectangle(cornerRadius: 12).fill(Color.blue.opacity(0.12)).padding(.horizontal, -9)
          .padding(.vertical, -4)
      }
    }
    .contextMenu { if !choosing && !previewing { articleMenu(row) } }
    .swipeActions(edge: .leading) { if !choosing { readButton(row).tint(.blue) } }
    .swipeActions(edge: .trailing) { if !choosing { saveButton(row).tint(.readerAction) } }
  }

  private var readerObscured: Bool {
    showingSettings || showingAppearance || showBriefing || showTags || tagSelection || editingTags != nil
      || adding || showingFilter || (!regular && (inspect != nil || coverage != nil))
  }

  private func detail(_ article: Article) -> some View {
    OnlineReader(api: api, article: article, positionKey: defaultsKey + ".position.\(article.id)",
      passage: passage, intelligent: intelligent, obscured: readerObscured,
      timeline: { coverage = article; if regular { columns = .doubleColumn } },
      open: { openRelated($0, after: article.id) })
      .id(article.id)
      .simultaneousGesture(
        DragGesture(minimumDistance: 35).onEnded { value in
          let delta = value.translation
          guard value.startLocation.x > 32, abs(delta.width) > 85,
            abs(delta.width) > 2 * abs(delta.height)
          else { return }
          Task {
            guard await passage.canNavigate(from: value.startLocation), articleID == article.id else { return }
            move(delta.width < 0 ? 1 : -1)
          }
        }
      )
      .background(paper.background.ignoresSafeArea())
      .preferredColorScheme(paper == .system ? nil : paper == .dark ? .dark : .light)
      .navigationBarTitleDisplayMode(.inline)
      .tint(.primary)
      .toolbar {
        if regular {
          ToolbarItem(placement: .topBarLeading) {
            Button(
              focused ? "Show list" : "Focus",
              systemImage: focused
                ? "arrow.down.right.and.arrow.up.left" : "arrow.up.left.and.arrow.down.right"
            ) {
              columns = focused ? .doubleColumn : .detailOnly
            }
          }
        }
        ToolbarItemGroup(placement: .topBarTrailing) {
          if !offline.local {
            Button("Article info", systemImage: "info.circle") {
              if regular && columns == .all { columns = .doubleColumn }
              inspect = inspect == nil ? article : nil
            }
          }
          Button("Appearance", systemImage: "textformat") { showingAppearance = true }
            .popover(isPresented: $showingAppearance) {
              Appearance(showWidth: regular).frame(
                width: regular ? 350 : nil, height: regular ? 470 : nil)
            }
          if let url = article.original {
            originalButton(article, url)
          }
        }
        if regular {
          ToolbarItemGroup(placement: .primaryAction) { readingActions(article) }
        }
      }
      .safeAreaInset(edge: .bottom, spacing: 0) {
        if regular && focused { undoNotice }
        if !regular {
          undoNotice
          HStack(spacing: 0) { readingActions(article) }
            .labelStyle(.iconOnly).buttonStyle(ReaderButtonStyle()).font(.title3)
            .padding(.horizontal, 16).frame(minHeight: 50)
            .background(.regularMaterial, in: RoundedRectangle(cornerRadius: 18))
            .padding(.horizontal, 12).padding(.bottom, 5)
        }
      }
  }

  private struct ReaderButtonStyle: ButtonStyle {
    @Environment(\.isEnabled) private var enabled
    func makeBody(configuration: Configuration) -> some View {
      configuration.label.frame(minWidth: 44, minHeight: 44)
        .contentShape(Rectangle())
        .opacity(enabled ? (configuration.isPressed ? 0.5 : 1) : 0.3)
    }
  }

  @ViewBuilder private func readingActions(_ article: Article) -> some View {
    readButton(article).keyboardShortcut(searching ? nil : KeyboardShortcut("m", modifiers: []))
    if !regular { Spacer() }
    saveButton(article).foregroundStyle(article.savedInd == 1 ? Color.readerAction : Color.primary)
      .keyboardShortcut(searching ? nil : KeyboardShortcut("s", modifiers: []))
    if !regular { Spacer() }
    moveButton(-1)
    if !regular { Spacer() }
    moveButton(1)
    if let url = article.original {
      if !regular { Spacer() }
      ShareLink(item: url)
    }
  }

  private func moveButton(_ step: Int) -> some View {
    let articles = visible
    let index = (articles.firstIndex { $0.id == articleID } ?? -1) + step
    let dest = articles.indices.contains(index) ? articles[index].id : nil
    let canLoad = index == articles.count && next != nil
    return Button(
      step < 0 ? "Previous article" : "Next article",
      systemImage: regular
        ? (step < 0 ? "chevron.backward" : "chevron.forward")
        : (step < 0 ? "arrow.up" : "arrow.down")
    ) {
      move(step)
    }.disabled((dest == nil && !canLoad) || writing || loading).keyboardShortcut(
      searching ? nil : KeyboardShortcut(step < 0 ? "k" : "j", modifiers: []))
  }
  private func restorePosition(_ proxy: ScrollViewProxy) {
    guard !regular, articleID == nil, let target = returnToRow else { return }
    returnToRow = nil
    scrollStart = nil
    // An Unread or Saved list can drop the current article as the Reader closes.
    let remaining = Set(visible.map(\.id))
    guard let index = rows.firstIndex(where: { $0.id == target }) else { return }
    let destination = rows[index...].first { remaining.contains($0.id) }
      ?? rows[..<index].last { remaining.contains($0.id) }
    if let destination { proxy.scrollTo(destination.id, anchor: .center) }
  }

  private func move(_ step: Int) {
    guard !writing, !loading, let current = visible.firstIndex(where: { $0.id == articleID }) else {
      return
    }
    let index = current + step
    if visible.indices.contains(index) {
      articleID = visible[index].id
      if !regular { returnToRow = articleID }
    } else if step > 0, let next {
      let id = articleID
      Task {
        await load(cursor: next)
        if articleID == id, visible.indices.contains(index) {
          articleID = visible[index].id
          if !regular { returnToRow = articleID }
        }
      }
    }
  }

  private func readButton(_ article: Article) -> some View {
    let unread = article.status == "unread"
    return Button(
      unread
        ? (!offline.local && filter.style.events && (article.event?.articleCount ?? 0) > 1
          ? "Mark event read" : "Mark read") : "Mark unread",
      systemImage: unread ? "checkmark.circle" : "circle"
    ) {
      Task { await update(.read(unread), article) }
    }.disabled(previewing || writing || loading)
  }

  private func saveButton(_ article: Article) -> some View {
    let saved = article.savedInd == 1
    return Button(saved ? "Unsave" : "Save", systemImage: saved ? "bookmark.fill" : "bookmark") {
      Task { await update(.save(!saved), article) }
    }.disabled(previewing || writing || loading)
  }

  @ViewBuilder private func articleMenu(_ row: Article) -> some View {
    readButton(row)
    saveButton(row)
    if !offline.local {
      if intelligent {
        Menu("Recommendations", systemImage: "sparkles") {
          Button("Why this article?", systemImage: "info.circle") { inspect = row }
          Button("More like this", systemImage: "hand.thumbsup") { sendFeedback(row, positive: true) }
          Button("Not interested", systemImage: "hand.thumbsdown") { sendFeedback(row, positive: false) }
          if row.feed?.id != nil { Button("Mute feed…", systemImage: "speaker.slash") { muteTarget = row } }
        }
      }
      Button("Edit tags", systemImage: "tag") { editingTags = row }
    }
    if let url = row.original {
      originalButton(row, url)
      ShareLink(item: url)
    }
    Button("Select", systemImage: "checkmark.circle") {
      checked = [row.id]
      choosing = true
    }
    Menu("Mark multiple read…", systemImage: "checkmark.circle.fill") {
      ForEach(ReadRange.allCases, id: \.self) { range in
        Button(range.rawValue) { prepare(range, anchor: row) }
          .disabled(range == .older && row.publicationDate == nil)
      }
    }.disabled(writing || loading)
    if !offline.local {
      Divider()
      Button("Delete article", systemImage: "trash", role: .destructive) { deleting = row }
        .disabled(writing || loading)
    }
  }

  private func originalButton(_ article: Article, _ url: URL) -> some View {
    OriginalButton(url: url, editing: searching) {
      Task {
        do {
          let count = try await api.opened(article.id)
          if let index = rows.firstIndex(where: { $0.id == article.id }) {
            rows[index].openedOriginalCount = count
          }
        } catch { report(error) }
      }
    }
  }

  private func endSelection() {
    choosing = false
    checked = []
  }

  @ViewBuilder private var undoNotice: some View {
    if let change = undo {
      HStack {
        Text(change.action.description + (change.ids.count > 1 ? " · \(change.ids.count)" : ""))
          .font(.subheadline)
        Spacer()
        Button("Undo") {
          undo = nil
          Task { await apply(change.action.inverse, ids: change.ids, undoing: true) }
        }.bold().disabled(writing || loading)
      }.padding(.horizontal).frame(minHeight: 46).background(.regularMaterial, in: Capsule())
        .padding(.horizontal, 12)
        .task(id: failure == nil ? change.id : nil) {
          guard failure == nil else { return }
          do { try await Task.sleep(for: .seconds(max(0, change.expires.timeIntervalSinceNow))) }
          catch { return }
          if failure == nil, undo?.id == change.id { undo = nil }
        }
    }
  }

  private func prepare(_ range: ReadRange?, anchor: Article? = nil, selected: [Int] = []) {
    guard !previewing, !writing, !loading, let active else { return }
    let request = query
    let snapshot = boundary
    let since = cutoff
    writing = true
    preparing = true
    checkID = UUID()
    Task {
      defer {
        writing = false
        preparing = false
      }
      do {
        // Continue the current cursor so new arrivals cannot join the confirmed range.
        var ids = range?.targets(in: visible.filter { $0.id != relatedID }, relativeTo: anchor) ?? selected
        var cursor = next
        while let range, range != .above, let token = cursor {
          let page = offline.local ? offline.page(active, filter: request.filter, cursor: token)
            : try await api.articles(
              in: active, cursor: token, filter: request.filter, since: since, headlinesOnly: true)
          guard query == request, snapshot == boundary else { return }
          ids += (range == .below ? ReadRange.all : range).targets(
            in: page.articles, relativeTo: anchor)
          cursor = page.hasMore ? page.nextCursor : nil
        }
        var seen = Set<Int>()
        let targets = ids.filter { seen.insert($0).inserted }
        let grouped = !offline.local && request.filter.style.events
        let expanded = grouped ? try await api.previewEventRead(targets) : nil
        guard query == request, snapshot == boundary else { return }
        var context = (offline.local ? "Downloads · " : "") + (title ?? "this list")
        if selection == .search {
          context += scope == .saved ? " · Saved" : scope == .unread ? " · Unread" : " · All Feeds"
        }
        if !filter.search.isEmpty { context += " · “\(filter.search)”" }
        pendingRead = ReadRequest(
          range: range, scope: context, rowCount: targets.count, ids: expanded ?? targets,
          expandEvents: grouped && expanded == nil)
      } catch { report(error) }
    }
  }

  private func update(_ action: ArticleAction, _ article: Article) async {
    await apply(action, ids: [article.id])
  }

  private func apply(
    _ action: ArticleAction, ids: [Int], undoing: Bool = false, automatic: Bool = false, confirmed: ReadRequest? = nil
  ) async {
    guard !previewing, !writing, !ids.isEmpty else { return }
    let previous = automatic ? (undo ?? scrollUndo) : nil
    scrollUndo = nil
    writing = true
    checkID = UUID()
    if confirmed != nil { endSelection() }
    let request = query
    var applied: [Int] = []
    defer {
      writing = false
      if request == query, !applied.isEmpty && !undoing {
        if let last = previous, last.automatic {
          var seen = Set(last.ids)
          applied = last.ids + applied.filter { seen.insert($0).inserted }
        }
        undo = ReadingUndo(automatic: automatic, action: action, ids: applied)
      }
      flushScroll()
    }
    do {
      let grouped = filter.style.events && action == .read(true) && !undoing
      for start in stride(from: 0, to: ids.count, by: 50) {
        let batch = Array(ids[start..<min(start + 50, ids.count)])
        let keys = batch.map { _ in UUID().uuidString.lowercased() }
        let result: API.Batch
        if offline.local {
          result = try offline.enqueue(action, ids: batch, keys: keys)
        } else {
          do {
            result = try await grouped
              ? api.markRead(batch, expandEvents: confirmed?.expandEvents ?? true)
              : api.synchronize(action, ids: batch, actionIDs: keys)
          } catch {
            guard offline.unavailable(error) else { throw error }
            result = try offline.enqueue(action, ids: batch, keys: keys)
          }
          try offline.accept(result.states)
        }
        applied += result.applied
        let states = Dictionary(uniqueKeysWithValues: result.states.map { ($0.id, $0) })
        for i in rows.indices {
          guard let state = states[rows[i].id] else { continue }
          rows[i].status = state.status
          rows[i].savedInd = state.savedInd
        }
        if action == .read(false) {
          protectedUnread.formUnion(result.states.filter { $0.status == "unread" }.map(\.id))
          passed.subtract(batch)
        }
        if action == .read(true) {
          protectedUnread.subtract(result.states.filter { $0.status == "read" }.map(\.id))
          if automatic { passed.formUnion(result.applied) }
        }
        if result.rejected { throw APIError.sync }
      }
    } catch {
      if automatic, request == query, applied.isEmpty, let previous, previous.automatic {
        undo = previous
      }
      report(error)
    }
    await loadCounts()
    savePreview(visible)
    if currentFolder != nil && !automatic { await loadFolders() }
    if !offline.local, undoing, visible.isEmpty, !Set(ids).isSubset(of: rows.map(\.id)), let active,
      selection != .search || !filter.search.isEmpty
    {
      let request = query
      let token = checkID
      do {
        let page = try await api.articles(in: active, cursor: nil, filter: filter, since: cutoff)
        if request == query, token == checkID {
          rows = page.articles
          next = page.nextCursor
          boundary = page.boundary
        }
      } catch { report(error) }
    }
  }

  private func remove(_ article: Article) async {
    guard !writing else { return }
    writing = true
    defer { writing = false }
    checkID = UUID()
    do {
      try await api.delete(article.id)
      if articleID == article.id { articleID = nil }
      if undo?.ids.contains(article.id) == true { undo = nil }
      rows.removeAll { $0.id == article.id }
      UserDefaults.standard.removeObject(forKey: defaultsKey + ".position.\(article.id)")
      await loadCounts()
      savePreview(visible)
    } catch { report(error) }
  }

  // List can recycle rows before their geometry crosses zero. Compare the
  // leading visible IDs around a gesture so fast swipes also cover skipped rows.
  private func finishScroll() {
    let articles = visible
    guard !previewing, effectiveScroll, !choosing,
      let end = articles.firstIndex(where: { onScreen.contains($0.id) })
    else {
      scrollStart = nil
      return
    }
    // A row can disappear between idle and the next interaction. Carry the
    // exclusive end forward so adjacent swipes neither skip nor repeat a row.
    let previous = scrollStart
    scrollStart = articles[end].id
    guard let previous, let start = articles.firstIndex(where: { $0.id == previous }),
      end > start
    else { return }
    pendingScroll.formUnion(articles[start..<end].filter { $0.status == "unread" }.map(\.id))
  }

  private func flushScroll() {
    guard !userScrolling, !writing, !pendingScroll.isEmpty else { return }
    let ids = pendingScroll.subtracting(protectedUnread)
    pendingScroll = []
    guard effectiveScroll, !ids.isEmpty else { return }
    let request = query
    Task {
      guard request == query, effectiveScroll else { return }
      await apply(.read(true), ids: Array(ids), automatic: true)
    }
  }

  private func checkForChanges() async {
    if offline.local { await offline.sync(automatic: true); return }
    Task { await offline.sync(automatic: true) }
    guard !loading, !writing, !choosing, !userScrolling, undo == nil, pendingRead == nil,
      deleting == nil
    else { return }
    let request = query
    let id = UUID()
    checkID = id
    do {
      let counts = try await api.overview(filter.style)
      guard id == checkID, request == query, !Task.isCancelled else { return }
      offline.remember(counts)
      overview = counts
      countsGrouped = request.filter.style.events
      notifications.updateBadge(counts, for: api)
      guard let active, selection != .search || !filter.search.isEmpty else { return }
      if previewing {
        await load()
        return
      }
      if let boundary, active != .saved {
        let count = try await api.newerCount(
          in: active, filter: filter, since: cutoff, after: boundary)
        guard id == checkID, request == query, !Task.isCancelled else { return }
        arrivals = count
      }
      if arrivals > 0 || next != nil || filter.style.order.ranked || rows.count > 20
        || !passed.isEmpty
      {
        // Keep the cursor and the reader stable. Poll only the displayed rows on long lists.
        var ids = onScreen.intersection(rows.map(\.id))
        if let articleID { ids.insert(articleID) }
        guard !ids.isEmpty else { return }
        let details = try await api.details(Array(ids), headlinesOnly: true)
        guard request == query, id == checkID, !userScrolling, !choosing, !Task.isCancelled else {
          return
        }
        let current = Dictionary(uniqueKeysWithValues: details.map { ($0.id, $0) })
        rows = rows.compactMap { ids.contains($0.id) ? current[$0.id] : $0 }
        if let articleID, ids.contains(articleID), current[articleID] == nil {
          self.articleID = nil
        }
        savePreview(visible)
        updated = Date()
      } else {
        try await reconcile(active, request: request, id: id)
      }
    } catch {
      if offline.unavailable(error) { return }
      // Transient polling failures should not interrupt reading.
      if case APIError.expired = error { signOut(true) }
    }
  }

  private func refresh(showNew: Bool = false) async {
    if offline.local { await offline.sync(); return }
    if selection == .briefing { briefingVersion += 1 }
    Task { await offline.sync() }
    guard !writing, !loading else { return }
    let request = query
    let id = UUID()
    checkID = id
    await loadCounts()
    await loadFolders()
    guard request == query, id == checkID, let active,
      selection != .search || !filter.search.isEmpty
    else { return }
    do {
      try await reconcile(active, request: request, id: id, showNew: showNew)
    } catch { report(error) }
  }

  private func reconcile(_ selection: Selection, request: Query, id: UUID, showNew: Bool = false)
    async throws
  {
    let count = showNew ? 20 : max(20, rows.count)
    let selected = articleID
    let since = cutoff
    var fresh: [Article] = []
    var cursor: ArticleContinuation?
    var latest: Int?
    repeat {
      let page = try await api.articles(
        in: selection, cursor: cursor, filter: request.filter, since: since)
      guard request == query, id == checkID, !Task.isCancelled else { return }
      latest = page.boundary ?? latest
      fresh += page.articles
      cursor = page.hasMore ? page.nextCursor : nil
    } while fresh.count < count && cursor != nil
    let selectedInResults = fresh.contains { $0.id == selected }
    if let selected, !selectedInResults,
      let current = try await api.detail(selected)
    {
      fresh.insert(
        current, at: min(rows.firstIndex(where: { $0.id == selected }) ?? 0, fresh.count))
    }
    guard request == query, id == checkID, selected == articleID, !writing, !loading,
      !userScrolling, !choosing, !Task.isCancelled
    else { return }
    next = cursor
    boundary = latest
    arrivals = 0
    passed = []
    if showNew { showLatest += 1 }
    if selectedInResults { relatedID = nil }
    scrollStart = nil
    rows = fresh
    previewing = false
    savePreview(visible)
    if let selected, !fresh.contains(where: { $0.id == selected }) { articleID = nil }
    updated = Date()
  }

  private func loadFolders() async {
    guard let result = try? await api.folders(), !Task.isCancelled else { return }
    folders = result.smartFolders
    if case .folder(let id, _) = selection {
      selection = currentFolder.map { .folder(id, $0.query) }
    }
  }

  private func loadCounts() async {
    if offline.local {
      overview = offline.localOverview()
      countsGrouped = false
      return
    }
    do {
      let style = filter.style
      let counts = try await api.overview(style)
      if style == filter.style {
        offline.remember(counts)
        overview = counts
        countsGrouped = style.events
        notifications.updateBadge(counts, for: api)
      }
      updated = Date()
      if title == nil { selection = nil }
    } catch {
      if !offline.unavailable(error) && (!previewing || error is APIError) { report(error) }
    }
  }

  private func savePreview(_ articles: [Article]) {
    guard !offline.local, !Task.isCancelled, let selection, let overview, filter.quality == defaultQuality,
      !previewing, relatedID == nil
    else { return }
    api.cachePage(articles, overview: overview, selection: selection, filter: filter)
  }

  private func prefetch() {
    guard !loading, !writing, let next else { return }
    Task { await load(cursor: next) }
  }

  private func load(cursor: ArticleContinuation? = nil) async {
    guard let selection = active, !loading, cursor == next,
      self.selection != .search || !filter.search.isEmpty
    else { return }
    let request = query
    let id = UUID()
    checkID = UUID()
    loadID = id
    if cursor == nil {
      cutoff = filter.hours == 0 ? nil : Date().addingTimeInterval(-Double(filter.hours) * 3600)
    }
    loading = true
    defer { if id == loadID && request == query { loading = false } }
    do {
      let page = offline.local ? offline.page(selection, filter: filter, cursor: cursor)
        : try await api.articles(in: selection, cursor: cursor, filter: filter, since: cutoff)
      guard !Task.isCancelled, id == loadID, request == query else { return }
      if cursor == nil {
        boundary = page.boundary
        previewing = false
        scrollStart = nil
        rows = page.articles
        savePreview(rows)
        if let last = resumeID {
          if offline.local {
            // Let the compact split view present the list before restoring its detail.
            await Task.yield()
            guard !Task.isCancelled, id == loadID, request == query else { return }
          }
          resumeID = nil
          if rows.contains(where: { $0.id == last }) {
            articleID = last
          } else if offline.local, let saved = offline.article(last) {
            relatedID = last
            rows.insert(saved, at: 0)
            articleID = last
          } else if !offline.local, let saved = try await api.detail(last), id == loadID, request == query,
            articleID == nil
          {
            // Keep the open Article accessible without permanently changing the server order.
            if filter.style.events || filter.style.order.ranked { relatedID = last }
            rows.insert(saved, at: 0)
            articleID = last
          }
          guard id == loadID, request == query else { return }
        }
        if !rows.contains(where: { $0.id == articleID }) {
          articleID = regular && !autoRead ? rows.first?.id : nil
        }
      } else {
        if let relatedID, page.articles.contains(where: { $0.id == relatedID }) {
          rows.removeAll { $0.id == relatedID }
          self.relatedID = nil
        }
        let existing = Set(rows.map(\.id))
        rows += page.articles.filter { !existing.contains($0.id) }
      }
      next = page.hasMore ? page.nextCursor : nil
    } catch APIError.response(410) where cursor != nil {
      guard id == loadID, request == query, !Task.isCancelled else { return }
      loading = false
      next = nil
      await load()
    } catch {
      guard id == loadID, request == query else { return }
      if !offline.unavailable(error) && (!previewing || error is APIError) { report(error) }
    }
  }

  private func report(_ error: Error) {
    guard !Task.isCancelled else { return }
    if case APIError.expired = error { signOut(true) } else { failure = error.localizedDescription }
  }
}
