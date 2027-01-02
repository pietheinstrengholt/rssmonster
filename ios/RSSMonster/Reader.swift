import SafariServices
import SwiftUI
import WebKit
import OSLog

private let readerLog = Logger(subsystem: "org.rssmonster.RSSMonster", category: "Reader")

// The split view can replace the web view when the window changes size class.
// Keep only the current passage and scope it to this Library and Article.
@MainActor
final class ReadingPassage {
  // Reuse WebKit's in-memory session while moving between Articles in this Library.
  lazy var websiteDataStore = WKWebsiteDataStore.nonPersistent()
  var key: String?
  struct Anchor {
    let index: Int
    let fraction: Double
  }
  var block: Anchor?
  weak var view: WKWebView?

  func canNavigate(from point: CGPoint) async -> Bool {
    guard let view else { return false }
    let script = "return !!document.elementFromPoint(x, y)?.closest('pre, table')"
    let scrolling = try? await view.callAsyncJavaScript(script,
      arguments: ["x": point.x, "y": point.y], in: nil, contentWorld: .defaultClient)
    return scrolling as? Bool == false
  }
}

extension Article {
  var original: URL? {
    guard let url, let link = URL(string: url), ["https", "http"].contains(link.scheme) else {
      return nil
    }
    return link
  }

  private func escaped(_ value: String) -> String {
    value.replacingOccurrences(of: "&", with: "&amp;")
      .replacingOccurrences(of: "<", with: "&lt;")
      .replacingOccurrences(of: ">", with: "&gt;")
  }

