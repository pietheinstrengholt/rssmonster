import { readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { isServerUrl } from './connection.js';

export const DESKTOP_DEFAULTS = Object.freeze({
  serverUrl: null, continueInTray: true,
  launchAtLogin: false, startMinimized: false
});

export const validateDesktopSettings = input => {
  if (!input || typeof input !== 'object' || Array.isArray(input) ||
    Object.keys(input).length !== Object.keys(DESKTOP_DEFAULTS).length ||
    Object.keys(input).some(key => !Object.hasOwn(DESKTOP_DEFAULTS, key)) ||
    Object.keys(DESKTOP_DEFAULTS).some(key => key !== 'serverUrl' && typeof input[key] !== 'boolean') ||
    (input.serverUrl !== null && !isServerUrl(input.serverUrl))) {
    throw new Error('Provide valid Desktop settings and a secure server address.');
  }
  if (input.startMinimized && !input.continueInTray) throw new Error('Start minimized requires continuing in the system tray.');
  return { ...input };
};

export const createDesktopSettings = async (directory, { login, trayAvailable = () => true, onChange = async () => {} } = {}) => {
  const file = path.join(directory, 'desktop-client.json');
  let settings;
  try {
    const saved = JSON.parse(await readFile(file, 'utf8').catch(error => {
      if (error.code !== 'ENOENT') throw error;
      // Import 2.4 window preferences read-only, without sharing its Chromium profile.
      const legacy = path.basename(directory) === 'client-data' ? 'data' : 'RSSMonster';
      return readFile(path.join(path.dirname(directory), legacy, 'desktop-settings.json'), 'utf8');
    }));
    // Keep native preferences from the standalone desktop app.
    if (saved && Object.hasOwn(saved, 'automaticRefresh') && Object.hasOwn(saved, 'refreshIntervalMinutes')) {
      delete saved.automaticRefresh;
      delete saved.refreshIntervalMinutes;
      saved.serverUrl = null;
    }
    settings = validateDesktopSettings(saved);
  } catch (error) {
    if (error.code !== 'ENOENT') throw new Error('Cannot read Desktop settings. Restore the settings file from a backup or correct its values.', { cause: error });
    settings = { ...DESKTOP_DEFAULTS };
  }
  let saving = Promise.resolve();
  const get = () => ({
    settings: { ...settings, launchAtLogin: login?.supported ? login.get() : false,
      ...(!trayAvailable() ? { continueInTray: false, startMinimized: false } : {}) },
    capabilities: { login: Boolean(login?.supported), loginReason: login?.reason || '', tray: trayAvailable() }
  });
  const update = input => {
    const operation = saving.then(async () => {
      const next = validateDesktopSettings(input);
      if (next.launchAtLogin && !login?.supported) throw new Error(login?.reason || 'Launch at sign-in is unavailable.');
      if ((next.continueInTray || next.startMinimized) && !trayAvailable()) throw new Error('The system tray is unavailable in this desktop session.');
      const previousLogin = login?.supported ? login.get() : false;
      try {
        if (login?.supported && next.launchAtLogin !== previousLogin) login.set(next.launchAtLogin);
        await writeFile(`${file}.tmp`, `${JSON.stringify(next, null, 2)}\n`, { mode: 0o600 });
        await rename(`${file}.tmp`, file);
      } catch (error) {
        if (login?.supported && login.get() !== previousLogin) login.set(previousLogin);
        throw error;
      }
      settings = next;
      await onChange(get().settings);
      return get();
    });
    saving = operation.catch(() => {});
    return operation;
  };
  return { get, update };
};

// Portable launchers move and extract Electron to a temporary path. Never register that path.
export const createLoginSettings = (app, { platform = process.platform, environment = process.env } = {}) => {
  let reason = '';
  if (!app.isPackaged) reason = 'Launch at sign-in is unavailable in development builds.';
  else if (platform === 'win32' && environment.PORTABLE_EXECUTABLE_DIR) reason = 'Launch at sign-in is unavailable for portable builds. Their executable location can change.';
  else if (platform === 'darwin') reason = 'Launch at sign-in requires a signed and notarized macOS build; these releases are unsigned.';
  else if (platform !== 'win32') reason = 'Launch at sign-in is unavailable on this platform. Use your desktop environment’s startup settings.';
  const options = { path: process.execPath, args: [], name: 'RSSMonster Client' };
  return {
    supported: !reason, reason,
    get: () => app.getLoginItemSettings(options).openAtLogin,
    set: enabled => {
      app.setLoginItemSettings({ ...options, openAtLogin: enabled, enabled });
      if (app.getLoginItemSettings(options).openAtLogin !== enabled) throw new Error('The operating system did not apply the sign-in setting.');
    }
  };
};
