import { app, BrowserWindow, dialog, Menu, Tray, nativeImage, session, shell, WebContentsView, net } from 'electron';
import { isServerUrl, validateServer, serverPartition, createNavigationPolicy, externalLink } from './connection.js';
import { createDesktopSettings, createLoginSettings } from './settings.js';
import { createDesktopTray } from './tray.js';
import { configureDesktopStorage } from './storage.js';

app.setName('RSSMonster Client');
let dataDirectory;
let storageError;
try {
  dataDirectory = configureDesktopStorage(app);
} catch (error) {
  storageError = error;
}
let shuttingDown = false;
let tray;
let reader;

const shutdown = async (exitCode = process.exitCode || 0) => {
  if (shuttingDown) return;
  shuttingDown = true;
  tray?.stop();
  try {
    if (reader && !reader.webContents.isDestroyed()) {
      const profile = reader.webContents.session;
      await profile.cookies.flushStore();
      reader.webContents.close();
      await profile.closeAllConnections();
    }
    BrowserWindow.getAllWindows().forEach(window => window.destroy());
    // Chromium can retain a refresh SSE connection after the last renderer closes.
    if (app.isReady()) await session.defaultSession.closeAllConnections();
  } catch (error) {
    console.error('Desktop shutdown failed:', error);
    exitCode = 1;
  }
  app.exit(exitCode);
};