  func document(
    size: Double, serif: Bool, paper: Paper, spacing: Double, measure: Double, pad: Bool, cached: [String: String]? = nil, discovery: Bool = false, related: [Suggestion] = []
  ) -> String {
    let html = [contentHtml, descriptionHtml].compactMap { $0 }.first { !$0.isEmpty }
    let fallback = escaped(text.isEmpty ? "No preview available." : text)
    func picture(_ address: String?, _ kind: String) -> String {
      guard let url = imageURL(address) else { return "" }
      if let cached, cached[url.absoluteString] == nil { return "" }
      let src = escaped(cached?[url.absoluteString] ?? url.absoluteString).replacingOccurrences(of: "\"", with: "&quot;")
      return "<img class='\(kind)' alt='' src=\"\(src)\">"
    }
    let hero =
      html?.localizedCaseInsensitiveContains("<img") == true ? "" : picture(imageUrl, "hero")
    // Permit only the loopback image origins used by the local simulator library.
    let localImages = [feed?.favicon, imageUrl].compactMap { address -> String? in
      guard let url = imageURL(address), url.scheme == "http", let host = url.host,
        let port = url.port
      else { return nil }
      return "http://\(host):\(port)"
    }.joined(separator: " ")
    let imageSources = cached == nil ? "https: data: " + localImages : "data:"
    var points = ""
    if analysisReady, let bullets = contentSummaryBullets, !bullets.isEmpty {
      let items = bullets.map { "<li>" + escaped($0) + "</li>" }.joined()
      points = "<details open><summary>✦ Key points</summary><ul>\(items)</ul><small>AI summary</small></details>"
    }
    var footer = ""
    if discovery, let event {
      footer += "<a class='timeline' href='rssmonster:timeline'>Story timeline · \(event.sourceCount) sources ›</a>"
    }
    if !related.isEmpty {
      footer += "<h2>Related articles</h2>"
      for item in related {
        footer += "<a class='story' href='rssmonster:related/\(item.id)'>"
          + picture(item.imageUrl, "thumb") + escaped(item.title ?? "Untitled article")
          + "<small>" + escaped(item.sourceName ?? "") + "</small></a>"
      }
    }
    let palette =
      switch paper {
      case .system: "color-scheme:light dark"
      case .dark: "color-scheme:dark;background:#0b0d14;color:#f5f4f2"
      case .light: "color-scheme:light;background:white;color:#101525"
      case .sepia: "color-scheme:light;background:#fff4e3;color:#31251e"
      }
    return """
      <!doctype html><html><head>
      <meta name="viewport" content="width=device-width,initial-scale=1">
      <meta name="referrer" content="no-referrer">
      <meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src \(imageSources); style-src 'unsafe-inline'; form-action 'none'; base-uri 'none'">
      <style>
      :root { font: -apple-system-body; \(palette); }
      body { margin:auto; padding: 10px 20px 56px; max-width:\(measure)px; overflow-wrap:anywhere; }
      article { font: \((size + (pad ? 1 : 0))/17)rem/\(spacing) \(serif ? "ui-serif, Georgia, serif" : "-apple-system"); }
      h1,h2,h3 { font-family:-apple-system; line-height:1.16; letter-spacing:-.025em; }
      h1 { font-size:\(pad ? 2.18 : 1.86)rem; font-weight:750; margin:12px 0 6px; }
      h2 { font-size:1.28em; }
      header { font-size:1rem; font-weight:650; display:flex; gap:9px; align-items:center; }
      time { display:block; opacity:.68; font-size:.86rem; margin-bottom:15px; }
      img,video,svg { max-width:100%; height:auto; border-radius:9px; }
      details { background:#ff870014; padding:14px; border-radius:14px; margin:14px 0; }
      summary { font-size:1.13rem; font-weight:700; cursor:pointer; }
      details ul { padding-left:20px; margin:10px 0; line-height:1.45; }
      details li::marker, summary::marker { color:#ff8300; }
      footer { margin-top:24px; }
      .timeline, .story { display:block; font-weight:600; padding:14px; text-decoration:none; }
      .timeline { border:1px solid #ff8300; border-radius:12px; }
      .story { color:inherit; min-height:62px; padding-inline:0; border-top:1px solid #8885; }
      .thumb { float:right; width:70px; height:60px; object-fit:cover; margin-left:12px; }
      small { display:block; opacity:.72; font-weight:400; margin-top:6px; }
      .icon { width:32px;height:32px;border-radius:8px; }
      .hero { width:100%; aspect-ratio: 16 / 9; max-height:36vh; object-fit:cover; display:block; margin-bottom:16px; }
      article p { margin: .85em 0; }
      /* Some publishers prepend a breadcrumb and a subscription menu to the story.
         Limit the rule to the paired lists in the first block, leaving body lists intact. */
      article > div:first-child div:has(> div:first-child > ol:only-child > li:first-child > a):has(> div:nth-child(2) > ul:only-child a[href*="/archive/"]):has(> div:nth-child(2) > ul:only-child a[href*="/feed/"])
        > div:nth-child(-n+2) > :is(ol, ul):only-child { display:none; }

      article > :first-child { margin-top: 0; }
      @media(min-width: 500px) {
        .hero { aspect-ratio: 2 / 1; }
        article > p:first-child { font-size: 1.18em; line-height: 1.38; }
      }
      @media(min-width: 900px) {
        body { padding-top: 24px; }
        h1 { font-size: 2.45rem; margin-top: 18px; }
      }
      figure { margin:1em 0; }
      blockquote { margin:1em 0; padding-left:1em; border-left:3px solid #ff8319; font-style:italic; }
      pre,table {
        display:block; max-width:100%; overflow-x:auto; overflow-wrap:normal;
        overscroll-behavior-x:contain; padding-bottom:.4em;
      }
      th,td { min-width:7em; padding:.35em .6em; text-align:start; vertical-align:top; }
      th { white-space:nowrap; border-bottom:1px solid #8888; }
      pre { white-space:pre; }
      pre,table { border-inline-end:2px solid #8886; }
      a { color:light-dark(#a54100,#ffaf68); }
      </style></head>
      <body><header>\(picture(feed?.favicon, "icon"))\(escaped(feed?.feedName ?? ""))</header>
      <h1>\(escaped(headline))</h1>
      <time>\(publicationDate?.formatted(date: .long, time: .shortened) ?? "")</time>
      \(hero)\(points)
      <article>\(html ?? "<div style='white-space:pre-wrap'>\(fallback)</div>")</article><footer>\(footer)</footer></body></html>
      """
  }
}

