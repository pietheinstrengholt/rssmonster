import SwiftUI
import UserNotifications

@MainActor
final class Notifications: NSObject, UIApplicationDelegate, ObservableObject, UNUserNotificationCenterDelegate {
  @Published private(set) var alerts = false
  @Published private(set) var badge = false
  enum Status {
    case registering, connecting, connected
    case failed(String)

    var message: String {
      switch self {
      case .registering: "Registering with Apple…"
      case .connecting: "Connecting to RSSMonster…"
      case .connected: "Connected to RSSMonster"
      case .failed(let reason): reason
      }
    }
  }

  @Published private(set) var status: Status?
  @Published private(set) var needsSettings = false
  @Published var openUnread = false

  private let center = UNUserNotificationCenter.current()
  private var api: API?
  private var key = ""
  private var token: String?
  private var unread: Int?
  private var allowedAlerts = false
  private var allowedBadge = false
  private var permissions: Task<Void, Never>?
  private var registration: Task<Void, Never>?
  private var installation: String {
    let defaults = UserDefaults.standard
    if let id = defaults.string(forKey: key) { return id }
    let id = UUID().uuidString
    defaults.set(id, forKey: key)
    return id
  }

  func application(
    _ application: UIApplication,
    didFinishLaunchingWithOptions options: [UIApplication.LaunchOptionsKey: Any]? = nil
  ) -> Bool {
    center.delegate = self
    return true
  }

  func connect(_ session: API) {
    api = session
    key = "notifications." + session.serverAddress + "." + session.accountKey
    alerts = UserDefaults.standard.bool(forKey: key + ".alerts")
    badge = UserDefaults.standard.bool(forKey: key + ".badge")
    refreshPermissions()
  }

  func set(alerts: Bool, badge: Bool) {
    self.alerts = alerts
    self.badge = badge
    UserDefaults.standard.set(alerts, forKey: key + ".alerts")
    UserDefaults.standard.set(badge, forKey: key + ".badge")
    refreshPermissions(request: true)
  }

  func refreshPermissions(request: Bool = false) {
    guard api != nil else { return }
    permissions?.cancel()
    if !alerts && !badge {
      needsSettings = false
      status = nil
      if request {
        clearDevice()
        synchronize()
      }
      return
    }
    permissions = Task {
      do {
        if request {
          _ = try await center.requestAuthorization(options: [.alert, .sound, .badge])
        }
        let settings = await center.notificationSettings()
        guard !Task.isCancelled else { return }
        allowedAlerts = alerts && settings.alertSetting == .enabled
        allowedBadge = badge && settings.badgeSetting == .enabled
        needsSettings = (alerts && !allowedAlerts) || (badge && !allowedBadge)
        if let unread, allowedBadge { setBadge(unread) }
        if !allowedBadge { setBadge(0) }
        if !allowedAlerts && !allowedBadge {
          clearDevice()
          synchronize()
        } else if token == nil {
          status = .registering
          UIApplication.shared.registerForRemoteNotifications()
        } else {
          synchronize()
        }
      } catch {
        if !Task.isCancelled { status = .failed("Couldn’t request notification permission.") }
      }
    }
  }

  func updateBadge(_ overview: Overview, for session: API) {
    guard api?.accountKey == session.accountKey, api?.serverAddress == session.serverAddress else { return }
    unread = overview.individualUnreadCount ?? overview.unreadCount
    if allowedBadge, let unread { setBadge(unread) }
  }

  private func setBadge(_ value: Int) {
    center.setBadgeCount(value) { _ in }
  }

  private func clearDevice() {
    allowedAlerts = false
    allowedBadge = false
    token = nil
    UIApplication.shared.unregisterForRemoteNotifications()
    setBadge(0)
    center.removeAllDeliveredNotifications()
  }

  func signOut(_ session: API) {
    permissions?.cancel()
    if alerts || badge {
      clearDevice()
      synchronize()
    }
    api = nil
    unread = nil
    openUnread = false
    status = nil
    needsSettings = false
  }

