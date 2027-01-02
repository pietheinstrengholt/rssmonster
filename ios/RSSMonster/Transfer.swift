import SwiftUI
import UniformTypeIdentifiers

enum TransferAction: String, Identifiable, CaseIterable {
  case upload = "Import OPML"
  case download = "Export OPML"
  var id: Self { self }
  var icon: String { self == .upload ? "square.and.arrow.down" : "square.and.arrow.up" }
}

private struct OPMLDocument: FileDocument {
  static let type = UTType(filenameExtension: "opml") ?? .xml
  static var readableContentTypes: [UTType] { [type, .xml] }
  var data: Data
  init(_ data: Data) { self.data = data }
  init(configuration: ReadConfiguration) throws {
    guard let bytes = configuration.file.regularFileContents else {
      throw CocoaError(.fileReadCorruptFile)
    }
    data = bytes
  }
  func fileWrapper(configuration: WriteConfiguration) throws -> FileWrapper {
    FileWrapper(regularFileWithContents: data)
  }
}

struct TransferSheet: View {
  let store: ManagementStore
  let action: TransferAction
  @Environment(\.dismiss) private var dismiss
  @State private var choosing = false
  @State private var saving = false
  @State private var document: OPMLDocument?
  @State private var fileURL: URL?
  @State private var preview: TransferPreview?
  @State private var filename = "Subscriptions.opml"
  @State private var failure: String?
  @State private var loading = false
  @State private var importing = false
  @State private var previewTask: Task<Void, Never>?
  var body: some View {
    NavigationStack {
      List {
        if loading {
          ProgressView(importing ? "Importing feeds…" : "Preparing \(filename)…")
        } else if action == .upload {
          if let preview {
            review(preview)
          } else {
            Button("Choose OPML File", systemImage: "folder") { choosing = true }
            PasteButton(payloadType: String.self) { strings in
              guard let text = strings.first,
                text.range(of: #"<opml(?:\s|>)"#, options: .regularExpression) != nil
              else {
                failure = "Paste an OPML document, including the opening and closing tags."
                return
              }
              prepare(Data(text.utf8))
            }
            Text(
              "Choose a file up to 1 MB or paste OPML text. Review subscriptions before importing."
            ).font(.footnote).foregroundStyle(.secondary)
          }
        } else if let document, let fileURL {
          Section {
            VStack(spacing: 16) {
              Image(systemName: "doc.text").font(.system(size: 72)).foregroundStyle(Color.readerAction)
              Text("RSSMonster.opml").font(.title2.bold())
              Text("\(store.feeds.count) feeds in \(store.categories.count) categories")
              Text("Includes Feed URLs and Categories. Check for private links before sharing.")
                .foregroundStyle(.secondary)
            }.multilineTextAlignment(.center).frame(maxWidth: .infinity).padding(.vertical, 24)
          }
          Button("Save to Files", systemImage: "folder") { saving = true }
          ShareLink(item: fileURL) { Label("Share…", systemImage: "square.and.arrow.up") }
            .fileExporter(
              isPresented: $saving, document: document, contentType: OPMLDocument.type,
              defaultFilename: "RSSMonster.opml"
            ) { result in
              do {
                _ = try result.get()
                dismiss()
              } catch { failure = error.localizedDescription }
            }
        }
        if let failure { Text(failure).foregroundStyle(.red) }
      }
      .navigationTitle(action.rawValue).navigationBarTitleDisplayMode(.inline)
      .toolbar {
        ToolbarItem(placement: .cancellationAction) {
          Button("Cancel") { dismiss() }.disabled(importing)
        }
      }
      .fileImporter(isPresented: $choosing, allowedContentTypes: OPMLDocument.readableContentTypes)
      { result in
        do {
          let url = try result.get()
          let scoped = url.startAccessingSecurityScopedResource()
          defer { if scoped { url.stopAccessingSecurityScopedResource() } }
          let file = try FileHandle(forReadingFrom: url)
          defer { try? file.close() }
          filename = url.lastPathComponent
          prepare(try file.read(upToCount: 1024 * 1024 + 1) ?? Data())
        } catch { failure = error.localizedDescription }
      }
    }.interactiveDismissDisabled(importing)
      .task {
        guard action == .download else { return }
        loading = true
        defer { loading = false }
        do {
          let data = try await store.api.managementData("opml/export")
          try Task.checkCancellation()
          let dir = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString)
          try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
          let url = dir.appending(path: "RSSMonster.opml")
          try data.write(to: url, options: [.atomic, .completeFileProtection])
          fileURL = url
          document = OPMLDocument(data)
        } catch { failure = error.localizedDescription }
      }
      .onDisappear {
        previewTask?.cancel()
        if let fileURL {
          try? FileManager.default.removeItem(at: fileURL.deletingLastPathComponent())
        }
      }
  }
  private func prepare(_ data: Data) {
    failure = nil
    loading = true
    previewTask = Task {
      defer { loading = false }
      do { preview = try await store.api.previewOPML(data) } catch APIError.response(400) {
        failure = "Could not preview this file. Check the OPML and try again."
      } catch { failure = error.localizedDescription }
    }
  }
  @ViewBuilder private func review(_ list: TransferPreview) -> some View {
    let rows = list.subscriptions
    let duplicates = rows.filter(\.duplicate).count
    let selected = rows.filter(\.selectedForImport).count
    let groups = Dictionary(grouping: rows.indices, by: { rows[$0].categoryName ?? "Default" })
    HStack {
      Image(systemName: "doc").font(.largeTitle)
      VStack(alignment: .leading) {
        Text(filename).font(.headline)
        Text("\(selected) selected · \(duplicates) \(duplicates == 1 ? "duplicate" : "duplicates")")
          .foregroundStyle(
            .secondary)
      }
    }
    ForEach(groups.keys.sorted(), id: \.self) { category in
      Section(category) {
        ForEach(groups[category] ?? [], id: \.self) { index in
          let entry = rows[index]
          Button {
            preview?.subscriptions[index].selectedForImport.toggle()
          } label: {
            HStack {
              Image(
                systemName: entry.selectedForImport || entry.duplicate
                  ? "checkmark.circle.fill" : "circle")
              VStack(alignment: .leading) {
                Text(entry.title ?? entry.inputUrl).foregroundStyle(Color.primary)
                if let host = URL(string: entry.inputUrl)?.host {
                  Text(host).font(.caption).foregroundStyle(Color.secondary)
                }
                if entry.duplicate {
                  Text(entry.alreadySubscribed ? "Already subscribed" : "Duplicate in file").font(
                    .caption)
                } else if entry.connectionStatus != "available" {
                  Text(
                    entry.connectionStatus?.replacingOccurrences(of: "_", with: " ").capitalized
                      ?? "Not checked"
                  ).font(.caption)
                }
              }
            }
          }.disabled(entry.duplicate)
        }
      }
    }
    Button {
      importing = true
      loading = true
      failure = nil
      Task {
        defer {
          importing = false
          loading = false
        }
        do {
          let result = try await store.api.importOPML(list)
          store.changed = true
          dismiss()
          store.run {
            try await store.reload()
            store.notice =
              "Imported \(result.feedsCreated) · Skipped \(rows.count-selected+result.feedsExisting) · Failed \(result.feedsFailed)"
          }
        } catch { failure = error.localizedDescription }
      }
    } label: {
      Text(selected == 1 ? "Import 1 Feed" : "Import \(selected) Feeds").fontWeight(.semibold)
        .frame(maxWidth: .infinity)
    }
    .buttonStyle(.borderedProminent).controlSize(.large).disabled(selected == 0).listRowBackground(
      Color.clear)
  }
}
