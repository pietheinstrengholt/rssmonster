import BackgroundTasks
import CryptoKit
import ImageIO
import Network
import SwiftData
import SwiftUI

@Model
final class LocalArticle {
  @Attribute(.unique) var articleID: Int
  var feedID: Int
  var published: Date
  var version: String
  var read: Bool
  var saved: Bool
  var bytes: Int
  @Attribute(.externalStorage) var payload: Data

  init(_ article: Article, version: String, data: Data) {
    articleID = article.id
    feedID = article.feed?.id ?? 0
    published = article.publicationDate ?? .distantPast
    self.version = version
    read = article.status == "read"
    saved = article.savedInd == 1
    bytes = data.count
    payload = data
  }

  func decode() -> Article? {
    guard var article = try? JSONDecoder().decode(Article.self, from: payload) else { return nil }
    article.status = read ? "read" : "unread"
    article.savedInd = saved ? 1 : 0
    return article
  }
}

@Model
final class PendingEdit {
  @Attribute(.unique) var key: String
  var articleID: Int
  var order: Int
  var bookmark: Bool
  var value: Bool
  init(_ action: ArticleAction, id: Int, order: Int, key: String) {
    self.key = key
    articleID = id
    self.order = order
    switch action {
    case .read(let on): bookmark = false; value = on
    case .save(let on): bookmark = true; value = on
    }
  }
  var action: ArticleAction { bookmark ? .save(value) : .read(value) }
}

struct DownloadOptions: Codable {
  var automatic = true
  var background = true
  var wifiOnly = false
  var images = true
  var saved = true
  var limit = 500
  var days = 14
  var megabytes = 512
}

@MainActor
final class OfflineStore: ObservableObject {
  @Published var options = DownloadOptions() {
    didSet {
      guard let root else { return }
      try? JSONEncoder().encode(options).write(to: root.appending(path: "settings.json"), options: .atomic)
      schedule()
    }
  }
  @Published private(set) var local = false
  @Published private(set) var running = false
  @Published private(set) var count = 0
  @Published private(set) var pending = 0
  @Published private(set) var articleBytes = 0
  @Published private(set) var imageBytes = 0
  @Published private(set) var lastSync: Date?
  @Published private(set) var changed = 0
  @Published private(set) var message: String?
  @Published private(set) var conflicts = 0
  @Published private(set) var manual = false
  @Published private(set) var revision = 0
  private(set) var snapshot: Overview?
  private(set) var root: URL?
  private var api: API?
  private var context: ModelContext?
  private var items: [Int: LocalArticle] = [:]
  private var edits: [PendingEdit] = []
  private var positions: [Int: API.Position] = [:]
  @Published private(set) var personalize = false
  @Published private(set) var queuedSamples = 0
  private var samples: [Int: ReadingSample] = [:]
  private var dirty: Set<Int> = []
  private var positionTask: Task<Void, Never>?
  private var generation = UUID()
  private var mutations = 0
  private let network = NWPathMonitor()
  private var wifi = false
  private var reachable = true
  private var lastAttempt: Date?
  nonisolated static let taskID = (Bundle.main.bundleIdentifier ?? "org.rssmonster.RSSMonster") + ".refresh"

  init() {
    network.pathUpdateHandler = { [weak self] path in
      let allowed = path.usesInterfaceType(.wifi) || path.usesInterfaceType(.wiredEthernet)
      let connected = path.status == .satisfied
      Task { @MainActor in
        guard let self else { return }
        self.wifi = allowed
        self.reachable = connected
        if !connected && self.snapshot != nil { self.local = true }
        if connected && self.local && !self.manual {
          await self.sync(automatic: true)
        }
      }
    }
    network.start(queue: DispatchQueue(label: "RSSMonster.network"))
  }

