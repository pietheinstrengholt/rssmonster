// Exercise the shipped app from outside the repository with a disposable profile.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { copyFile, mkdir, mkdtemp, readFile, readdir, rename, rm, stat, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { verifyPackagedRuntime } from '../verify-package.js';

const portable = process.argv.includes('--portable');
const defaults = {
  linux: 'linux-unpacked/rssmonster-client',
  win32: 'win-unpacked/RSSMonster Client.exe',
  darwin: `mac${process.arch === 'arm64' ? '-arm64' : ''}/RSSMonster Client.app/Contents/MacOS/RSSMonster Client`
};
const artifact = process.argv.slice(2).find(arg => arg !== '--portable');
if (portable && (process.platform !== 'win32' || !artifact)) throw new Error('Provide the Windows portable executable on Windows.');
let executable = path.resolve(artifact || path.join('release', defaults[process.platform]));
if ((await stat(executable)).isDirectory()) {
  await verifyPackagedRuntime(executable);
  console.log('Packaged resources verified');
  process.exit(0);
}

const directory = await mkdtemp(path.join(tmpdir(), 'rssmonster-package-'));
const folder = path.join(directory, 'Portable RSSMonster');
let profile = portable ? path.join(folder, 'client-data') : path.join(directory, 'profile');
const appData = path.join(directory, 'AppData');
const fixture = createServer((req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  if (req.url === '/api/auth/configuration') {
    res.setHeader('Content-Type', 'application/json');
    return res.end(JSON.stringify({ registrationEnabled: false, localAuthEnabled: true, oidcEnabled: false }));
  }
  res.setHeader('Content-Type', 'text/html');
  res.end('<title>RSSMonster fixture</title><meta name="apple-mobile-web-app-title" content="RSSMonster"><div id="app"><main class="app-root">Ready</main></div>');
});

const run = async (address, restart) => {
  // The portable launcher does not forward stdout. Read Chromium's assigned port from the profile.
  const portFile = path.join(profile, 'DevToolsActivePort');
  await rm(portFile, { force: true });
  const args = ['--remote-debugging-port=0'];
  if (!portable) args.push('--user-data-dir=' + profile);
  const child = spawn(executable, args, {
    cwd: directory, stdio: ['ignore', 'ignore', 'inherit'],
    env: { ...process.env, APPDATA: appData, XDG_CONFIG_HOME: directory, APPIMAGE_EXTRACT_AND_RUN: '1' }
  });
  const timeout = AbortSignal.timeout(60000);
  const exited = once(child, 'exit');
  const stop = () => child.kill();
  timeout.addEventListener('abort', stop, { once: true });
  const sockets = [];
  const page = async prefix => {
    while (child.exitCode === null && child.signalCode === null) {
      timeout.throwIfAborted();
      const port = await readFile(portFile, 'utf8').then(text => Number(text.split('\n')[0]), () => 0);
      if (port) {
        const targets = await fetch('http://127.0.0.1:' + port + '/json/list', { signal: timeout })
          .then(response => response.json(), () => []);
        const target = targets.find(item => item.type === 'page' && item.url.startsWith(prefix));
        if (target) {
          const socket = new WebSocket(target.webSocketDebuggerUrl);
          sockets.push(socket);
          await once(socket, 'open', { signal: timeout });
          while (!await evaluate(socket, `location.href.startsWith('${prefix}') && document.readyState === 'complete'`)) {
            await delay(50);
          }
          return socket;
        }
      }
      await delay(100);
    }
    throw new Error('App exited before loading ' + prefix);
  };
  let id = 0;
  const evaluate = async (socket, expression) => {
    socket.send(JSON.stringify({ id: ++id, method: 'Runtime.evaluate', params: { expression, returnByValue: true } }));
    const [event] = await once(socket, 'message', { signal: timeout });
    const result = JSON.parse(event.data);
    assert.equal(result.id, id);
    assert.ok(!result.error && !result.result.exceptionDetails, event.data);
    return result.result.result.value;
  };
  try {
    const setup = await page('file:');
    if (!restart) {
      await evaluate(setup, `document.querySelector('#server').value = '${address}'; document.querySelector('form').requestSubmit()`);
    }
    const reader = await page(address);
    assert.equal(await evaluate(reader, 'typeof process'), 'undefined');
    assert.equal(await evaluate(reader, 'document.title'), 'RSSMonster fixture');
    if (!restart) await evaluate(reader, "document.cookie = 'rssmonster-v3-token=fixture; Max-Age=3600; Path=/; SameSite=Strict'");
    assert.equal(await evaluate(reader, 'document.cookie'), 'rssmonster-v3-token=fixture');
    const settings = path.join(profile, 'desktop-client.json');
    while (!(await stat(settings).catch(() => null))) {
      timeout.throwIfAborted();
      await delay(50);
    }
    assert.equal(JSON.parse(await readFile(settings, 'utf8')).serverUrl, address);
    setup.send(JSON.stringify({ id: ++id, method: 'Page.close' }));
    assert.equal((await exited)[0], 0);
    const files = await readdir(profile);
    for (const name of ['models', 'rssmonster.sqlite', 'secrets.json']) assert.ok(!files.includes(name), name);
    if (portable) await assert.rejects(stat(path.join(appData, 'RSSMonster Client')), { code: 'ENOENT' });
    console.log(restart ? 'Packaged session restored after restart' : 'Packaged startup, connection and shutdown passed');
  } finally {
    timeout.removeEventListener('abort', stop);
    for (const socket of sockets) socket.close();
    if (child.exitCode === null && child.signalCode === null) child.kill();
    await exited;
  }
};

try {
  await mkdir(profile, { recursive: true });
  await mkdir(appData);
  if (portable) {
    await copyFile(executable, path.join(folder, 'RSSMonster Client.exe'));
    executable = path.join(folder, 'RSSMonster Client.exe');
  }
  // Exercise import of the previous release's preferences and close-to-exit behaviour.
  const legacy = path.join(path.dirname(profile), portable ? 'data' : 'RSSMonster');
  await mkdir(legacy);
  await writeFile(path.join(legacy, 'desktop-settings.json'), JSON.stringify({
    automaticRefresh: true, refreshIntervalMinutes: 15, continueInTray: false, launchAtLogin: false, startMinimized: false
  }));
  fixture.listen(0, '127.0.0.1');
  await once(fixture, 'listening');
  const address = 'http://127.0.0.1:' + fixture.address().port + '/';
  await run(address, false);
  assert.deepEqual(await readdir(legacy), ['desktop-settings.json']);
  if (portable) {
    const moved = path.join(directory, 'Moved Portable RSSMonster');
    // Windows may briefly retain a handle after the portable launcher exits.
    for (let attempt = 0; ; attempt++) {
      try {
        await rename(folder, moved);
        break;
      } catch (error) {
        if (!['EPERM', 'EBUSY'].includes(error.code) || attempt >= 20) throw error;
        await delay(250);
      }
    }
    executable = path.join(moved, 'RSSMonster Client.exe');
    profile = path.join(moved, 'client-data');
  }
  await run(address, true);
} finally {
  fixture.close();
  await rm(directory, { recursive: true, force: true, maxRetries: 5 });
}
