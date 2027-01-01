# RSSMonster Client

Electron opens the Vue application served by your RSSMonster installation. The
desktop package contains the native shell, tray icon and local connection screen.
It has no production npm dependencies. See the [connection guide](../docs/desktop.md).

## Development

From the repository root, use Node.js 24 and npm as in the release workflow.

```sh
npm ci --prefix desktop
npm start --prefix desktop
npm test --prefix desktop
npm run test:electron --prefix desktop
npm run test:tray --prefix desktop
```

The native tests use disposable profiles and require a graphical session.
The connection test uses two loopback origins and reopens the same temporary
profile to check recovery, navigation, session isolation and persistence. On headless Linux,
prefix each native test command with `xvfb-run -a`. Lint uses the shared ESLint
installation and configuration in `server/`.

## Packaging

Run `npm run build --prefix desktop` for an unpacked build. For installers, use
the [platform commands](../docs/npm-commands.md#desktop-commands). The builder
checks the packaged archive against the client file list before creating installers.
The version in `desktop/package.json` must match the release tag. The release
workflow attaches unsigned installers to a draft GitHub release.

## Verify a distribution

From `desktop/`, run `npm run test:packaged` after building for the host.
The test starts the unpacked executable, enters a loopback server address,
writes a test session cookie, closes the window and verifies that the address
and cookie survive a second launch. It uses a disposable profile. A resources
directory argument runs only the package contents check.

To test a specific distribution, pass the executable path. On Windows, use a
local drive for the unpacked app. The portable check copies the launcher to a
temporary folder and moves that folder between launches.

```sh
npm run test:packaged -- release/RSSMonster-Portable-3.0.0-x64.exe --portable
xvfb-run -a npm run test:packaged -- release/RSSMonster-3.0.0-x86_64.AppImage
```

The release workflow tests the AppImage and extracted Debian application on
Linux, the unpacked and portable applications on Windows, and the application
bundle on both macOS architectures before uploading installers. Run the DMG
build on macOS.
