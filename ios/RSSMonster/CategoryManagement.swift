import SwiftUI

struct CategoryDirectory: View {
  let store: ManagementStore
  let choose: (Int?) -> Void
  var body: some View {
    List {
      Section("My categories") {
        ForEach(store.categories) { category in
          Button {
            choose(category.id)
          } label: {
            HStack {
              Label(category.name, systemImage: "folder")
              Spacer()
              Text("^[\(category.feeds.count) feed](inflect: true)").foregroundStyle(.secondary).font(.subheadline)
            }.contentShape(Rectangle())
          }.buttonStyle(.plain).accessibilityIdentifier("category-" + category.name)
            .listRowBackground(
              store.selection == .category(category.id)
                ? Color.blue.opacity(0.13) : Color(uiColor: .secondarySystemGroupedBackground))
        }.onMove { source, target in
          let previous = store.categories
          store.categories.move(fromOffsets: source, toOffset: target)
          let order = store.categories.map(\.id)
          store.run {
            do {
              try await store.api.change("manager/updateorder", ["order": order])
              store.changed = true
            } catch {
              store.categories = previous
              throw error
            }
          }
        }
      }
      Button("New Category", systemImage: "folder.badge.plus") { choose(nil) }
    }.environment(\.editMode, .constant(.active))
  }
}

struct CategoryEditor: View {
  let store: ManagementStore
  let category: Category?
  @State private var name: String
  @State private var selected = Set<Int>()
  @State private var moving = false
  @State private var deleting = false
  init(store: ManagementStore, category: Category?) {
    self.store = store
    self.category = category
    _name = State(initialValue: category?.name ?? "")
  }
  private var duplicate: Bool {
    store.categories.contains {
      $0.id != category?.id && $0.name.localizedCaseInsensitiveCompare(name.trimmed) == .orderedSame
    }
  }
  var body: some View {
    Form {
      Section("Name") {
        TextField("Category name", text: $name)
        if duplicate { Text("This Category already exists.").foregroundStyle(.secondary) }
      }
      if let category {
        if !category.feeds.isEmpty {
          Section {
            ForEach(category.feeds) { feed in
              Button {
                if !selected.insert(feed.id).inserted { selected.remove(feed.id) }
              } label: {
                HStack {
                  Image(systemName: selected.contains(feed.id) ? "checkmark.circle.fill" : "circle")
                    .foregroundStyle(selected.contains(feed.id) ? Color.readerAction : .secondary)
                  FeedIcon(address: feed.favicon, size: 32, crop: true)
                  Text(feed.feedName)
                  Spacer()
                }.contentShape(Rectangle())
              }.buttonStyle(.plain).accessibilityAddTraits(
                selected.contains(feed.id) ? .isSelected : [])
            }
            Button(
              selected.isEmpty ? "Move Feeds" : "Move ^[\(selected.count) Feed](inflect: true)",
              systemImage: "arrow.up.arrow.down"
            ) { moving = true }.disabled(selected.isEmpty)
          } header: {
            Text("Feeds")
          } footer: {
            Text("Select the feeds you want to move.")
          }
        }
        Section {
          Button("Delete Category", systemImage: "trash", role: .destructive) { deleting = true }
        } footer: {
          if !category.feeds.isEmpty {
            Text("Deleting \(category.name) also removes all its feeds and articles.")
          }
        }
        .alert("Delete \(category.name)?", isPresented: $deleting) {
          Button("Delete Category", role: .destructive) {
            store.update {
              _ = try await store.api.managementData("categories/\(category.id)", method: "DELETE")
            }
          }
          Button("Cancel", role: .cancel) {}
        } message: {
          if category.feeds.isEmpty {
            Text("This permanently removes the empty Category.")
          } else {
            Text("This permanently removes the Category, ^[\(category.feeds.count) feed](inflect: true) and all their articles. Move feeds first to keep them.")
          }
        }
      }
    }.onChange(of: category?.feeds.map(\.id)) {
      selected.formIntersection(category?.feeds.map(\.id) ?? [])
    }
    .navigationTitle(category == nil ? "New Category" : "Edit Category")
    .navigationBarTitleDisplayMode(.inline)
    .toolbar {
      Button("Save") {
        store.update {
          if let category {
            try await store.api.change(
              "categories/\(category.id)", ["name": name.trimmed], method: "PUT")
          } else {
            _ = try await store.api.createCategory(name.trimmed)
          }
        }
      }.disabled(duplicate || name.trimmed.isEmpty)
    }
    .sheet(isPresented: $moving) {
      if let category {
        MoveFeeds(
          store: store, category: category,
          selection: category.feeds.filter { selected.contains($0.id) }
        )
        .presentationDetents([.medium, .large]).presentationDragIndicator(.visible)
      }
    }
  }
}

private struct MoveFeeds: View {
  let store: ManagementStore
  let category: Category
  let selection: [Feed]
  @Environment(\.dismiss) private var dismiss
  @State private var target: Int?
  @State private var creating = false
  @State private var name = ""
  private var valid: Bool {
    creating
      ? !name.trimmed.isEmpty
        && !store.categories.contains {
          $0.name.localizedCaseInsensitiveCompare(name.trimmed) == .orderedSame
        } : target != nil
  }
  var body: some View {
    NavigationStack {
      List {
        Text(selection.map(\.feedName).joined(separator: ", ")).foregroundStyle(.secondary).font(
          .subheadline
        ).listRowBackground(Color.clear)
        Section("Move to Category") {
          ForEach(store.categories.filter { $0.id != category.id }) { item in
            Button {
              target = item.id
              creating = false
            } label: {
              HStack {
                Label(item.name, systemImage: "folder").foregroundStyle(Color.primary)
                Spacer()
                if target == item.id && !creating { Image(systemName: "checkmark") }
              }
            }
          }
        }
        if creating {
          TextField("Category name", text: $name)
        } else {
          Button("New Category", systemImage: "folder.badge.plus") { creating = true }
        }
      }.navigationTitle("Move ^[\(selection.count) Feed](inflect: true)").navigationBarTitleDisplayMode(.inline)
        .toolbar {
          ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
          ToolbarItem(placement: .confirmationAction) {
            Button("Move") {
              dismiss()
              store.update {
                let destination: Int
                if creating {
                  destination = try await store.api.createCategory(name.trimmed)
                } else if let target {
                  destination = target
                } else {
                  return
                }
                var moved = 0
                do {
                  for feed in selection {
                    try await store.api.change(
                      "manager/changecategory", ["feedId": feed.id, "categoryId": destination])
                    moved += 1
                  }
                } catch {
                  throw ManagementError(
                    "Moved \(moved) of \(selection.count) feeds. " + error.localizedDescription)
                }
              }
            }.disabled(!valid)
          }
        }
    }
  }
}
