import test from 'node:test';
import assert from 'node:assert/strict';
import { isServerUrl, sameServer, validateServer, externalLink, serverPartition, createNavigationPolicy } from '../connection.js';

test('desktop accepts server URLs without credentials and limits HTTP to loopback', () => {
  for (const url of ['https://rss.example.org', 'http://localhost:3000', 'http://127.0.0.1:8080']) {
    assert.ok(isServerUrl(url));
  }
  for (const url of ['http://rss.example.org', 'file:///tmp/test', 'https://user:pass@example.org', 'https://example.org/?token=test', 'invalid']) {
    assert.equal(isServerUrl(url), false);
  }
});

test('navigation stays on the selected server origin', () => {
  const server = 'https://reader.example.org';
  assert.ok(sameServer(server + '/login', server));
  for (const url of ['https://reader.example.org.example.com', 'https://reader.example.org:4433', 'file:///tmp/test', 'http://reader.example.org']) {
    assert.equal(sameServer(url, server), false);
  }
  assert.equal(sameServer(server, null), false);
});

test('probe the public authentication configuration without credentials or redirects', async () => {
  const request = async (url, options) => {
    assert.equal(url, 'https://reader.example.org/api/auth/configuration');
    assert.equal(options.credentials, 'omit');
    assert.equal(options.redirect, 'error');
    return Response.json({ localAuthEnabled: false, oidcEnabled: true, registrationEnabled: false });
  };
  assert.equal((await validateServer('https://reader.example.org/', request)).oidcEnabled, true);
});

test('reject unrelated pages, disabled authentication, failed responses and unreachable servers', async () => {
  for (const response of [new Response('<html>'), Response.json({}), Response.json({ localAuthEnabled: false, oidcEnabled: false, registrationEnabled: false }), new Response(null, { status: 503 })]) {
    await assert.rejects(validateServer('https://reader.example.org/', async () => response), /RSSMonster/);
  }
  await assert.rejects(validateServer('https://reader.example.org/', async () => { throw new Error('network'); }), /reach/);
});

test('session partition is stable and separates ports on the same host', () => {
  const partition = serverPartition('https://rss.example.org');
  assert.match(partition, /^persist:/);
  assert.equal(partition, serverPartition('https://rss.example.org:443/'));
  assert.notEqual(partition, serverPartition('https://rss.example.org:8443'));
});

test('external articles only open as credential-free HTTP or HTTPS links', () => {
  assert.equal(externalLink('https://publisher.example/article?q=abc#title'), true);
  for (const url of ['file:///tmp/test', 'javascript:void(0)', 'https://user:pass@example.org', 'bad']) assert.equal(externalLink(url), false);
});

test('provider navigation is confined to the login redirect and its callback', () => {
  const root = 'https://reader.example.org';
  const provider = 'https://auth.example.org';
  const { allow } = createNavigationPolicy(root, true);
  assert.equal(allow(provider, true), false);
  assert.ok(allow(root + '/api/auth/oidc/login'));
  assert.equal(allow('http://auth.example.org', true), false);
  assert.ok(allow(provider + '/authorize', true));
  assert.ok(allow(provider + '/sign-in'));
  assert.equal(allow('https://other.example.org/', true), false);
  assert.ok(allow(root + '/api/auth/oidc/callback?code=test'));
  assert.equal(allow(provider, true), false);
  const local = createNavigationPolicy(root, false);
  local.allow(root + '/api/auth/oidc/login');
  assert.equal(local.allow(provider, true), false);
});

test('linking allows only the exact destination returned by a successful link request, once', () => {
  const root = 'https://reader.example.org';
  const link = 'https://id.example.org/authorize?state=one';
  const policy = createNavigationPolicy(root, true);
  const response = { method: 'POST', url: root + '/api/auth/oidc/link', statusCode: 200, responseHeaders: { Location: [link] } };
  for (const invalid of [{ statusCode: 401 }, { method: 'GET' }, { url: 'https://other.example.org/api/auth/oidc/link' }]) {
    policy.observeLink({ ...response, ...invalid });
    assert.equal(policy.allow(link), false);
  }
  policy.observeLink(response);
  assert.equal(policy.allow(link + 'x'), false);
  policy.observeLink(response);
  assert.ok(policy.allow(link));
  assert.ok(policy.allow('https://id.example.org/sign-in'));
  assert.ok(policy.allow(root + '/api/auth/oidc/callback?code=example'));
  assert.equal(policy.allow(link), false);
  const disabled = createNavigationPolicy(root, false);
  disabled.observeLink(response);
  assert.equal(disabled.allow(link), false);
});
