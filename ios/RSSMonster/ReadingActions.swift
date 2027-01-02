import SwiftUI

enum ReadRange: String, CaseIterable {
  case all = "Mark all as read"
  case above = "Mark above as read"
  case below = "Mark below as read"
  case older = "Mark older as read"

  func targets(in articles: [Article], relativeTo anchor: Article?) -> [Int] {
    let index = articles.firstIndex { $0.id == anchor?.id }
    return articles.enumerated().compactMap { offset, article in
      guard article.status == "unread" else { return nil }
      switch self {
      case .all: return article.id
      case .above: return index.map { offset < $0 } == true ? article.id : nil
      case .below: return index.map { offset > $0 } == true ? article.id : nil
      case .older:
        guard let date = article.publicationDate, let reference = anchor?.publicationDate,
          date < reference
        else { return nil }
        return article.id
      }
    }
  }
}

struct ReadRequest: Identifiable {
  let range: ReadRange?
  let scope: String
  let rowCount: Int
  let ids: [Int]
  let expandEvents: Bool
  let id = UUID()

  var message: String {
    let action = range?.rawValue ?? "Mark selection as read"
    let context = "\(action) in \(scope)"
    guard !ids.isEmpty else { return "\(context)\n\nNo unread articles in this range." }
    let rows = rowCount == 1 ? "1 unread row" : "\(rowCount.formatted()) unread rows"
    if expandEvents {
      return "\(context)\n\n\(rows), plus any other unread articles in the same events. Your server can’t preview the total."
    }
    let count = ids.count == 1 ? "1 article" : "\(ids.count.formatted()) articles"
    if ids.count > rowCount {
      let extra = ids.count - rowCount
      let related = extra == 1 ? "1 more article" : "\(extra.formatted()) more articles"
      return "\(context)\n\n\(count) in total. This includes \(rows) and \(related) from the same events."
    }
    return "\(context)\n\n\(count) will be marked as read."
  }
}

struct ReadingUndo: Identifiable {
  let expires = Date().addingTimeInterval(7)
  let automatic: Bool
  let action: ArticleAction
  let ids: [Int]
  let id = UUID()
}

struct SelectionBar: View {
  let count: Int
  let apply: (ArticleAction) -> Void
  var body: some View {
    HStack {
      Text("\(count) selected").font(.subheadline.bold()).monospacedDigit()
      Spacer()
      Group {
        Menu {
          Button("Mark read", systemImage: "checkmark.circle") { apply(.read(true)) }
          Button("Mark unread", systemImage: "circle") { apply(.read(false)) }
        } label: {
          Label("Read status", systemImage: "checkmark.circle").padding(10)
        }
        Menu {
          Button("Save", systemImage: "bookmark") { apply(.save(true)) }
          Button("Unsave", systemImage: "bookmark.slash") { apply(.save(false)) }
        } label: {
          Label("Bookmarks", systemImage: "bookmark").padding(10)
        }
      }.labelStyle(.iconOnly).disabled(count == 0)
    }.padding(.horizontal).frame(minHeight: 50).background(.bar)
  }
}

struct OriginalButton: View {
  @Environment(\.openURL) private var openURL
  let url: URL
  let editing: Bool
  let opened: () -> Void
  var body: some View {
    Button("Open original", systemImage: "safari") {
      openURL(url) { accepted in if accepted { opened() } }
    }.keyboardShortcut(editing ? nil : KeyboardShortcut("v", modifiers: []))
  }
}
