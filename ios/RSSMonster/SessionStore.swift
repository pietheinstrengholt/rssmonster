import Foundation
import Security

// Store the bearer session, never the password. Keep each server and login separate.
struct SessionStore {
  let address: String
  let username: String

  private var query: [String: Any] {
    [
      kSecClass as String: kSecClassGenericPassword,
      kSecAttrService as String: "RSSMonster.session." + address,
      kSecAttrAccount as String: username,
    ]
  }

  func load() throws -> API? {
    var request = query
    request[kSecReturnData as String] = true
    var item: CFTypeRef?
    let status = SecItemCopyMatching(request as CFDictionary, &item)
    if status == errSecItemNotFound { return nil }
    try check(status)
    guard let data = item as? Data else { throw APIError.keychain }
    return try JSONDecoder().decode(API.self, from: data)
  }

  func save(_ api: API) throws {
    let attributes: [String: Any] = [
      kSecValueData as String: try JSONEncoder().encode(api),
      kSecAttrAccessible as String: kSecAttrAccessibleWhenUnlockedThisDeviceOnly,
    ]
    let status = SecItemUpdate(query as CFDictionary, attributes as CFDictionary)
    if status == errSecItemNotFound {
      try check(SecItemAdd(query.merging(attributes) { _, value in value } as CFDictionary, nil))
    } else {
      try check(status)
    }
  }

  func clear() throws {
    let status = SecItemDelete(query as CFDictionary)
    if status != errSecItemNotFound { try check(status) }
  }

  private func check(_ status: OSStatus) throws {
    if status != errSecSuccess { throw APIError.keychain }
  }
}
