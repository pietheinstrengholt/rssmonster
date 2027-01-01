import { fileURLToPath } from 'node:url';

export const createDesktopTray = ({ Tray, Menu, nativeImage, window, settings, changeServer, quit, platform = process.platform }) => {
  let tray;
  let stopped = false;
  const open = () => {
    if (stopped || window.isDestroyed()) return;
    if (window.isMinimized()) window.restore();
    window.show();
    window.focus();
  };
  const runAction = action => void Promise.resolve().then(action).catch(error => {
    console.error('Desktop tray action failed:', error);
    render();
  });
  const render = () => {
    if (!tray || stopped) return;
    const { settings: configuration, capabilities } = settings.get();
    const toggle = (label, key, enabled = true) => ({
      label, type: 'checkbox', checked: configuration[key], enabled,
      click: item => runAction(() => settings.update({
        ...settings.get().settings, [key]: item.checked,
        ...(key === 'continueInTray' && !item.checked ? { startMinimized: false } : {})
      }))
    });
    tray.setToolTip('RSSMonster Client');
    tray.setContextMenu(Menu.buildFromTemplate([
      { label: 'Open RSSMonster Client', click: open },
      { label: 'Change server…', click: () => runAction(changeServer) },
      { type: 'separator' },
      toggle('Continue in tray', 'continueInTray'),
      toggle('Start minimized', 'startMinimized', configuration.continueInTray),
      toggle('Launch at sign-in', 'launchAtLogin', capabilities.login),
      { type: 'separator' }, { label: 'Quit RSSMonster Client', click: quit }
    ]));
  };
  try {
    const icon = nativeImage.createFromPath(fileURLToPath(new URL('./resources/tray.png', import.meta.url))).resize({ width: platform === 'darwin' ? 18 : 24 });
    if (icon.isEmpty()) throw new Error('Desktop tray icon is unavailable.');
    if (platform === 'darwin') icon.setTemplateImage(true);
    tray = new Tray(icon);
    tray.on('click', open);
    tray.on('double-click', open);
    render();
  } catch (error) {
    console.error('System tray unavailable; closing the window will quit:', error);
    tray?.destroy();
    tray = undefined;
  }
  const close = event => {
    if (!stopped && tray && settings.get().settings.continueInTray) { event.preventDefault(); window.hide(); }
  };
  window.on('close', close);
  return {
    available: () => Boolean(tray) && !stopped,
    open,
    applySettings: () => { if (!settings.get().settings.continueInTray) open(); render(); },
    stop: () => {
      stopped = true;
      window.removeListener('close', close);
      tray?.destroy();
      tray = undefined;
    }
  };
};