struct Reader: UIViewRepresentable {
  let article: Article
  @EnvironmentObject private var offline: OfflineStore
  var positionKey: String?
  var passage: ReadingPassage?
  var failed: (() -> Void)?
  var related: [Suggestion] = []
  var timeline: (() -> Void)?
  var select: ((Int) -> Void)?
  var ready: (() -> Void)?
  var scrolled: ((Double) -> Void)?
  @AppStorage("readerSize") private var size = 19.0
  @AppStorage("serif") private var serif = true
  @AppStorage("spacing") private var spacing = 1.55
  @AppStorage("measure") private var measure = 680.0
  @AppStorage("paper") private var paper = Paper.system
  @Environment(\.horizontalSizeClass) private var width

  @Environment(\.openURL) private var openURL

  func makeCoordinator() -> Coordinator { Coordinator() }

  func makeUIView(context: Context) -> WKWebView {
    let configuration = WKWebViewConfiguration()
    configuration.websiteDataStore = passage?.websiteDataStore ?? .nonPersistent()
    configuration.defaultWebpagePreferences.allowsContentJavaScript = false
    let view = WKWebView(frame: .zero, configuration: configuration)
    view.navigationDelegate = context.coordinator
    if let positionKey {
      let coordinator = context.coordinator
      if passage?.key != positionKey {
        passage?.key = positionKey
        passage?.block = nil
      }
      passage?.view = view
      coordinator.passage = passage
      // Same-size-class resizes can reflow the document without a navigation.
      coordinator.sizeObservation = view.scrollView.observe(\.contentSize, options: [.old, .new]) {
        [weak view, weak coordinator] scroll, change in
        MainActor.assumeIsolated {
          guard let view, let coordinator, !coordinator.loadingDocument, !scroll.isDragging, !scroll.isDecelerating,
            change.oldValue != change.newValue,
            coordinator.passage?.block != nil || coordinator.fraction != nil else { return }
          coordinator.restore(view)
        }
      }
      let saved = UserDefaults.standard.double(forKey: positionKey)
      if saved > 0 { coordinator.offset = CGPoint(x: 0, y: saved) }
      let id = article.id
      let store = offline
      coordinator.fraction = store.progress(id)
      if !store.local {
        Task { @MainActor [weak view, weak coordinator] in
          await store.exchangePosition(id)
          guard let view, let coordinator, !coordinator.touched,
            let progress = store.progress(id), progress != coordinator.fraction else { return }
          coordinator.fraction = progress
          if !view.isLoading { coordinator.restore(view) }
        }
      }
      coordinator.observation = view.scrollView.observe(\.contentOffset, options: [.new]) {
        [weak coordinator, weak view] scroll, _ in
        MainActor.assumeIsolated {
          guard let coordinator else { return }
          guard scroll.isDragging || scroll.isDecelerating else { return }
          coordinator.restoreTask?.cancel()
          coordinator.touched = true
          coordinator.offset = nil
          coordinator.fraction = nil
          if passage?.view === view { passage?.block = nil }
          let height = scroll.contentSize.height - scroll.bounds.height + scroll.adjustedContentInset.bottom
          if height > 0 { coordinator.scrolled?(scroll.contentOffset.y / height) }
          coordinator.remember(scroll.contentOffset.y, key: positionKey) {
            if height > 0 { store.record(id, progress: $0 / height) }
          }
        }
      }
    }
    return view
  }

