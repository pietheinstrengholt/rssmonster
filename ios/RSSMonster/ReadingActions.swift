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
  let range: ReadRange
  let ids: [Int]
  let id = UUID()
}

struct ReadingUndo: Identifiable {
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
  let opened: () -> Void
  var body: some View {
    Button("Open original", systemImage: "safari") {
      openURL(url) { accepted in if accepted { opened() } }
    }.keyboardShortcut("v", modifiers: [])
  }
}