if (storageError) {
  console.error('Desktop startup failed:', storageError);
  dialog.showErrorBox('RSSMonster could not start', storageError.message);
  app.exit(1);
} else if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (tray) { tray.open(); return; }
    const window = BrowserWindow.getAllWindows()[0];
    if (window?.isMinimized()) window.restore();
    window?.show();
    window?.focus();
  });
  app.on('activate', () => tray?.open());
  app.on('before-quit', event => {
    event.preventDefault();
    void shutdown();
  });
  app.on('window-all-closed', () => { void shutdown(); });
  process.on('SIGINT', () => { void shutdown(); });
  process.on('SIGTERM', () => { void shutdown(); });

  void app.whenReady().then(async () => {
    Menu.setApplicationMenu(null);
    const settings = await createDesktopSettings(dataDirectory, {
      login: createLoginSettings(app),
      trayAvailable: () => Boolean(tray?.available()),
      onChange: () => tray?.applySettings()
    });
    if (shuttingDown) return;
    session.defaultSession.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
    session.defaultSession.setPermissionCheckHandler(() => false);
    const window = new BrowserWindow({
      width: 1200, height: 800, show: false,
      webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true }
    });
    const contents = window.webContents;
    const setup = new URL('./resources/connect.html', import.meta.url);
    let attempt;
    const fitReader = () => {
      const [width, height] = window.getContentSize();
      reader?.setBounds({ x: 0, y: 0, width, height });
    };
    window.on('resize', fitReader);
    const showSetup = async (address, message = '', starting = false) => {
      attempt?.abort();
      if (reader) {
        window.contentView.removeChildView(reader);
        reader.webContents.close();
        reader = null;
      }
      const page = new URL(setup);
      page.searchParams.set('current', address);
      page.searchParams.set('message', message);
      page.searchParams.set('saved', settings.get().settings.serverUrl || '');
      if (starting) page.searchParams.set('starting', '1');
      await window.loadURL(page.href);
      if (starting) return;
      tray.open();
      contents.focus();
    };
    const changeServer = () => showSetup(settings.get().settings.serverUrl || '');
    const shortcut = (event, input) => {
      if (input.type === 'keyDown' && (input.control || input.meta) && input.key === ',') {
        event.preventDefault();
        void changeServer();
      }
    };
    const connect = async address => {
      if (!isServerUrl(address)) return showSetup('', 'Use HTTPS or local HTTP without credentials, query parameters or fragments.');
      const target = new URL(address).href;
      attempt?.abort();
      attempt = new AbortController();
      const { signal } = attempt;
      const timeout = setTimeout(() => {
        if (!signal.aborted && !shuttingDown) void showSetup(target, 'The connection timed out. Check the address and try again.');
      }, 15000);
      let message = '';
      try {
        const { oidcEnabled } = await validateServer(target, net.fetch, signal);
        if (signal.aborted || shuttingDown) return;
        message = 'Could not load the RSSMonster reader. Check the server and try again.';
        reader = new WebContentsView({
          webPreferences: { partition: serverPartition(target), sandbox: true, contextIsolation: true, nodeIntegration: false }
        });
        const remote = reader.webContents;
        remote.session.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
        remote.session.setPermissionCheckHandler(() => false);
        remote.on('before-input-event', shortcut);
        remote.on('will-attach-webview', event => event.preventDefault());
        const { allow, observeLink } = createNavigationPolicy(target, oidcEnabled);
        if (oidcEnabled) {
          const requests = remote.session.webRequest;
          requests.onResponseStarted({ urls: ['*://*/api/auth/oidc/link'] }, details => {
            if (details.webContentsId === remote.id) observeLink(details);
          });
          remote.once('destroyed', () => requests.onResponseStarted(null));
        }
        remote.on('will-navigate', event => {
          if (!allow(event.url)) event.preventDefault();
        });
        remote.on('will-redirect', event => {
          if (event.isMainFrame && !allow(event.url, true)) event.preventDefault();
        });
        remote.setWindowOpenHandler(({ url }) => {
          if (externalLink(url)) void shell.openExternal(url).catch(() => console.error('Cannot open external link'));
          return { action: 'deny' };
        });
        const recover = () => {
          if (!signal.aborted && !shuttingDown) void showSetup(target, 'The reader is unavailable. Retry or choose another server.');
        };
        remote.on('did-navigate', (_event, _url, status) => {
          if (status >= 400) recover();
        });
        remote.on('did-fail-load', (_event, code, _description, _url, isMainFrame) => {
          if (isMainFrame && code !== -3) recover();
        });
        remote.on('render-process-gone', recover);
        await remote.loadURL(target);
        if (signal.aborted || shuttingDown) return;
        // A working authentication API can share its origin with JSON endpoints or other apps.
        const mounted = await remote.executeJavaScript(`document.contentType === 'text/html' &&
          document.querySelector('meta[name="apple-mobile-web-app-title"]')?.content === 'RSSMonster' &&
          Boolean(document.querySelector('#app > .app-root'))`);
        if (signal.aborted || shuttingDown) return;
        if (!mounted) return showSetup(target, 'This address did not open the RSSMonster reader. Enter the web app address.');
        clearTimeout(timeout);
        message = 'Could not save your desktop preferences. Check that the profile folder is writable.';
        if (settings.get().settings.serverUrl !== target) {
          await settings.update({ ...settings.get().settings, serverUrl: target });
        }
        if (signal.aborted || shuttingDown) return;
        window.contentView.addChildView(reader);
        fitReader();
        remote.focus();
      } catch (error) {
        if (!signal.aborted && !shuttingDown) await showSetup(target, message || error.message);
      } finally {
        clearTimeout(timeout);
      }
    };
    contents.setWindowOpenHandler(() => ({ action: 'deny' }));
    contents.on('will-navigate', event => {
      event.preventDefault();
      if (!reader && event.url.startsWith(setup.href + '?')) {
        void connect(new URL(event.url).searchParams.get('server'));
      }
    });
    contents.on('before-input-event', shortcut);
    tray = createDesktopTray({ Tray, Menu, nativeImage, window, settings, changeServer, quit: () => { void shutdown(); } });
    const { serverUrl, startMinimized } = settings.get().settings;
    if (!serverUrl) return changeServer();
    await showSetup(serverUrl, 'Connecting…', true);
    if (!startMinimized) window.show();
    await connect(serverUrl);
  }).catch(error => {
    if (shuttingDown) return;
    console.error('Desktop startup failed:', error);
    dialog.showErrorBox('RSSMonster could not start', error.message);
    void shutdown(1);
  });
}
