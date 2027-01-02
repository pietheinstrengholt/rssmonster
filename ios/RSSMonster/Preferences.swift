import SwiftUI

struct ListOptions: View {
  @State var sample: Article?
  let api: API
  @AppStorage("previewMode") private var previewMode = "Excerpt"
  @AppStorage("compact") private var compact = false
  @AppStorage("previewLines") private var lines = 2
  @AppStorage("icons") private var icons = true
  @AppStorage("thumbnails") private var thumbnails = true
  @AppStorage("dots") private var dots = true
  @AppStorage("byDate") private var byDate = true

  var body: some View {
    Form {
      if let sample { ArticleRow(article: sample) }
      Section("Density") {
        Picker("Density", selection: $compact) {
          Text("Compact").tag(true)
          Text("Comfortable").tag(false)
        }.pickerStyle(.segmented)
        Picker("Preview", selection: $previewMode) {
          ForEach(["Headlines", "Excerpt", "Summary", "Key points"], id: \.self) { Text($0) }
        }.disabled(compact)
        Stepper("Preview lines: \(lines)", value: $lines, in: 0...4).disabled(compact)
      }
      Section {
        Toggle("Thumbnails", systemImage: "photo", isOn: $thumbnails)
        Toggle("Feed icons", systemImage: "app", isOn: $icons)
      }
      Section {
        Toggle("Group by date", systemImage: "calendar", isOn: $byDate)
        Toggle("Show unread dots", systemImage: "circle.fill", isOn: $dots)
      }
    }.task {
      if sample == nil {
        sample = try? await api.articles(in: .all, cursor: nil, filter: ArticleFilter(), since: nil)
          .articles.first
      }
    }.navigationTitle("Article List").navigationBarTitleDisplayMode(.inline)
  }
}

struct FilterSheet: View {
  @Environment(\.dismiss) private var dismiss
  @State var draft: ArticleFilter
  let intelligent: Bool
  let canFilterUnread: Bool
  let unread: Bool
  let api: API
  let apply: (ArticleFilter) -> Void
  @State private var trusted: Bool?
  @State private var initial: Bool?
  @State private var saving = false
  @State private var error: String?

  var body: some View {
    NavigationStack {
      Form {
        if canFilterUnread { Toggle("Unread only", systemImage: "circle", isOn: $draft.unreadOnly) }
        Section("Sort by") {
          ForEach(ArticleOrder.allCases.filter { intelligent || !$0.ranked }, id: \.self) { order in
            Button {
              draft.style.order = order
            } label: {
              HStack {
                Label(order.label, systemImage: order.symbol).foregroundStyle(.primary)
                Spacer()
                if draft.style.order == order {
                  Image(systemName: "checkmark").bold().foregroundStyle(Color.readerAction)
                }
              }.contentShape(Rectangle())
            }.buttonStyle(.plain).accessibilityLabel(order.label)
              .accessibilityAddTraits(draft.style.order == order ? .isSelected : [])
          }
        }
        if intelligent {
          Section("Group by") {
            Picker("Grouping", selection: $draft.style.events) {
              Text("All articles").tag(false)
              Text("Events").tag(true)
            }.pickerStyle(.segmented)
            if draft.style.events {
              Toggle(
                "Include developing coverage", systemImage: "arrow.up.right",
                isOn: $draft.style.developing)
            }
          }
        }
        Section("Date range") {
          Picker("Date range", selection: $draft.hours) {
            Text("12h").tag(12)
            Text("1d").tag(24)
            Text("2d").tag(48)
            Text("7d").tag(168)
            Text("All").tag(0)
          }.pickerStyle(.segmented)
        }
        if intelligent, let quality = Binding($draft.quality) {
          Section("Quality") {
            NavigationLink {
              QualityOptions(quality: quality)
            } label: {
              LabeledContent(
                "Quality filters",
                value: quality.wrappedValue.overall > 0
                  ? "≥ \(quality.wrappedValue.overall)"
                  : quality.wrappedValue == QualityFilters() ? "Any" : "Custom")
            }
          }
        }
        if intelligent && (unread || draft.unreadOnly) && !draft.style.order.ranked,
          let binding = Binding($trusted)
        {
          Section {
            Toggle("Prioritize trusted feeds", systemImage: "checkmark.shield", isOn: binding)
          } footer: {
            Text("Applies to chronological Unread lists across your account.")
          }
        }
        Button {
          draft = ArticleFilter(
            field: draft.field, search: draft.search, style: ReadingStyle(),
            quality: intelligent ? QualityFilters() : nil)
        } label: {
          Text("Reset filters").frame(maxWidth: .infinity)
        }
        if let error { Text(error).foregroundStyle(.red) }
      }.listSectionSpacing(.compact).navigationTitle("Filter & Sort").navigationBarTitleDisplayMode(
        .inline
      )
      .toolbar {
        ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
        ToolbarItem(placement: .confirmationAction) {
          Button("Done") {
            Task {
              saving = true
              defer { saving = false }
              do {
                if trusted != initial { _ = try await api.trustedFirst(trusted) }
                apply(draft)
                dismiss()
              } catch { self.error = error.localizedDescription }
            }
          }
        }
      }.disabled(saving).interactiveDismissDisabled(saving)
      .task {
        guard intelligent && (unread || canFilterUnread) else { return }
        do {
          initial = try await api.trustedFirst()
          trusted = initial
        } catch { self.error = error.localizedDescription }
      }
    }.tint(.readerAction).presentationBackground(Color(uiColor: .systemGroupedBackground))
      .presentationDetents(intelligent ? [.large] : [.height(canFilterUnread ? 510 : 420), .large])
  }
}