  func connect(_ session: API) {
    guard api?.accountKey != session.accountKey || api?.serverAddress != session.serverAddress else { return }
    api = session
    let identity = session.serverAddress + "|" + session.accountKey
    let name = SHA256.hash(data: Data(identity.utf8)).map { String(format: "%02x", $0) }.joined()
    var folder = URL.applicationSupportDirectory.appending(path: "Downloads/" + name, directoryHint: .isDirectory)
    do {
      try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true,
        attributes: [.protectionKey: FileProtectionType.completeUntilFirstUserAuthentication])
      var values = URLResourceValues()
      values.isExcludedFromBackup = true
      try folder.setResourceValues(values)
      let config = ModelConfiguration(url: folder.appending(path: "library.store"), cloudKitDatabase: .none)
      let container = try ModelContainer(for: LocalArticle.self, PendingEdit.self, configurations: config)
      let db = ModelContext(container)
      db.autosaveEnabled = false
      context = db
      root = folder
      options = read("settings.json") ?? DownloadOptions()
      manual = read("manual.json") ?? false
      snapshot = read("overview.json")
      positions = read("positions.json") ?? [:]
      dirty = read("dirty.json") ?? []
      personalize = read("personalize.json") ?? false
      samples = personalize ? (read("observations.json") ?? [:]) : [:]
      queuedSamples = samples.count
      lastSync = read("last.json")
      items = Dictionary(uniqueKeysWithValues: try db.fetch(FetchDescriptor<LocalArticle>()).map { ($0.articleID, $0) })
      edits = try db.fetch(FetchDescriptor<PendingEdit>(sortBy: [SortDescriptor(\.order)]))
      local = manual || !edits.isEmpty || (!reachable && snapshot != nil)
      measure()
    } catch { message = "Couldn’t open the local library. " + error.localizedDescription }
  }

  private func read<T: Decodable>(_ name: String) -> T? {
    guard let root, let data = try? Data(contentsOf: root.appending(path: name)) else { return nil }
    return try? JSONDecoder().decode(T.self, from: data)
  }

  private func write<T: Encodable>(_ value: T, _ name: String) {
    guard let root else { return }
    do { try JSONEncoder().encode(value).write(to: root.appending(path: name), options: .atomic) }
    catch { message = error.localizedDescription }
  }

  func remember(_ overview: Overview) {
    snapshot = overview
    write(overview, "overview.json")
  }

  func disconnect(purge: Bool) {
    generation = UUID()
    positionTask?.cancel()
    BGTaskScheduler.shared.cancel(taskRequestWithIdentifier: Self.taskID)
    let folder = root
    root = nil
    api = nil
    items.removeAll()
    edits.removeAll()
    context = nil
    positions = [:]
    dirty = []
    samples = [:]
    queuedSamples = 0
    personalize = false
    snapshot = nil
    manual = false
    local = false
    running = false
    message = nil
    lastSync = nil
    lastAttempt = nil
    conflicts = 0
    changed = 0
    measure()
    if purge, let folder { try? FileManager.default.removeItem(at: folder) }
  }

  func backgroundRefresh() async {
    if api == nil {
      let defaults = UserDefaults.standard
      guard let address = defaults.string(forKey: "server"), let user = defaults.string(forKey: "username"),
        let session = try? SessionStore(address: address, username: user).load() else { return }
      connect(session)
    }
    guard options.background, !manual, let api else { return }
    schedule()
    let ticket = generation
    if let fresh = try? await api.overview(ReadingStyle()), generation == ticket {
      remember(fresh)
    }
    guard generation == ticket else { return }
    await sync(automatic: true)
  }

  func schedule() {
    BGTaskScheduler.shared.cancel(taskRequestWithIdentifier: Self.taskID)
    guard api != nil, options.background, !manual else { return }
    let request = BGAppRefreshTaskRequest(identifier: Self.taskID)
    request.earliestBeginDate = Date(timeIntervalSinceNow: 30 * 60)
    try? BGTaskScheduler.shared.submit(request)
  }

  func setManual(_ on: Bool) {
    manual = on
    write(on, "manual.json")
    schedule()
    if on { local = true }
    else { Task { await sync() } }
  }

  @discardableResult
  func unavailable(_ error: Error) -> Bool {
    guard snapshot != nil, !Task.isCancelled else { return false }
    if case APIError.response(let code) = error, [502, 503, 504].contains(code) {
      // A reverse proxy can be reachable while the RSSMonster API is down.
    } else if (error as? URLError).map({ $0.code != .cancelled }) != true { return false }
    local = true
    message = "Server unavailable. Changes will sync when reconnected."
    return true
  }

  func article(_ id: Int) -> Article? { items[id]?.decode() }

  func localOverview() -> Overview? {
    guard let snapshot else { return nil }
    let unread = items.values.filter { !$0.read }
    let counts = Dictionary(grouping: unread, by: \.feedID)
    let categories = snapshot.categories.map { category in
      let feeds = category.feeds.map { feed in
        Feed(id: feed.id, categoryId: feed.categoryId, feedName: feed.feedName, favicon: feed.favicon,
          unreadCount: counts[feed.id]?.count ?? 0)
      }
      return Category(id: category.id, name: category.name, unreadCount: feeds.reduce(0) { $0 + $1.unreadCount }, feeds: feeds)
    }
    return Overview(categories: categories, unreadCount: unread.count, individualUnreadCount: unread.count,
      savedCount: items.values.filter(\.saved).count)
  }

  func page(_ selection: Selection, filter: ArticleFilter, cursor: ArticleContinuation?) -> Page {
    let ids: [Int]
    if case .remaining(let rest) = cursor { ids = Array(rest) }
    else {
      let category: Int? = if case .category(let id) = selection { id } else { nil }
      let feeds = Set(snapshot?.categories.first { $0.id == category }?.feeds.map(\.id) ?? [])
      let records = items.values.filter { row in
        switch selection {
        case .feed(let id, _): if row.feedID != id { return false }
        case .category: if !feeds.contains(row.feedID) { return false }
        case .folder, .tag, .briefing: return false
        case .saved: if !row.saved { return false }
        case .unread: if row.read { return false }
        default: break
        }
        if filter.unreadOnly && row.read { return false }
        if filter.hours > 0 && row.published < Date().addingTimeInterval(-3600 * Double(filter.hours)) { return false }
        guard !filter.search.isEmpty else { return true }
        guard let article = row.decode() else { return false }
        let fields: [String?]
        switch filter.field {
        case .title: fields = [article.title]
        case .author: fields = [article.author]
        case .any: fields = [article.title, article.author, article.text, article.feed?.feedName]
        }
        return fields.contains { $0?.localizedCaseInsensitiveContains(filter.search) == true }
      }.sorted { ($0.published, $0.articleID) > ($1.published, $1.articleID) }
      ids = records.map(\.articleID)
    }
    return Page(articles: ids.prefix(20).compactMap(article),
      nextCursor: ids.count > 20 ? .remaining(ids.dropFirst(20)) : nil, boundary: nil)
  }

  private func measure() {
    count = items.count
    pending = edits.count + dirty.count
    articleBytes = items.values.reduce(0) { $0 + $1.bytes }
    imageBytes = imageDirectory.map { directory in
      let files = (try? FileManager.default.contentsOfDirectory(at: directory, includingPropertiesForKeys: [.fileSizeKey])) ?? []
      return files.reduce(0) { $0 + ((try? $1.resourceValues(forKeys: [.fileSizeKey]).fileSize) ?? 0) }
    } ?? 0
  }

  private func persist() throws {
    guard let context else { throw APIError.sync }
    do { try context.save() }
    catch {
      context.rollback()
      items = Dictionary(uniqueKeysWithValues: try context.fetch(FetchDescriptor<LocalArticle>()).map { ($0.articleID, $0) })
      edits = try context.fetch(FetchDescriptor<PendingEdit>(sortBy: [SortDescriptor(\.order)]))
      throw error
    }
    pending = edits.count + dirty.count
    count = items.count
  }

  func enqueue(_ action: ArticleAction, ids: [Int], keys: [String]) throws -> API.Batch {
    guard let context else { throw APIError.sync }
    var states: [API.State] = []
    for (id, key) in zip(ids, keys) {
      let edit = PendingEdit(action, id: id, order: (edits.last?.order ?? 0) + 1, key: key)
      context.insert(edit)
      edits.append(edit)
      guard let item = items[id] else { continue }
      if edit.bookmark { item.saved = edit.value } else { item.read = edit.value }
      states.append(.init(id: id, status: item.read ? "read" : "unread", savedInd: item.saved ? 1 : 0))
    }
    try persist()
    mutations += 1
    return API.Batch(states: states, applied: ids, rejected: false)
  }

  func accept(_ states: [API.State]) throws {
    mutations += 1
    for state in states {
      items[state.id]?.read = state.status == "read"
      items[state.id]?.saved = state.savedInd == 1
    }
    for edit in edits {
      if edit.bookmark { items[edit.articleID]?.saved = edit.value }
      else { items[edit.articleID]?.read = edit.value }
    }
    try persist()
  }

  private func replay(_ session: API, _ ticket: UUID) async throws {
    while let first = edits.first {
      guard !manual else { throw CancellationError() }
      try Task.checkCancellation()
      let action = first.action
      let batch = Array(edits.prefix(50).prefix { $0.action == action })
      let ids = batch.map(\.articleID)
      let result = try await session.synchronize(action, ids: ids, actionIDs: batch.map(\.key))
      guard ticket == generation, let context else { throw CancellationError() }
      if result.retry { throw APIError.sync }
      // Receipts report current state on duplicate delivery. Keep subsequent
      // local edits overlaid until their own receipts have arrived.
      let available = Set(result.states.map(\.id))
      for id in ids where !available.contains(id) {
        if let row = items.removeValue(forKey: id) { context.delete(row) }
        conflicts += 1
      }
      for edit in batch { context.delete(edit) }
      edits.removeFirst(batch.count)
      try accept(result.states)
    }
  }

  func sync(automatic: Bool = false) async {
    guard !running, !manual, reachable, let api, let context else { return }
    let recentlyChecked = automatic && !local && edits.isEmpty && dirty.isEmpty
      && Date().timeIntervalSince(lastAttempt ?? .distantPast) < 300
    if recentlyChecked && samples.isEmpty { return }
    let ticket = generation
    running = true
    if !recentlyChecked { lastAttempt = Date() }
    message = nil
    changed = 0
    defer {
      if generation == ticket {
        running = false
        measure()
      }
    }
    do {
      try await replay(api, ticket)
      guard generation == ticket else { return }
      while personalize && !samples.isEmpty && !manual {
        try Task.checkCancellation()
        let batch = Dictionary(uniqueKeysWithValues: samples.sorted { $0.key < $1.key }.prefix(25).map { ($0.key, $0.value) })
        do {
          try await api.observe(batch)
          guard generation == ticket else { return }
          for (id, value) in batch where samples[id] == value { samples[id] = nil }
          saveActivity()
        } catch {
          guard generation == ticket else { return }
          message = "Reading activity waiting to sync."
          break
        }
      }
      if recentlyChecked { return }
      for id in dirty.sorted().prefix(50) {
        try Task.checkCancellation()
        await exchangePosition(id)
      }
      guard ticket == generation else { return }
      if local {
        let fresh = try await api.overview(ReadingStyle())
        guard ticket == generation, !manual, edits.isEmpty else { return }
        remember(fresh)
        local = false
      }
      guard options.automatic || !automatic else { return }
      guard !options.wifiOnly || wifi else {
        message = "Downloads paused on this connection."
        return
      }
      let start = mutations
      let plan = options
      let list = try await api.manifest(limit: plan.limit, days: plan.days, saved: plan.saved)
      guard ticket == generation, !manual, start == mutations else { return }
      let versions = Dictionary(uniqueKeysWithValues: list.items.map { ($0.id, $0.updatedAt) })
      for id in items.keys.filter({ versions[$0] == nil }) {
        if let item = items.removeValue(forKey: id) { context.delete(item) }
      }
      for entry in list.items {
        items[entry.id]?.read = entry.status == "read"
        items[entry.id]?.saved = entry.savedInd == 1
      }
      try persist()
      measure()
      let budget = plan.megabytes * 1_000_000
      // Saved items come first in the manifest. Evict the tail when the user
      // lowers the budget, even if none of the content versions changed.
      if articleBytes > budget {
        for entry in list.items.reversed() where articleBytes > budget {
          guard let item = items.removeValue(forKey: entry.id) else { continue }
          articleBytes -= item.bytes
          context.delete(item)
        }
        try persist()
      }
      let missing = list.items.filter { items[$0.id]?.version != $0.updatedAt }
      for offset in stride(from: 0, to: missing.count, by: 20) {
        guard !plan.wifiOnly || wifi else { message = "Waiting for Wi-Fi."; return }
        try Task.checkCancellation()
        let chunk = missing.dropFirst(offset).prefix(20).map(\.id)
        let rows = try await api.details(chunk)
        guard generation == ticket, !manual, start == mutations else { return }
        for row in rows {
          guard let version = versions[row.id], row.bodyDeferred != true else { continue }
          let data = try JSONEncoder().encode(row)
          let old = items[row.id]
          let size = articleBytes - (old?.bytes ?? 0) + data.count
          if size > budget { message = "Storage limit reached. Increase the limit to download more."; continue }
          if let old {
            old.version = version
            old.bytes = data.count
            old.payload = data
            old.published = row.publicationDate ?? .distantPast
            old.feedID = row.feed?.id ?? old.feedID
          } else {
            let item = LocalArticle(row, version: version, data: data)
            context.insert(item)
            items[row.id] = item
          }
          articleBytes = size
          changed += 1
        }
        try persist()
        await Task.yield()
      }
      if list.moreSaved { message = "Only the latest 1,000 Saved articles are retained automatically." }
      lastSync = Date()
      write(lastSync, "last.json")
      revision += 1
      if imageBytes + articleBytes > budget { clearImages() }
      if plan.images { await cacheImages(ticket: ticket, budget: budget) }
      else { clearImages() }
    } catch {
      guard generation == ticket, !manual, !Task.isCancelled else { return }
      if case APIError.response(404) = error { message = "Update your server to use Offline & Sync." }
      else if !unavailable(error) { message = error.localizedDescription }
    }
  }

  var imageDirectory: URL? { root?.appending(path: "Images", directoryHint: .isDirectory) }

  func cachedImage(_ url: URL) -> URL? {
    guard let folder = imageDirectory else { return nil }
    let path = file(url, in: folder)
    return FileManager.default.fileExists(atPath: path.path) ? path : nil
  }

  private func file(_ url: URL, in folder: URL) -> URL {
    let name = SHA256.hash(data: Data(url.absoluteString.utf8)).map { String(format: "%02x", $0) }.joined()
    return folder.appending(path: name)
  }

  private func cacheImages(ticket: UUID, budget: Int) async {
    guard let folder = imageDirectory else { return }
    try? FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
    var urls = Set(snapshot?.categories.flatMap(\.feeds).compactMap { imageURL($0.favicon) } ?? [])
    for item in items.values {
      if let url = imageURL(item.decode()?.imageUrl) { urls.insert(url) }
    }
    let session = URLSession(configuration: .ephemeral)
    defer { session.invalidateAndCancel() }
    let keep = Set(urls.map { file($0, in: folder).lastPathComponent })
    for name in (try? FileManager.default.contentsOfDirectory(atPath: folder.path)) ?? [] where !keep.contains(name) {
      try? FileManager.default.removeItem(at: folder.appending(path: name))
    }
    measure()
    let missing = urls.filter { cachedImage($0) == nil }
    let wifiOnly = options.wifiOnly
    await withTaskGroup(of: (URL, Data)?.self) { group in
      var remaining = missing.makeIterator()
      func add(_ url: URL) {
        group.addTask {
          var request = URLRequest(url: url, timeoutInterval: 6)
          request.allowsExpensiveNetworkAccess = !wifiOnly
          guard let (temporary, response) = try? await session.download(for: request) else { return nil }
          defer { try? FileManager.default.removeItem(at: temporary) }
          guard (response as? HTTPURLResponse)?.statusCode == 200,
            let source = CGImageSourceCreateWithURL(temporary as CFURL, nil),
            let thumb = CGImageSourceCreateThumbnailAtIndex(source, 0, [
              kCGImageSourceCreateThumbnailFromImageAlways: true,
              kCGImageSourceCreateThumbnailWithTransform: true,
              kCGImageSourceThumbnailMaxPixelSize: 640
            ] as CFDictionary),
            let data = UIImage(cgImage: thumb).jpegData(compressionQuality: 0.84) else { return nil }
          return (url, data)
        }
      }
      for _ in 0..<4 { if let url = remaining.next() { add(url) } }
      while let result = await group.next() {
        guard generation == ticket, !manual, options.images, !Task.isCancelled,
          imageBytes + articleBytes < budget else { group.cancelAll(); return }
        if let (url, data) = result, data.count + imageBytes + articleBytes <= budget {
          do {
            try data.write(to: file(url, in: folder), options: .atomic)
            imageBytes += data.count
          } catch { message = error.localizedDescription }
        }
        if let url = remaining.next() { add(url) }
      }
    }
  }

  func clearImages() {
    if let folder = imageDirectory { try? FileManager.default.removeItem(at: folder) }
    imageBytes = 0
  }

  func clearDownloads() {
    guard !running, edits.isEmpty, let context else { return }
    for item in items.values { context.delete(item) }
    items.removeAll()
    do { try persist() } catch { message = error.localizedDescription }
    clearImages()
    lastSync = nil
    write(lastSync, "last.json")
    measure()
    revision += 1
  }

  func setPersonalization(_ enabled: Bool) {
    personalize = enabled
    write(enabled, "personalize.json")
    if !enabled { samples.removeAll(); saveActivity() }
  }

  private func saveActivity() {
    write(samples, "observations.json")
    queuedSamples = samples.count
  }

  func observe(_ id: Int, sample: ReadingSample) {
    guard personalize, api != nil, samples.count < 500 || samples[id] != nil else { return }
    let old = samples[id] ?? ReadingSample()
    samples[id] = ReadingSample(seconds: max(old.seconds, sample.seconds), engaged: max(old.engaged, sample.engaged))
    saveActivity()
  }

  func progress(_ id: Int) -> Double? {
    positions[id].map { Double($0.progress) / 10000 }
  }

  func record(_ id: Int, progress: Double) {
    guard api != nil else { return }
    positions[id] = .init(progress: Int(min(1, max(0, progress)) * 10000),
      changedAt: Int64(Date().timeIntervalSince1970 * 1000))
    dirty.insert(id)
    write(positions, "positions.json")
    write(dirty, "dirty.json")
    pending = edits.count + dirty.count
    positionTask?.cancel()
    positionTask = Task {
      do { try await Task.sleep(for: .seconds(1)) } catch { return }
      await exchangePosition(id)
    }
  }

  func exchangePosition(_ id: Int) async {
    guard !manual, let api else { return }
    let ticket = generation
    let prior = positions[id]
    do {
      let remote = try await api.position(id, update: dirty.contains(id) ? prior : nil)
      guard generation == ticket, positions[id] == prior else { return }
      if remote.changedAt > 0 {
        positions[id] = remote
        write(positions, "positions.json")
      }
    } catch APIError.response(404) {
      guard generation == ticket, positions[id] == prior else { return }
    } catch { return }
    dirty.remove(id)
    write(dirty, "dirty.json")
    pending = edits.count + dirty.count
  }
}
