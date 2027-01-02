import SwiftUI

struct SyncPreferences: View {
  let api: API
  @EnvironmentObject private var store: OfflineStore
  @State private var removing = false
  @State private var snapshot: URLResourceValues?

  var body: some View {
    Form {
      Section {
        HStack(spacing: 14) {
          Image(systemName: store.local ? "icloud.slash" : "arrow.triangle.2.circlepath.icloud")
            .font(.title).foregroundStyle(Color.readerAction).frame(width: 50, height: 50)
            .background(.orange.opacity(0.12), in: RoundedRectangle(cornerRadius: 14))
          VStack(alignment: .leading, spacing: 4) {
            Text(store.local ? "Offline" : store.running ? "Syncing…" : "On this device").font(.headline)
            Text("\(store.count) articles · \(store.pending) pending").font(.subheadline)
              .foregroundStyle(.secondary)
          }
          Spacer()
          if store.running { ProgressView() }
        }
        if let date = store.lastSync {
          LabeledContent("Last sync") { Text(date, style: .relative) }
        }
        Button {
          Task { await store.sync() }
        } label: { Label("Sync Now", systemImage: "arrow.triangle.2.circlepath") }
        .disabled(store.running || store.manual)
        if let message = store.message { Text(message).font(.footnote).foregroundStyle(.secondary) }
      }
      Section {
        Toggle("Work offline", systemImage: "airplane", isOn: Binding(
          get: { store.manual }, set: { store.setManual($0) }))
        Toggle("Background refresh", systemImage: "clock.arrow.circlepath", isOn: $store.options.background)
        Toggle("Wi-Fi downloads only", systemImage: "wifi", isOn: $store.options.wifiOnly)
      } footer: {
        Text("Offline, browse downloaded articles by date. Read and save changes sync when you reconnect.")
      }
      Section("Downloads") {
        Toggle("Automatic downloads", isOn: $store.options.automatic)
        Picker("Recent articles", selection: $store.options.limit) {
          ForEach([0, 100, 250, 500, 1000], id: \.self) { Text($0.formatted()) }
        }
        Picker("Keep for", selection: $store.options.days) {
          ForEach([1, 7, 14, 30, 90], id: \.self) { days in Text(days == 1 ? "1 day" : "\(days) days") }
        }
        Toggle("Include Saved", isOn: $store.options.saved)
        Toggle("Thumbnails & feed icons", isOn: $store.options.images)
      }
      Section("Storage") {
        Picker("Download limit", selection: $store.options.megabytes) {
          ForEach([64, 128, 256, 512, 1024], id: \.self) { Text("\($0) MB") }
        }
        let total = store.articleBytes + store.imageBytes
        ProgressView(value: min(1, Double(total) / Double(store.options.megabytes * 1_000_000)))
        LabeledContent("Articles", value: bytes(store.articleBytes))
        LabeledContent("Images", value: bytes(store.imageBytes))
        Button("Clear image cache") { store.clearImages() }.disabled(store.running)
        Button("Remove downloads", role: .destructive) { removing = true }
          .disabled(store.running || store.pending != 0 || store.count == 0)
      }
      Section("Sync details") {
        LabeledContent("Downloaded this sync", value: store.changed.formatted())
        LabeledContent("Pending changes", value: store.pending.formatted())
        LabeledContent("Unavailable articles", value: store.conflicts.formatted())
      }
      Section {
        NavigationLink("Saved snapshot") { OfflineReading(api: api) }
      } footer: {
        VStack(alignment: .leading, spacing: 4) {
          Text("Read-only copy of up to 20 Saved articles. Update manually. Removing it keeps your downloads and pending edits.")
          if let date = snapshot?.contentModificationDate, let size = snapshot?.fileSize {
            Text("\(bytes(size)) · Updated \(date.formatted())")
          } else {
            Text("No snapshot on this device")
          }
        }
      }
    }
    .onAppear {
      snapshot = try? api.offlineURL.resourceValues(forKeys: [.fileSizeKey, .contentModificationDateKey])
    }
    .navigationTitle("Sync & Offline").navigationBarTitleDisplayMode(.inline)
    .confirmationDialog("Remove downloaded articles and images from this device?", isPresented: $removing) {
      Button("Remove downloads", role: .destructive) { store.clearDownloads() }
    }
  }

  private func bytes(_ size: Int) -> String {
    ByteCountFormatter.string(fromByteCount: Int64(size), countStyle: .file)
  }
}