  // State-only changes must preserve scroll position.
  func updateUIView(_ view: WKWebView, context: Context) {
    context.coordinator.openURL = openURL
    context.coordinator.ready = ready
    context.coordinator.failed = failed
    context.coordinator.scrolled = scrolled
    context.coordinator.action = { key in
      if key == "timeline" { timeline?() }
      else if let match = related.first(where: { key == "related/\($0.id)" }) { select?(match.id) }
    }
    if offline.local && context.coordinator.images == nil {
      var images: [String: String] = [:]
      for address in [article.feed?.favicon, article.imageUrl] {
        guard let url = imageURL(address), let path = offline.cachedImage(url),
          let data = try? Data(contentsOf: path) else { continue }
        images[url.absoluteString] = "data:image/jpeg;base64," + data.base64EncodedString()
      }
      context.coordinator.images = images
    }
    let document = article.document(
      size: size, serif: serif, paper: paper, spacing: spacing, measure: measure,
      pad: width == .regular, cached: offline.local ? context.coordinator.images : nil,
      discovery: timeline != nil, related: related)
    view.isOpaque = false
    view.backgroundColor = UIColor(paper.background)
    guard context.coordinator.document != document else { return }
    if context.coordinator.document != nil && !context.coordinator.loadingDocument {
      context.coordinator.offset = view.scrollView.contentOffset
    }
    context.coordinator.restoreTask?.cancel()
    context.coordinator.document = document
    context.coordinator.loadingDocument = true
    readerLog.debug("Load document \(article.id, privacy: .private)")
    context.coordinator.navigation = view.loadHTMLString(document, baseURL: article.original)
  }

