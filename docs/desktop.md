---
layout: page
title: Desktop App (Electron)
parent: Getting Started
nav_order: 4
---

# RSSMonster Client

RSSMonster Client opens your existing RSSMonster server in a native window.
The server stores your subscriptions and Articles and handles feed refresh
and AI processing. Closing Desktop leaves the server running.

## Connect

1. Open RSSMonster Client and enter the HTTPS address you use to open
   RSSMonster in a browser. For local development, HTTP on localhost is supported.
2. Select **Connect** and sign in on your server. Use a trusted server address.
   Desktop checks the public authentication configuration at
   `/api/auth/configuration` before opening the reader. The web app and API
   should be served from the same origin.
3. On the next launch, Desktop opens the saved address. Use **Change server**
   in the tray or press **Ctrl+,** (**Command+,** on macOS) to choose another.

If the connection fails, check the address and select **Retry**. You can also
edit the address or select **Return to previous server**. Desktop saves a new
address only after the reader opens. Use the web app URL, not an API URL.

Desktop uses the server's existing sign-in page. The settings file contains
the address and native preferences. Each server origin has a separate browser
profile, including its session and offline downloads. Switching servers keeps
the previous session until it expires or you sign out on that server.

To link a provider, sign in with your local account and confirm your current
password in Account settings. Desktop accepts the exact HTTPS destination
returned by the server for that request. Use the matching 3.0 server release
for desktop linking.

Provider sign-in can follow the server's login redirect to one HTTPS provider
origin and return to RSSMonster. Providers that require additional origins or
block embedded browsers may require the [web app]({% link web-app-and-notifications.md %}).
Article links that open a new window use your system browser.

## Window and tray

When **Continue in tray** is enabled, closing the window hides it. Select
**Open RSSMonster Client** to restore it or **Quit RSSMonster Client** to exit. You can
also enable **Start minimized**. If the tray is unavailable, closing the
window exits the app. **Launch at sign-in** is available for installed
Windows builds.

The Windows portable executable needs a writable folder. Move its adjacent
`client-data` folder with the executable to keep the profile.

## Using Desktop 2.4 alongside RSSMonster Client

Keep **RSSMonster** installed for the standalone 2.4 library. Launch
**RSSMonster Client** for your 3.0 server. The two apps have separate
installation directories, browser profiles and Windows sign-in entries.
The portable client leaves the 2.4 `data` folder in place.

On first use the client reads available 2.4 window preferences and saves
its own settings in `desktop-client.json`. It leaves the local SQLite
database and models in place. It does not import accounts, subscriptions
or reading state into your server. Back up your 2.4 profile before moving
subscriptions with [OPML]({% link opml.md %}).
