import SwiftUI

extension Color {
  static let readerAction = Color(uiColor: UIColor { traits in
    traits.userInterfaceStyle == .dark
      ? UIColor(red: 1, green: 0.66, blue: 0.34, alpha: 1)
      : UIColor(red: 0.62, green: 0.23, blue: 0, alpha: 1)
  })
}

struct LibraryCommands {
  let find: () -> Void
  let refresh: () -> Void
}

extension FocusedValues {
  @Entry var libraryCommands: LibraryCommands?
}

private struct ReadingCommands: Commands {
  @FocusedValue(\.libraryCommands) private var library

  var body: some Commands {
    CommandMenu("Library") {
      Button("Search articles") { library?.find() }.keyboardShortcut("f").disabled(library == nil)
      Button("Refresh") { library?.refresh() }.keyboardShortcut("r").disabled(library == nil)
    }
  }
}

@main
struct RSSMonsterApp: App {
  @StateObject private var offline = OfflineStore()
  @UIApplicationDelegateAdaptor(Notifications.self) private var notifications

  var body: some Scene {
    WindowGroup { ConnectionView().environmentObject(notifications).environmentObject(offline) }
      .commands { ReadingCommands() }
      .backgroundTask(.appRefresh(OfflineStore.taskID)) { [offline] in
        await offline.backgroundRefresh()
      }
  }
}

struct ConnectionView: View {
  @EnvironmentObject private var offline: OfflineStore
  @EnvironmentObject private var notifications: Notifications
  @AppStorage("server") private var server = ""
  @AppStorage("username") private var username = ""
  private enum Field { case server, username, password }
  @FocusState private var field: Field?
  private var canConnect: Bool {
    !connecting && !server.isEmpty && !username.isEmpty && !password.isEmpty
  }

  @State private var password = ""
  @State private var connecting = false
  @State private var failure: String?
  @State private var api: API?

  @State private var restoring = true
  @State private var deletionError = false

  private var store: SessionStore {
    SessionStore(address: server, username: username)
  }

  var body: some View {
    if restoring {
      ProgressView().task {
        do { api = try store.load() } catch { failure = error.localizedDescription }
        restoring = false
      }
    } else if let api {
      Library(api: api, signOut: signOut)
        .transformEnvironment(\.horizontalSizeClass) { size in
          // Keep the active list visible when a large iPhone rotates during Search.
          if UIDevice.current.userInterfaceIdiom == .phone { size = .compact }
        }
        .alert("Couldn’t remove the session from Keychain", isPresented: $deletionError) {
          Button("Retry") { signOut(false) }
        }
    } else {
      NavigationStack {
        Form {
          Section {
            VStack(spacing: 12) {
              Text("RSSMonster").font(.largeTitle.bold())
              Text("Sign in with an existing RSSMonster server and account. Enter your server’s web address below.")
                .multilineTextAlignment(.center).foregroundStyle(.secondary)
            }
            .frame(maxWidth: .infinity).padding(.vertical)
          }.listRowBackground(Color.clear)
          Section("Server URL") {
            TextField("https://rss.example.com", text: $server).keyboardType(.URL)
              .focused($field, equals: .server).submitLabel(.next).onSubmit { field = .username }
          }
          Section("RSSMonster account") {
            TextField("Username", text: $username).textContentType(.username)
              .focused($field, equals: .username).submitLabel(.next).onSubmit { field = .password }
            SecureField("Password", text: $password).textContentType(.password)
              .focused($field, equals: .password).submitLabel(.go).onSubmit { Task { await connect() } }
          }
          Section {
            Button {
              Task { await connect() }
            } label: {
              Group {
                Text(connecting ? "Connecting…" : "Connect").bold()
              }.frame(maxWidth: .infinity)
            }
            .disabled(!canConnect)
          } footer: {
            Text(failure ?? "Your session is stored in Keychain on this device.")
              .foregroundStyle(failure == nil ? Color.secondary : .red)
          }
        }
        .textInputAutocapitalization(.never).autocorrectionDisabled().disabled(connecting)
      }
    }
  }

  private func signOut(_ expired: Bool) {
    do {
      try store.clear()
      if let api {
        offline.disconnect(purge: !expired)
        notifications.signOut(api)
        api.clearFirstPage()
        try? FileManager.default.removeItem(at: api.offlineURL)
      }
      api = nil
      failure = expired ? "Session expired. Sign in again." : nil
    } catch { deletionError = true }
  }

  private func connect() async {
    guard canConnect else { return }
    field = nil
    connecting = true
    failure = nil
    defer { connecting = false }
    do {
      server = server.trimmingCharacters(in: .whitespacesAndNewlines)
      let session = try await API.login(
        address: server,
        username: username, password: password)
      password = ""
      try store.save(session)
      api = session
    } catch { failure = error.localizedDescription }
  }
}