private struct QualityOptions: View {
  @Binding var quality: QualityFilters

  var body: some View {
    Form {
      Section {
        threshold("Overall quality", $quality.overall)
      } footer: {
        Text(
          "Minimum article quality, independent of source trust. Articles awaiting analysis may still appear."
        )
      }
      Section("Advanced") {
        threshold("Writing quality", $quality.writing)
        threshold("Neutral tone", $quality.tone)
        threshold("Ad-free content", $quality.adFree)
      }
      Button("Clear thresholds") { quality = QualityFilters() }
    }.navigationTitle("Quality filters").navigationBarTitleDisplayMode(.inline)
  }
  private func threshold(_ name: String, _ value: Binding<Int>) -> some View {
    VStack {
      LabeledContent(name, value: value.wrappedValue == 0 ? "Any" : "\(value.wrappedValue) / 100")
      Slider(
        value: Binding(get: { Double(value.wrappedValue) }, set: { value.wrappedValue = Int($0) }),
        in: 0...100, step: 1
      )
      .accessibilityLabel(name)
    }.padding(.vertical, 4)
  }
}

enum Paper: String, CaseIterable {
  case system, light, sepia, dark
  var background: Color {
    switch self {
    case .system: Color(uiColor: .systemBackground)
    case .light: .white
    case .dark: Color(red: 0.045, green: 0.05, blue: 0.08)
    case .sepia: Color(red: 1, green: 0.958, blue: 0.89)
    }
  }
}

struct Appearance: View {
  @Environment(\.dynamicTypeSize) private var typeSize
  @AppStorage("readerSize") private var size = 19.0
  @AppStorage("serif") private var serif = true
  @AppStorage("spacing") private var spacing = 1.55
  @AppStorage("measure") private var measure = 680.0
  @AppStorage("paper") private var paper = Paper.system
  let showWidth: Bool
  @Environment(\.dismiss) private var dismiss