  func application(_ application: UIApplication, didRegisterForRemoteNotificationsWithDeviceToken data: Data) {
    guard api != nil, allowedAlerts || allowedBadge else { return }
    token = data.map { String(format: "%02x", $0) }.joined()
    synchronize()
  }

  func application(_ application: UIApplication, didFailToRegisterForRemoteNotificationsWithError error: Error) {
    guard api != nil, allowedAlerts || allowedBadge else { return }
    status = .failed("Apple push registration failed. Check your connection and the app’s Push Notifications capability.")
  }

  private func synchronize() {
    guard let api else { return }
    let previous = registration
    let id = installation
    let sendAlerts = allowedAlerts
    let sendBadge = allowedBadge
    let deviceToken = token
    status = sendAlerts || sendBadge ? .connecting : nil
    // Finish writes in order so an earlier registration cannot undo sign-out.
    registration = Task {
      await previous?.value
      let result: Status?
      do {
        try await api.setApplePush(
          installation: id, token: deviceToken, alerts: sendAlerts, badge: sendBadge)
        result = sendAlerts || sendBadge ? .connected : nil
      } catch APIError.response(503) {
        result = .failed("Apple push isn’t configured on this RSSMonster server.")
      } catch APIError.response(404) {
        result = .failed("Update your RSSMonster server to enable Apple push.")
      } catch {
        result = .failed("Couldn’t update notification settings on the server.")
      }
      if self.api?.accountKey == api.accountKey && self.api?.serverAddress == api.serverAddress,
        allowedAlerts == sendAlerts, allowedBadge == sendBadge, token == deviceToken
      {
        status = result
      }
    }
  }

  nonisolated func userNotificationCenter(
    _ center: UNUserNotificationCenter, willPresent notification: UNNotification,
    withCompletionHandler completion: @escaping @Sendable (UNNotificationPresentationOptions) -> Void
  ) {
    Task { @MainActor in
      var options: UNNotificationPresentationOptions = []
      if allowedAlerts { options.formUnion([.banner, .sound]) }
      if allowedBadge { options.insert(.badge) }
      completion(options)
    }
  }

  nonisolated func userNotificationCenter(
    _ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse,
    withCompletionHandler completion: @escaping @Sendable () -> Void
  ) {
    let opened = response.actionIdentifier == UNNotificationDefaultActionIdentifier
    // UIKit can update the scene snapshot synchronously inside this callback.
    Task { @MainActor in
      if opened { openUnread = true }
      completion()
    }
  }
}

struct NotificationPreferences: View {
  @EnvironmentObject private var notifications: Notifications
  @Environment(\.openURL) private var openURL

  var body: some View {
    Form {
      Section {
        Toggle("New article alerts", systemImage: "bell", isOn: Binding(
          get: { notifications.alerts },
          set: { notifications.set(alerts: $0, badge: notifications.badge) }))
        Toggle("Unread app badge", systemImage: "app.badge", isOn: Binding(
          get: { notifications.badge },
          set: { notifications.set(alerts: notifications.alerts, badge: $0) }))
      } footer: {
        Text("Get one alert per refresh with new articles. The badge counts individual unread articles, even when grouped by event.")
      }
      if notifications.needsSettings {
        Section {
          Button("Open notification settings") {
            if let url = URL(string: UIApplication.openNotificationSettingsURLString) { openURL(url) }
          }
        } footer: {
          Text("Allow notifications and the selected options in Settings.")
        }
      }
      if let status = notifications.status {
        Section {
          Text(status.message).foregroundStyle(.secondary)
          if case .failed = status {
            Button("Retry") { notifications.refreshPermissions(request: true) }
          }
        } footer: {
          if notifications.badge {
            Text("The badge also updates while you use RSSMonster.")
          }
        }
      }
    }.navigationTitle("Notifications").navigationBarTitleDisplayMode(.inline)
  }
}
