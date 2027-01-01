import SwiftUI

@main
struct RSSMonsterApp: App {
  @StateObject private var offline = OfflineStore()
  @UIApplicationDelegateAdaptor(Notifications.self) private var notifications

  var body: some Scene {
    WindowGroup { ConnectionView().environmentObject(notifications).environmentObject(offline) }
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
        .alert("Couldn’t remove the session from Keychain", isPresented: $deletionError) {
          Button("Retry") { signOut(false) }
        }
    } else {
      NavigationStack {
        Form {
          Section {
            VStack(spacing: 12) {
              Text("RSSMonster").font(.largeTitle.bold())
              Text("Connect to your server").foregroundStyle(.secondary)
            }
            .frame(maxWidth: .infinity).padding(.vertical)
          }.listRowBackground(Color.clear)
          Section("Server URL") {
            TextField("https://rss.example.com", text: $server).keyboardType(.URL)
          }
          Section("Local account") {
            TextField("Username", text: $username).textContentType(.username)
            SecureField("Password", text: $password).textContentType(.password)
          }
          Section {
            Button {
              Task { await connect() }
            } label: {
              Group {
                Text(connecting ? "Connecting…" : "Connect").bold()
              }.frame(maxWidth: .infinity)
            }
            .disabled(server.isEmpty || username.isEmpty || password.isEmpty)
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