  final class Coordinator: NSObject, WKNavigationDelegate {
    var openURL: OpenURLAction?
    weak var passage: ReadingPassage?
    var failed: (() -> Void)?
    var navigation: WKNavigation?
    var sizeObservation: NSKeyValueObservation?
    var ready: (() -> Void)?
    var scrolled: ((Double) -> Void)?
    var action: ((String) -> Void)?
    var document: String?
    var images: [String: String]?
    var offset: CGPoint?
    var fraction: Double?
    var touched = false
    var observation: NSKeyValueObservation?
    var saveTask: Task<Void, Never>?
    var restoreTask: Task<Void, Never>?
    @MainActor func remember(_ y: CGFloat, key: String, save: @escaping @MainActor (CGFloat) -> Void) {
      saveTask?.cancel()
      saveTask = Task {
        do { try await Task.sleep(for: .milliseconds(200)) } catch { return }
        UserDefaults.standard.set(max(0, y), forKey: key)
        save(max(0, y))
        if let passage, passage.key == key, let view = passage.view, view.navigationDelegate === self, !loadingDocument {
          // Capture the block crossing the top edge and its relative offset.
          let script = """
            const blocks = document.querySelectorAll('article :is(p,li,h1,h2,h3,blockquote,pre,table,figure)');
            for (let i = 0; i < blocks.length; i++) {
              const r = blocks[i].getBoundingClientRect();
              if (r.height && r.bottom > 0) return [i, -r.top / r.height];
            }
            return [];
            """
          let value = try? await view.callAsyncJavaScript(
            script, arguments: [:], in: nil, contentWorld: .defaultClient)
          guard !Task.isCancelled, passage.view === view else { return }
          if let block = value as? [Double], block.count == 2, y > 0 {
            passage.block = .init(index: Int(block[0]), fraction: block[1])
          } else {
            passage.block = nil
          }
        }
      }
    }
    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
      guard navigation === self.navigation else { return }
      readerLog.debug("Document ready")
      restore(webView)
    }
    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
      failed?()
    }
    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
      if navigation === self.navigation { failed?() }
    }
    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
      if navigation === self.navigation { failed?() }
    }
    @MainActor func restore(_ webView: WKWebView) {
      let block = passage?.view === webView ? passage?.block : nil
      guard !webView.scrollView.isDragging, !webView.scrollView.isDecelerating,
        block != nil || offset != nil || fraction != nil else { return }
      restoreTask?.cancel()
      let target = offset ?? .zero
      let ratio = fraction
      // A restored session has no gesture-derived paragraph yet. Keep its progress
      // across subsequent size-class reloads until the reader scrolls.
      // WebKit can reset its scroll view after didFinish, before the first layout commits.
      restoreTask = Task { @MainActor [weak webView] in
        for attempt in 0..<20 {
          do { try await Task.sleep(for: .milliseconds(50)) } catch { return }
          guard let scroll = webView?.scrollView, !scroll.isDragging else { return }
          let limit =
            scroll.contentSize.height - scroll.bounds.height + scroll.adjustedContentInset.bottom
          var y = ratio.map { $0 * max(0, limit) } ?? target.y
          if let webView, let block, limit > 0 {
            let script = """
              const node = document.querySelectorAll('article :is(p,li,h1,h2,h3,blockquote,pre,table,figure)')[index];
              if (!node) return null;
              const r = node.getBoundingClientRect();
              return scrollY + r.top + r.height * part;
              """
            let value = try? await webView.callAsyncJavaScript(script,
              arguments: ["index": block.index, "part": block.fraction], in: nil, contentWorld: .defaultClient)
            guard !Task.isCancelled, !scroll.isDragging, !scroll.isDecelerating else { return }
            if let position = value as? Double { y = max(0, position) }
          }
          guard scroll.bounds.height > 0, (limit > 0 && limit >= y) || attempt == 19 else { continue }
          let restored = min(y, max(0, limit))
          if limit > 0, ratio == nil, block == nil {
            self.fraction = restored / limit
          }
          self.offset = nil
          scroll.setContentOffset(CGPoint(x: 0, y: restored), animated: false)
          return
        }
      }
    }
    var loadingDocument = false
    // A sheet may change size class before the first HTML load commits.
    // A superseded policy callback must not cancel the replacement document.
    func webView(_ webView: WKWebView, didCommit navigation: WKNavigation!) {
      guard navigation === self.navigation else { return }
      loadingDocument = false
      // Wait for the text to paint, independently of slow external images.
      Task { @MainActor [weak self, weak webView] in
        guard let webView else { return }
        let script = """
          if (document.readyState === 'loading')
            await new Promise(resolve => document.addEventListener('DOMContentLoaded', resolve, {once:true}));
          await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
          """
        _ = try? await webView.callAsyncJavaScript(script, arguments: [:], in: nil, contentWorld: .defaultClient)
        guard let self, navigation === self.navigation else { return }
        self.ready?()
        self.restore(webView)
      }
    }
    @MainActor func webView(
      _ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
      decisionHandler: @escaping @MainActor @Sendable (WKNavigationActionPolicy) -> Void
    ) {
      if action.navigationType == .linkActivated, let url = action.request.url, url.scheme == "rssmonster" {
        self.action?(String(url.absoluteString.dropFirst("rssmonster:".count)))
      }
      if action.navigationType == .linkActivated, let url = action.request.url,
        ["http", "https"].contains(url.scheme)
      {
        openURL?(url)
      }
      decisionHandler(
        action.navigationType == .other && action.targetFrame?.isMainFrame == true
          && loadingDocument ? .allow : .cancel)
    }
  }
}

private struct OriginalPage: UIViewControllerRepresentable, Identifiable {
  let url: URL
  nonisolated var id: URL { url }
  func makeUIViewController(context: Context) -> SFSafariViewController {
    SFSafariViewController(url: url)
  }
  func updateUIViewController(_ controller: SFSafariViewController, context: Context) {}
}

struct ArticleLinks: ViewModifier {
  @AppStorage("inAppLinks") private var inApp = false
  @State private var page: OriginalPage?

  func body(content: Content) -> some View {
    content.environment(
      \.openURL,
      OpenURLAction { url in
        guard inApp, ["https", "http"].contains(url.scheme), url.host != nil else {
          return .systemAction
        }
        page = OriginalPage(url: url)
        return .handled
      }
    ).sheet(item: $page) { $0.ignoresSafeArea() }
  }
}

