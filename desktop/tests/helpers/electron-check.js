import { app, shell } from 'electron';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { readFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

app.disableHardwareAcceleration();
const directory = process.env.RSSMONSTER_TEST_DIRECTORY;
app.setPath('userData', directory);
const file = path.join(directory, 'desktop-client.json');
const restart = existsSync(file);
const saved = () => JSON.parse(readFileSync(file, 'utf8')).serverUrl;
const authorizationUrl = 'https://id.example.org/authorize?state=fixture';
const fixture = async port => {
  const server = createServer((req, res) => {
    if (req.url === '/api/auth/configuration') {
      res.setHeader('Content-Type', 'application/json');
      return res.end(JSON.stringify({ registrationEnabled: false, localAuthEnabled: true, oidcEnabled: true }));
    }
    if (req.method === 'POST' && req.url === '/api/auth/oidc/link') {
      res.setHeader('Location', authorizationUrl);
      return res.end(JSON.stringify({ authorizationUrl }));
    }
    if (req.url === '/missing') res.statusCode = 404;
    res.setHeader('Content-Type', 'text/html');
    if (req.url === '/other') return res.end('<title>Other application</title><div id="app"></div>');
    res.end('<meta name="apple-mobile-web-app-title" content="RSSMonster"><div id="app"><div class="app-root"><a target="_blank" href="https://publisher.example/article">Article</a></div></div>');
  });
  server.listen(port, '127.0.0.1');
  await once(server, 'listening');
  return 'http://127.0.0.1:' + server.address().port + '/';
};
const address = await fixture(restart ? Number(new URL(saved()).port) : 0);
const other = await fixture(0);
const waitFor = async check => {
  for (let attempt = 0; attempt < 200; attempt++) {
    if (await check()) return;
    await delay(25);
  }
  throw new Error('Timed out waiting for ' + check);
};
const timeout = setTimeout(() => app.exit(1), 30000);
app.once('browser-window-created', async (_event, window) => {
  try {
    const setup = window.webContents;
    const remote = () => window.contentView.children[0]?.webContents;
    const submit = url => setup.executeJavaScript(`document.querySelector('#server').value = '${url}'; document.querySelector('form').requestSubmit()`);
    const change = async () => {
      const loaded = once(setup, 'did-finish-load');
      remote().sendInputEvent({ type: 'keyDown', keyCode: ',', modifiers: ['control'] });
      await loaded;
    };
    if (!restart) {
      await once(setup, 'did-finish-load');
      assert.equal(await setup.executeJavaScript('typeof process'), 'undefined');
      for (const invalid of ['missing', 'api/auth/configuration', 'other']) {
        const failed = once(setup, 'did-finish-load');
        await submit(address + invalid);
        await failed;
        assert.equal(await setup.executeJavaScript("document.querySelector('button').textContent"), 'Retry');
        assert.equal(existsSync(file), false, invalid);
      }
      await submit(address);
    }
    await waitFor(() => remote()?.getURL() === address);
    assert.equal(await remote().executeJavaScript('typeof process'), 'undefined');
    assert.equal(saved(), address);
    if (!restart) {
      await remote().executeJavaScript("document.cookie = 'rssmonster-v3-token=fixture; Max-Age=3600; SameSite=Strict; Path=/'");
      let opened;
      shell.openExternal = async url => { opened = url; };
      await remote().executeJavaScript("document.querySelector('a').click()");
      await waitFor(() => opened === 'https://publisher.example/article');
      assert.equal(remote().getURL(), address);
      // Stand in for the provider without sending any traffic off the test machine.
      const requests = remote().session.webRequest;
      requests.onBeforeRequest({ urls: ['https://id.example.org/*'] }, (details, callback) => {
        assert.equal(details.url, authorizationUrl);
        callback({ redirectURL: address + 'api/auth/oidc/callback?code=fixture' });
      });
      await remote().executeJavaScript(`fetch('/api/auth/oidc/link', { method: 'POST' })
        .then(response => response.json()).then(result => location.assign(result.authorizationUrl))`);
      await waitFor(() => remote()?.getURL() === address + 'api/auth/oidc/callback?code=fixture');
      requests.onBeforeRequest(null);
      await change();
      const errorPage = once(setup, 'did-finish-load');
      await submit(other + 'missing');
      await errorPage;
      assert.equal(saved(), address);
      assert.equal(await setup.executeJavaScript("document.querySelector('#previous').hidden"), false);
      await submit(other);
      await waitFor(() => remote()?.getURL() === other);
      assert.equal(await remote().executeJavaScript('document.cookie'), '');
      await change();
      await submit(address);
      await waitFor(() => remote()?.getURL() === address);
    }
    assert.equal(await remote().executeJavaScript('document.cookie'), 'rssmonster-v3-token=fixture');
    console.log(restart ? 'Session restored after restart' : 'Recovery, external links and server isolation passed');
    clearTimeout(timeout);
    app.quit();
  } catch (error) {
    console.error(error);
    app.exit(1);
  }
});
await import('../../main.js');
