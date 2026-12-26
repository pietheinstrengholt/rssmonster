import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runInNewContext } from 'node:vm';
import { brotliDecompressSync, gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { compressAssets, startupAssets } from '../scripts/startup-assets.js';

describe('production startup assets', () => {
  const bundle = Object.fromEntries([
    'AppShell-a.js', 'AppShell-b.css', 'authenticatedShell-c.js', 'shell-shared-d.js',
    'mobileShell-e.js', 'mobileShell-f.css', 'DesktopToolbar-g.js', 'Settings-h.js',
    'AppShell-a.js.map', 'AppShell-a.js.br'
  ].map(file => ['assets/' + file, {}]));

  async function linksFor(cookie, desktop) {
    const plugin = startupAssets();
    plugin.configResolved({ base: '/reader/' });
    const html = await readFile('index.html', 'utf8');
    const page = document.implementation.createHTMLDocument();
    page.documentElement.innerHTML = plugin.transformIndexHtml.handler(html, { bundle });
    const script = [...page.scripts].find(node => node.textContent.includes('modulepreload'));
    runInNewContext(script.textContent, {
      document: { cookie, head: page.head, createElement: name => page.createElement(name) },
      matchMedia: () => ({ matches: desktop })
    });
    return [...page.head.querySelectorAll('link[rel=modulepreload], link[rel=preload]')];
  }

  it.each(['', 'other_token=abc', 'token=; other=abc'])('leaves guests on the login path (%s)', async cookie => {
    expect(await linksFor(cookie, false)).toHaveLength(0);
  });

  it.each([true, false])('hints only the saved-session shell for the current layout (desktop %s)', async desktop => {
    const links = await linksFor('theme=dark; rssmonster-v3-token=test', desktop);
    const names = ['AppShell-a.js', 'AppShell-b.css', 'authenticatedShell-c.js', 'shell-shared-d.js',
      ...(desktop ? ['DesktopToolbar-g.js'] : ['mobileShell-e.js', 'mobileShell-f.css'])];
    expect(links.map(link => link.getAttribute('href'))).toEqual(names.map(name => '/reader/assets/' + name));
    for (const link of links) {
      expect(link.rel).toBe(link.href.endsWith('.css') ? 'preload' : 'modulepreload');
      if (link.rel === 'preload') expect(link.as).toBe('style');
      expect(link.crossOrigin).toBe('');
    }
  });

  it('encodes the final script and stylesheet bytes without changing the source or PWA controls', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'rssmonster-assets-'));
    try {
      await mkdir(join(directory, 'assets'));
      const files = ['assets/index-a.js', 'assets/AppShell-b.css', 'sw.js', 'assets/example.png'];
      const bytes = Buffer.from('/* café */'.repeat(100));
      for (const file of files) await writeFile(join(directory, file), bytes);
      await compressAssets(directory, files);
      for (const file of files.slice(0, 2)) {
        const path = join(directory, file);
        expect(await readFile(path)).toEqual(bytes);
        expect(gunzipSync(await readFile(path + '.gz'))).toEqual(bytes);
        expect(brotliDecompressSync(await readFile(path + '.br'))).toEqual(bytes);
      }
      for (const file of files.slice(2)) await expect(readFile(join(directory, file + '.br'))).rejects.toMatchObject({ code: 'ENOENT' });
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });
});
