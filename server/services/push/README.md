# Web Push

`configuration.js` resolves the optional environment configuration or the complete
`pushConfiguration` override in `server_settings`. Administrator-only settings
routes return metadata for keys. Saves lock the aggregate row, retain unchanged
keys, validate a matching P-256 key pair and contact subject, then encrypt both
VAPID keys using `secretEncryption.js` and `ENCRYPTION_KEY`. The subject remains
plaintext. SQL logging is disabled for settings reads/writes. No migration is
required, and environment credentials bypass encryption.

Metadata remains readable without the encryption key so administrators can
replace or remove overrides. Empty key pairs disable push and must not inherit
environment keys. Restoring defaults removes the complete group. Runtime reads
decrypt only a complete configuration; browser subscription configuration decrypts
only the public key. The authenticated subscription endpoint must expose the
public key to browsers, but never the private key or ciphertext.

`pushNotifications.js` resolves configuration per delivery batch, scopes
subscriptions and visible unread counts to the user, and supplies VAPID details
per send rather than mutating web-push's global configuration. Preserve delivery
deadlines, socket cleanup, and removal of expired subscriptions. Replacing VAPID
keys does not rewrite existing browser subscriptions; readers may need to
unsubscribe and subscribe again. Tests mock delivery rather than contacting push
services.

## Apple Push Notification service (APNs)

Native Apple devices use a separate transport and subscription table. Web Push
configuration has no effect on them. Configure the API and crawl worker with the
same environment values. The Docker Compose application environment passes these
through from the host.

- `APNS_BUNDLE_ID` must match the installed app’s bundle identifier.
- `APNS_TEAM_ID` and `APNS_KEY_ID` identify the Apple developer team and APNs key.
- `APNS_PRIVATE_KEY` contains the complete Apple .p8 signing key in PEM form.
  Both literal line breaks and escaped `\n` are supported. Inject it as a secret.
  Keep the key off the client and out of source control.

Use a key authorized for the app and deployment environment. The API accepts
`POST /api/push/apple` with the signed-in bearer token, accountKey, installation
UUID, hex token, sandbox, alerts and badge. Sending both switches as false removes
that installation for the authenticated user. Missing APNs configuration returns
503 on signup. Devices re-register on launch. Delivery stops on session expiry
or password change. Rejected device tokens are retired on Unregistered or
BadDeviceToken. A generic alert reports the Crawl's new Article count. Badge-only
changes are coalesced after Article updates and use the absolute visible unread
Article count. APNs delivery is best effort. The app refreshes the badge from
the overview on its next successful sync.
