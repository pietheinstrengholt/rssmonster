import SwiftUI

func imageURL(_ address: String?) -> URL? {
  guard let address, let url = URL(string: address), let host = url.host,
    url.scheme == "https" || (url.scheme == "http" && ["127.0.0.1", "localhost"].contains(host))
  else { return nil }
  return url
}

private struct StoredImage<Content: View>: View {
  let url: URL?
  @ViewBuilder let content: (AsyncImagePhase) -> Content
  @EnvironmentObject private var offline: OfflineStore

  var body: some View {
    if let url, let path = offline.cachedImage(url), let image = UIImage(contentsOfFile: path.path) {
      content(.success(Image(uiImage: image)))
    } else if offline.local {
      content(.failure(URLError(.notConnectedToInternet)))
    } else {
      AsyncImage(url: url, content: content)
    }
  }
}

struct FeedIcon: View {
  let address: String?
  let size: CGFloat
  var crop = false

  var body: some View {
    StoredImage(url: imageURL(address)) { phase in
      if let image = phase.image {
        image.resizable().aspectRatio(contentMode: crop ? .fill : .fit)
      } else {
        Image(systemName: "dot.radiowaves.up.forward").resizable().scaledToFit().foregroundStyle(
          .orange)
      }
    }
    .frame(width: size, height: size)
    .clipShape(RoundedRectangle(cornerRadius: size / 5))
    .accessibilityHidden(true)
  }
}

struct ArticleRow: View {
  let article: Article
  var singleFeed = false
  var search = ""
  var showDate = false
  var showQuality = false
  var showDeveloping = false
  @AppStorage("previewMode") private var previewMode = "Excerpt"
  @AppStorage("compact") private var compact = false
  @AppStorage("previewLines") private var lines = 2
  @AppStorage("icons") private var icons = true
  @AppStorage("thumbnails") private var thumbnails = true
  @AppStorage("dots") private var dots = true
  @AppStorage("byDate") private var byDate = true
  @Environment(\.horizontalSizeClass) private var width
  @Environment(\.dynamicTypeSize) private var typeSize

  private var headline: AttributedString {
    var text = AttributedString(article.headline)
    if !search.isEmpty, let range = text.range(of: search, options: .caseInsensitive) {
      text[range].backgroundColor = Color.yellow.opacity(0.45)
    }
    return text
  }

  private var featured: Bool { !compact && (singleFeed || !search.isEmpty) }

  @ViewBuilder private var thumbnail: some View {
    if thumbnails, !typeSize.isAccessibilitySize, let url = imageURL(article.imageUrl) {
      let size: CGFloat = featured ? (width == .regular ? 98 : 118) : (compact ? 62 : 82)
      StoredImage(url: url) { phase in
        if let image = phase.image {
          image.resizable().scaledToFill().frame(width: size, height: size)
            .clipShape(RoundedRectangle(cornerRadius: featured ? 13 : 9))
        } else {
          RoundedRectangle(cornerRadius: featured ? 13 : 9).fill(.quaternary)
            .frame(width: size, height: size)
            .overlay {
              if case .failure = phase {
                Image(systemName: "photo").font(.title2).foregroundStyle(.secondary)
              }
            }
        }
      }.accessibilityHidden(true)
    }
  }

  var body: some View {
    let unread = article.status == "unread"
    HStack(alignment: .top, spacing: featured ? 13 : 9) {
      if featured { thumbnail }
      if !featured {
        VStack(spacing: 5) {
          if article.savedInd == 1 { Image(systemName: "bookmark.fill").font(.subheadline) }
          if unread && dots { Circle().frame(width: 9, height: 9) }
        }.frame(width: 12).foregroundStyle(Color.readerAction).padding(.top, article.savedInd == 1 ? 2 : 21)
      }
      VStack(alignment: .leading, spacing: compact ? 4 : 5) {
        HStack(spacing: 5) {
          if featured && unread && dots { Circle().fill(.orange).frame(width: 8, height: 8) }
          if !singleFeed, let source = article.feed {
            if icons { FeedIcon(address: source.favicon, size: 17) }
            Text(source.feedName).lineLimit(1)
            Spacer(minLength: 2)
          }
          if (article.openedOriginalCount ?? 0) > 0 {
            Image(systemName: "safari").accessibilityLabel("Original opened")
          }
          if let date = article.publicationDate {
            Text(
              date.formatted(
                date: (byDate && !showDate && search.isEmpty)
                  || Calendar.current.isDateInToday(date)
                  ? .omitted : .abbreviated,
                time: .shortened)
            )
            .lineLimit(1).minimumScaleFactor(0.8).layoutPriority(1)
          }
          if featured && article.savedInd == 1 {
            Image(systemName: "bookmark.fill").foregroundStyle(Color.readerAction)
          }
        }.font(.footnote).foregroundStyle(.primary.opacity(0.74))
        if showDeveloping && article.developing {
          Label("Developing", systemImage: "arrow.up.right").font(.caption.bold()).foregroundStyle(
            Color.readerAction)
        }
        Text(headline).font(.body.weight(unread ? .bold : .medium))
        if showQuality {
          HStack(spacing: 8) {
            if let quality = article.quality,
              !["failed", "pending", "processing"].contains(
                article.aiAnalysisStatus?.lowercased() ?? "")
            {
              Text("Quality \(Int((quality*100).rounded()))")
            }
            if let trust = article.feed?.feedTrust {
              Label("Trust \(Int((trust*100).rounded()))", systemImage: "checkmark.shield")
                .labelStyle(.titleAndIcon)
            }
          }.font(.caption.weight(.semibold)).foregroundStyle(.secondary)
        }
        if !compact && lines > 0 && previewMode != "Headlines" {
          if article.analysisReady, let points = article.contentSummaryBullets, !points.isEmpty,
            previewMode == "Key points" || previewMode == "Summary" {
            Label("AI summary", systemImage: "sparkles").font(.caption).foregroundStyle(.secondary)
            if previewMode == "Key points" {
              ForEach(Array(points.prefix(lines).enumerated()), id: \.offset) { _, point in
                Text("• " + point).font(.subheadline).lineLimit(2)
              }
            } else {
              Text(points.joined(separator: " ")).font(.subheadline).lineLimit(lines)
            }
          } else if !article.text.isEmpty {
            Text(String(article.text.prefix(220))).font(.subheadline)
              .foregroundStyle(.primary.opacity(0.72)).lineLimit(lines)
          }
        }
      }.frame(maxWidth: .infinity, alignment: .leading)
      if !featured { thumbnail }
    }.padding(.vertical, compact ? 3 : 7)
  }
}