  var body: some View {
    ScrollView {
      VStack(alignment: .leading, spacing: 16) {
        HStack {
          if !showWidth { Spacer() }
          Text("Appearance").font(.title2.bold())
          Spacer()
          Button("Done", systemImage: "checkmark.circle.fill") { dismiss() }
            .labelStyle(.iconOnly).font(.title).buttonStyle(.plain).foregroundStyle(Color.readerAction)
        }
        Text("Text size").font(.subheadline)
        HStack {
          Text("A").font(.caption)
          Slider(value: $size, in: 15...30, step: 1).accessibilityLabel("Text size")
          Text("A").font(.title)
        }
        Picker("Typeface", selection: $serif) {
          Text("Serif").tag(true)
          Text("Sans Serif").tag(false)
        }.pickerStyle(.segmented)
        LazyVGrid(columns: Array(repeating: GridItem(.flexible()), count: typeSize.isAccessibilitySize ? 2 : 4)) {
          ForEach(Paper.allCases, id: \.self) { theme in
            Button {
              paper = theme
            } label: {
              VStack {
                Circle().fill(theme.background).frame(width: 42, height: 42)
                  .overlay {
                    if theme == .system { Image(systemName: "circle.lefthalf.filled").font(.title) }
                  }
                  .overlay(Circle().stroke(.gray.opacity(0.35)))
                  .padding(3).overlay(
                    Circle().stroke(paper == theme ? Color.readerAction : .clear, lineWidth: 2))
                Text(theme.rawValue.capitalized).font(.footnote).fixedSize(horizontal: false, vertical: true)
              }.frame(maxWidth: .infinity)
            }.buttonStyle(.plain).accessibilityAddTraits(paper == theme ? .isSelected : [])
          }
        }
        Text("Line spacing").font(.subheadline)
        Picker("Line spacing", selection: $spacing) {
          Text("Tight").tag(1.3)
          Text("Normal").tag(1.55)
          Text("Relaxed").tag(1.8)
        }.pickerStyle(.segmented)
        if showWidth {
          Text("Reading width").font(.subheadline)
          Slider(value: $measure, in: 480...860, step: 20).accessibilityLabel("Reading width")
        }
      }.padding(22)
    }.tint(.readerAction).background(Color(uiColor: .systemBackground).ignoresSafeArea())
      .presentationDragIndicator(.visible).presentationDetents([.medium, .large])
  }
}

struct AddFeed: View {
  @FocusState private var editingURL: Bool
  private let addressHint = "Enter a full address, such as https://example.com/feed.xml."
  @State var categories: [Category]
  let createCategory: (String) async throws -> Int
  let save: (String, Int?) async throws -> Void
  @Environment(\.dismiss) private var dismiss
  @State private var address = ""
  @State private var creating = false
  @State private var name = ""
  private var trimmedName: String { name.trimmingCharacters(in: .whitespacesAndNewlines) }
  private var trimmedURL: String { address.trimmingCharacters(in: .whitespacesAndNewlines) }
  private var validURL: Bool {
    guard let url = URL(string: trimmedURL), let host = url.host, !host.isEmpty else {
      return false
    }
    return ["http", "https"].contains(url.scheme?.lowercased() ?? "")
  }
  private var duplicate: Bool {
    !trimmedName.isEmpty
      && categories.contains {
        $0.name.localizedCaseInsensitiveCompare(trimmedName) == .orderedSame
      }
  }
  @State private var category: Int?
  @State private var saving = false
  @State private var failure: String?
  var body: some View {
    NavigationStack {
      Form {
        TextField("Feed URL", text: $address).keyboardType(.URL).textInputAutocapitalization(.never)
          .autocorrectionDisabled().focused($editingURL)
          .accessibilityHint(validURL ? "" : addressHint)
        if !editingURL && !trimmedURL.isEmpty && !validURL {
          Text(addressHint).font(.footnote).foregroundStyle(.secondary)
        }
        Picker("Category", selection: $category) {
          Text("Default").tag(Int?.none)
          ForEach(categories) { Text($0.name).tag(Optional($0.id)) }
        }
        if creating {
          Section {
            TextField("Category name", text: $name)
            Button("Create Category") {
              let title = trimmedName
              saving = true
              failure = nil
              Task {
                defer { saving = false }
                do {
                  let id = try await createCategory(title)
                  categories.append(Category(id: id, name: title, unreadCount: 0, feeds: []))
                  category = id
                  creating = false
                  name = ""
                } catch { failure = error.localizedDescription }
              }
            }.disabled(trimmedName.isEmpty || duplicate)
            Button("Cancel new Category") {
              creating = false
              name = ""
              failure = nil
            }
            if duplicate { Text("This Category already exists.").foregroundStyle(.secondary) }
          } footer: {
            Text("Creating a Category adds it to your library immediately.")
          }
        } else {
          Button("New Category", systemImage: "folder.badge.plus") { creating = true }
        }
        if let failure { Text(failure).foregroundStyle(.red) }
        if saving { ProgressView() }
      }.navigationTitle("Add Feed").toolbar {
        ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
        ToolbarItem(placement: .confirmationAction) {
          Button("Add") {
            Task {
              saving = true
              defer { saving = false }
              do {
                try await save(trimmedURL, category)
                dismiss()
              } catch { failure = error.localizedDescription }
            }
          }.disabled(!validURL || creating)
        }
      }.disabled(saving).interactiveDismissDisabled(saving)
    }
  }
}
