import SafariServices
import SwiftUI
import WebKit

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
    size: Double, serif: Bool, paper: Paper, spacing: Double, measure: Double, pad: Bool
  ) -> String {
    let html = [contentHtml, descriptionHtml].compactMap { $0 }.first { !$0.isEmpty }
    let fallback = escaped(text.isEmpty ? "No preview available." : text)
    func picture(_ address: String?, _ kind: String) -> String {
      guard let url = imageURL(address) else { return "" }
      let src = escaped(url.absoluteString).replacingOccurrences(of: "\"", with: "&quot;")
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
      <meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src https: data: \(localImages); style-src 'unsafe-inline'; form-action 'none'; base-uri 'none'">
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
      pre,table { display:block; overflow:auto; }
      a { color:light-dark(#a54100,#ffaf68); }
      </style></head>
      <body><header>\(picture(feed?.favicon, "icon"))\(escaped(feed?.feedName ?? ""))</header>
      <h1>\(escaped(headline))</h1>
      <time>\(publicationDate?.formatted(date: .long, time: .shortened) ?? "")</time>
      \(hero)
      <article>\(html ?? "<div style='white-space:pre-wrap'>\(fallback)</div>")</article></body></html>
      """
  }
}

struct Reader: UIViewRepresentable {
  let article: Article
  var positionKey: String?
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
    configuration.websiteDataStore = .nonPersistent()
    configuration.defaultWebpagePreferences.allowsContentJavaScript = false
    let view = WKWebView(frame: .zero, configuration: configuration)
    view.navigationDelegate = context.coordinator
    if let positionKey {
      let coordinator = context.coordinator
      let saved = UserDefaults.standard.double(forKey: positionKey)
      if saved > 0 { coordinator.offset = CGPoint(x: 0, y: saved) }
      coordinator.observation = view.scrollView.observe(\.contentOffset, options: [.new]) {
        [weak coordinator] scroll, _ in
        MainActor.assumeIsolated {
          guard let coordinator else { return }
          guard scroll.isDragging || scroll.isDecelerating else { return }
          coordinator.restoreTask?.cancel()
          coordinator.remember(scroll.contentOffset.y, key: positionKey)
        }
      }
    }
    return view
  }

  // State-only changes must preserve scroll position.
  func updateUIView(_ view: WKWebView, context: Context) {
    context.coordinator.openURL = openURL
    let document = article.document(
      size: size, serif: serif, paper: paper, spacing: spacing, measure: measure,
      pad: width == .regular)
    view.isOpaque = false
    view.backgroundColor = UIColor(paper.background)
    guard context.coordinator.document != document else { return }
    if context.coordinator.document != nil && !view.isLoading {
      context.coordinator.offset = view.scrollView.contentOffset
    }
    context.coordinator.restoreTask?.cancel()
    context.coordinator.document = document
    context.coordinator.loadingDocument = true
    view.loadHTMLString(document, baseURL: article.original)
  }

  final class Coordinator: NSObject, WKNavigationDelegate {
    var openURL: OpenURLAction?
    var document: String?
    var offset: CGPoint?
    var observation: NSKeyValueObservation?
    var saveTask: Task<Void, Never>?
    var restoreTask: Task<Void, Never>?
    @MainActor func remember(_ y: CGFloat, key: String) {
      saveTask?.cancel()
      saveTask = Task {
        do { try await Task.sleep(for: .milliseconds(200)) } catch { return }
        UserDefaults.standard.set(max(0, y), forKey: key)
      }
    }
    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
      guard let target = offset else { return }
      offset = nil
      // WebKit can reset its scroll view after didFinish, before the first layout commits.
      restoreTask = Task { @MainActor [weak webView] in
        for attempt in 0..<20 {
          do { try await Task.sleep(for: .milliseconds(50)) } catch { return }
          guard let scroll = webView?.scrollView, !scroll.isDragging else { return }
          let limit =
            scroll.contentSize.height - scroll.bounds.height + scroll.adjustedContentInset.bottom
          guard scroll.bounds.height > 0, limit >= target.y || attempt == 19 else { continue }
          scroll.setContentOffset(CGPoint(x: 0, y: min(target.y, max(0, limit))), animated: false)
          return
        }
      }
    }
    var loadingDocument = false
    // A sheet may change size class before the first HTML load commits.
    // A superseded policy callback must not cancel the replacement document.
    func webView(_ webView: WKWebView, didCommit navigation: WKNavigation!) {
      loadingDocument = false
    }
    @MainActor func webView(
      _ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
      decisionHandler: @escaping @MainActor @Sendable (WKNavigationActionPolicy) -> Void
    ) {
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
  let api: API
  let article: Article
  let positionKey: String
  @State private var full: Article?
  @State private var failure: String?
  @State private var attempt = 0

  var body: some View {
    if article.bodyDeferred != true {
      Reader(article: article, positionKey: positionKey)
    } else if let full {
      Reader(article: full, positionKey: positionKey)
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
          full = detail
        } catch {
          if !Task.isCancelled { failure = error.localizedDescription }
        }
      }
    }
  }
}
