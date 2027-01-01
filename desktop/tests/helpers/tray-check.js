import { app, BrowserWindow, Menu, Tray, nativeImage } from 'electron';
import assert from 'node:assert/strict';
import { createDesktopSettings, createLoginSettings } from '../../settings.js';
import { createDesktopTray } from '../../tray.js';

app.disableHardwareAcceleration();
const directory = process.env.RSSMONSTER_TEST_DIRECTORY;
app.setPath('userData', directory);
void app.whenReady().then(async () => {
  const settings = await createDesktopSettings(directory, { login: createLoginSettings(app) });
  const window = new BrowserWindow({ show: false });
  await window.loadURL(new URL('../../resources/connect.html', import.meta.url).href);
  const tray = createDesktopTray({ Tray, Menu, nativeImage, window, settings });
  assert.ok(tray.available());
  for (let index = 0; index < 3; index++) {
    tray.open();
    assert.ok(window.isVisible());
    window.close();
    assert.equal(window.isDestroyed(), false);
    assert.equal(window.isVisible(), false);
  }
  tray.stop();
  app.exit(0);
}).catch(error => {
  console.error(error);
  app.exit(1);
});
