import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { brotliCompressSync, gzipSync } from 'node:zlib';
import express from 'express';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import request from 'supertest';
import {
  IMMUTABLE_ASSET_CACHE_CONTROL,
  REVALIDATED_ENTRY_CACHE_CONTROL,
  createStaticMiddleware
} from '../../utils/staticCache.js';
import { serveServiceWorkerFallback } from '../../utils/serviceWorkerFallback.js';

let app;
let fixtureDirectory;

describe('production static cache headers', () => {
  beforeAll(async () => {
    fixtureDirectory = await mkdtemp(join(tmpdir(), 'rssmonster-static-cache-'));
    await mkdir(join(fixtureDirectory, 'assets'));
    await Promise.all([
      writeFile(join(fixtureDirectory, 'assets', 'index-AbCd1234.js'), 'export default true;'),
      writeFile(join(fixtureDirectory, 'assets', 'index-AbCd1234.js.gz'), gzipSync('export default true;')),
      writeFile(join(fixtureDirectory, 'assets', 'theme-AbCd1234.css'), 'body{}'),
      writeFile(join(fixtureDirectory, 'assets', 'theme-AbCd1234.css.gz'), gzipSync('body{}')),
      writeFile(join(fixtureDirectory, 'assets', 'theme-AbCd1234.css.br'), brotliCompressSync('body{}')),
      writeFile(join(fixtureDirectory, 'assets', 'plain.js'), 'plain'),
      writeFile(join(fixtureDirectory, 'index.html'), '<main>RSSMonster</main>'),
      writeFile(join(fixtureDirectory, 'sw.js'), 'self.skipWaiting();'),
      writeFile(join(fixtureDirectory, 'registerSW.js'), 'export default true;'),
      writeFile(join(fixtureDirectory, 'manifest.webmanifest'), '{}'),
      writeFile(join(fixtureDirectory, 'push-sw.js'), ''),
      writeFile(join(fixtureDirectory, 'robots.txt'), 'User-agent: *')
    ]);

    app = express();
    app.use(createStaticMiddleware(fixtureDirectory));
    app.get('/sw.js', serveServiceWorkerFallback);
    // This route verifies API responses remain outside the static cache policy.
    app.get('/api/example', (request, response) => response.json({ ok: true }));
  });

  afterAll(async () => {
    await rm(fixtureDirectory, { recursive: true, force: true });
  });

  it('serves compressed scripts with independent validators and the original MIME type', async () => {
    const path = '/assets/index-AbCd1234.js';
    const plain = await request(app).get(path).set('Accept-Encoding', 'identity');
    expect(plain.text).toBe('export default true;');
    expect(plain.headers.vary).toContain('Accept-Encoding');
    const encoded = await request(app).get(path + '?v=1').set('Accept-Encoding', 'gzip');
    expect(encoded.headers['content-encoding']).toBe('gzip');
    expect(encoded.text).toBe(plain.text);
    expect(encoded.headers['content-type']).toBe(plain.headers['content-type']);
    expect(encoded.headers.etag).not.toBe(plain.headers.etag);
    expect(encoded.headers.vary).toContain('Accept-Encoding');
    expect(encoded.headers['cache-control']).toBe(IMMUTABLE_ASSET_CACHE_CONTROL);
    await request(app).get(path).set('Accept-Encoding', 'gzip').set('If-None-Match', encoded.headers.etag).expect(304);
  });

  it('negotiates Brotli for styles and respects explicit quality and range requests', async () => {
    const path = '/assets/theme-AbCd1234.css';
    const head = await request(app).head(path).set('Accept-Encoding', 'br, gzip');
    expect(head.headers['content-encoding']).toBe('br');
    expect(head.headers['content-type']).toMatch(/^text\/css/);
    const gzip = await request(app).get(path).set('Accept-Encoding', 'br;q=0, gzip');
    expect(gzip.headers['content-encoding']).toBe('gzip');
    expect(gzip.text).toBe('body{}');
    const range = await request(app).get(path).set('Accept-Encoding', 'gzip').set('Range', 'bytes=0-3');
    expect(range.status).toBe(206);
    expect(range.text).toBe('body');
    expect(range.headers['content-encoding']).toBeUndefined();
  });

  it('falls back for uncompressed builds and leaves API and control files alone', async () => {
    const plain = await request(app).get('/assets/plain.js').set('Accept-Encoding', 'br, gzip');
    expect(plain.text).toBe('plain');
    expect(plain.headers['content-encoding']).toBeUndefined();
    await request(app).get('/assets/missing.js').set('Accept-Encoding', 'gzip').expect(404);
    for (const path of ['/api/example', '/sw.js', '/']) {
      const response = await request(app).get(path).set('Accept-Encoding', 'gzip');
      expect(response.headers['content-encoding']).toBeUndefined();
    }
  });

  it('serves Vite assets with an immutable one-year policy and validators', async () => {
    const response = await request(app).get('/assets/index-AbCd1234.js');

    expect(response.status).toBe(200);
    expect(response.headers['cache-control']).toBe(IMMUTABLE_ASSET_CACHE_CONTROL);
    expect(response.headers.etag).toBeTruthy();
    expect(response.headers['last-modified']).toBeTruthy();
  });

  it.each([
    '/index.html',
    '/sw.js',
    '/registerSW.js',
    '/manifest.webmanifest',
    '/push-sw.js'
  ])('serves the PWA control file %s with revalidation', async filePath => {
    const response = await request(app).get(filePath);

    expect(response.status).toBe(200);
    expect(response.headers['cache-control']).toBe(REVALIDATED_ENTRY_CACHE_CONTROL);
    expect(response.headers.etag).toBeTruthy();
    expect(response.headers['last-modified']).toBeTruthy();
  });

  it('serves the built service worker before the development retirement fallback', async () => {
    const response = await request(app).get('/sw.js');

    expect(response.text).toBe('self.skipWaiting();');
    expect(response.text).not.toContain('self.registration.unregister()');
  });

  it('does not apply immutable caching to unrelated root files', async () => {
    const response = await request(app).get('/robots.txt');

    expect(response.status).toBe(200);
    expect(response.headers['cache-control']).not.toContain('immutable');
  });

  it('does not apply immutable caching to API responses', async () => {
    const response = await request(app).get('/api/example');

    expect(response.status).toBe(200);
    expect(response.headers['cache-control']).toBeUndefined();
  });
});
