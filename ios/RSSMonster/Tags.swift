import SwiftUI

struct Tags: View {
  let api: API
  var article: Article?
  var bulk: [Int] = []
  private var editing: Bool { article != nil || !bulk.isEmpty }
  var choose: ((String) -> Void)?
  var saved: (() -> Void)?
  @Environment(\.dismiss) private var dismiss
  @State private var search = ""
  @FocusState private var searching: Bool
  @State private var tags: [TagCount] = []
  @State private var selection = Set<String>()
  @State private var original: [ArticleTag]?
  @State private var failure: String?
  @State private var saving = false
  private var query: String { search.trimmingCharacters(in: .whitespacesAndNewlines).lowercased() }

  var body: some View {
    List {
      if let failure { Text(failure).foregroundStyle(.red) }
      if !bulk.isEmpty {
        Text(
          "Add tags to the selected articles. Existing tags stay in place. If interrupted, retry to finish."
        )
        .font(.footnote).foregroundStyle(.secondary)
      }
      if editing && query.isEmpty {
        ForEach(selection.sorted(), id: \.self) { name in row(name, nil) }
      }
      if editing && !query.isEmpty && !tags.contains(where: { $0.name == query })
        && !selection.contains(query)
      {
        Button("Add “\(query)”", systemImage: "plus") {
          selection.insert(query)
          searching = false
          search = ""
        }.disabled(query.count > 255)
      }
      ForEach(tags.filter { !query.isEmpty || !selection.contains($0.name) }, id: \.name) { tag in
        row(tag.name, tag.count)
      }
      if !editing && tags.isEmpty && failure == nil {
        Text("No tags found").foregroundStyle(.secondary)
      }
    }.listStyle(.plain)
      .disabled(saving || (article != nil && original == nil))
      .interactiveDismissDisabled(saving)
      .navigationTitle(
        !bulk.isEmpty ? "Tag \(bulk.count) articles" : editing ? "Edit tags" : "Tags"
      )
      .navigationBarTitleDisplayMode(.inline)
      .safeAreaInset(edge: .top) {
        HStack {
          Image(systemName: "magnifyingglass").foregroundStyle(.secondary)
          TextField(editing ? "Find or create a tag" : "Search tags", text: $search)
            .focused($searching).autocorrectionDisabled().textInputAutocapitalization(.never)
            .submitLabel(.search).onSubmit { searching = false }
          if !search.isEmpty {
            Button("Clear", systemImage: "xmark.circle.fill") { search = "" }.labelStyle(.iconOnly)
          }
        }.padding(.horizontal, 12).frame(minHeight: 44)
          .background(.secondary.opacity(0.12), in: RoundedRectangle(cornerRadius: 12))
          .padding(.horizontal).padding(.bottom, 8).background(.background)
      }
      .toolbar {
        ToolbarItem(placement: .cancellationAction) {
          Button(editing ? "Cancel" : "Close") { dismiss() }.disabled(saving)
        }
        if editing {
          ToolbarItem(placement: .confirmationAction) {
            Button("Done") {
              saving = true
              Task {
                defer { saving = false }
                do {
                  if let article, let original {
                    try await api.editTags(article.id, current: original, selected: selection)
                  } else {
                    for id in bulk {
                      try await api.editTags(id, current: [], selected: selection)
                    }
                  }
                  saved?()
                  dismiss()
                } catch {
                  failure = error.localizedDescription
                  if let article, let updated = try? await api.detail(article.id) {
                    self.original = updated.tags ?? []
                  }
                }
              }
            }.disabled(
              saving || (article != nil && original == nil) || (!bulk.isEmpty && selection.isEmpty))
          }
        }
      }
      .task {
        guard let article else { return }
        do {
          guard let fresh = try await api.detail(article.id) else { throw APIError.sync }
          original = fresh.tags ?? []
          selection = Set(original?.map(\.name) ?? [])
        } catch { failure = error.localizedDescription }
      }
      .task(id: query) {
        do {
          if !query.isEmpty { try await Task.sleep(for: .milliseconds(250)) }
          let result = try await api.tagList(query)
          if !Task.isCancelled { tags = result }
        } catch { if !Task.isCancelled { failure = error.localizedDescription } }
      }
  }

  private func row(_ name: String, _ count: Int?) -> some View {
    Button {
      if let choose {
        dismiss()
        choose(name)
      } else if !selection.insert(name).inserted {
        selection.remove(name)
      }
    } label: {
      HStack {
        Image(systemName: "tag").foregroundStyle(Color.readerAction)
        Text(name).foregroundStyle(.primary)
        Spacer()
        if editing {
          Image(systemName: selection.contains(name) ? "checkmark" : "circle")
            .foregroundStyle(selection.contains(name) ? Color.readerAction : .secondary)
        } else {
          if let count { Text(count.formatted()).foregroundStyle(.secondary) }
          Image(systemName: "chevron.right").foregroundStyle(.secondary)
        }
      }.padding(.vertical, 6)
    }.tint(.primary).accessibilityAddTraits(selection.contains(name) ? .isSelected : [])
  }
}