// Keep the full body local to the open Reader so list refreshes cannot discard it.
struct OnlineReader: View {
  @EnvironmentObject private var offline: OfflineStore
  let api: API
  let article: Article
  let positionKey: String
  var passage: ReadingPassage?
  var intelligent = false
  var obscured = false
  var timeline: () -> Void = {}
  var open: (Article) -> Void = { _ in }
  @Environment(\.scenePhase) private var phase
  @AppStorage("paper") private var paper = Paper.system
  @AppStorage("measure") private var measure = 680.0
  @State private var related: [Suggestion] = []
  @State private var loaded = false
  @State private var sample = ReadingSample()
  @State private var lastInteraction = Date()
  @State private var engaged = false
  @State private var depth = 0.0
  @State private var unavailable = false
  @State private var renderFailed = false
  @State private var full: Article?
  @State private var failure: String?
  @State private var attempt = 0

  private var measuring: Bool {
    loaded && offline.personalize && phase == .active && !obscured
  }

  private func flush() {
    if sample.seconds > 0 { offline.observe(article.id, sample: sample) }
  }

  var body: some View {
    content
      .onAppear { readerLog.debug("Selected article \(article.id, privacy: .private)") }
      .alert("Article unavailable", isPresented: $unavailable) { Button("OK") {} }
      .task(id: intelligent && !offline.local) {
        guard intelligent && !offline.local else { related = []; return }
        do {
          try await Task.sleep(for: .milliseconds(650))
          let items = try await api.related(article.id)
          if !Task.isCancelled { related = Array(items.prefix(4)) }
        } catch { }
      }
      .task(id: measuring) {
        guard measuring else { return }
        lastInteraction = Date()
        while !Task.isCancelled {
          do { try await Task.sleep(for: .seconds(1)) } catch { return }
          guard measuring, Date().timeIntervalSince(lastInteraction) < 30 else { continue }
          sample.seconds += 1
          if engaged { sample.engaged += 1 }
          if sample.seconds.isMultiple(of: 10) { flush() }
        }
      }
      .onChange(of: measuring) {
        if !measuring { flush(); engaged = false }
        if !offline.personalize { sample = ReadingSample() }
      }
      .onDisappear { flush() }
  }

  @ViewBuilder private var content: some View {
    if renderFailed {
      ContentUnavailableView {
        Label("Couldn’t display article", systemImage: "doc")
      } actions: {
        Button("Retry") { renderFailed = false }
      }
    } else if let row = article.bodyDeferred == true ? (full ?? offline.article(article.id)) : article {
      Reader(article: row, positionKey: positionKey, passage: passage, failed: {
        loaded = false
        renderFailed = true
      }, related: offline.local ? [] : related,
        timeline: intelligent && !offline.local ? timeline : nil,
        select: { id in
          Task {
            if let picked = try? await api.detail(id) { open(picked) }
            else { unavailable = true }
          }
        }, ready: { loaded = true }, scrolled: { fraction in
          if measuring {
            lastInteraction = Date()
            depth = max(depth, fraction)
            engaged = depth >= 0.05
          }
        })
        .overlay {
          if !loaded {
            VStack(alignment: .leading, spacing: 12) {
              if let name = row.feed?.feedName { Text(name).font(.headline) }
              Text(row.headline).font(.largeTitle.bold()).lineLimit(4)
            }
            .frame(maxWidth: measure, alignment: .leading)
            .padding(.horizontal, 20).padding(.top, 10)
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
            .background(paper.background).allowsHitTesting(false).accessibilityHidden(true)
          }
        }
    } else if let failure {
      VStack {
        Text(failure)
        Button("Retry") {
          self.failure = nil
          attempt += 1
        }
      }
    } else {
      ProgressView("Loading article…").task(id: attempt) {
        do {
          guard let detail = try await api.detail(article.id), detail.bodyDeferred != true else {
            throw APIError.sync
          }
          guard !Task.isCancelled else { return }
          guard detail.id == article.id else { throw APIError.sync }
          readerLog.debug("Received article \(detail.id, privacy: .private)")
          full = detail
        } catch {
          if !Task.isCancelled { failure = error.localizedDescription }
        }
      }
    }
  }
}
