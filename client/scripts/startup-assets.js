import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { brotliCompressSync, constants, gzipSync } from 'node:zlib';
import { SHELL_MEDIA_QUERY } from '../src/config/responsiveLayout.js';

const asset = /^assets\/[\w.-]+\.(js|css)$/;

// Read final bytes from disk so the encoded representations match Vite's output exactly.
export async function compressAssets(directory, files) {
  for (const file of files.filter(name => asset.test(name))) {
    const path = join(directory, file);
    const bytes = await readFile(path);
    await writeFile(path + '.br', brotliCompressSync(bytes, { params: { [constants.BROTLI_PARAM_QUALITY]: 5 } }));
    await writeFile(path + '.gz', gzipSync(bytes));
  }
}

export function shellHints(files, base) {
  const urls = pattern => JSON.stringify(files.filter(name => asset.test(name) && pattern.test(name))
    .map(name => base + name)).replaceAll('<', '\\u003c');
  const shared = urls(/^assets\/(AppShell|authenticatedShell|shell-shared)-/);
  const mobile = urls(/^assets\/mobileShell-/);
  const desktop = urls(/^assets\/DesktopToolbar-/);
  // A cookie is only a loading hint. Do not fetch account data or execute the shell here.
  return `try {
    if (/(?:^|; *)rssmonster-v3-token=[^;]/.test(document.cookie)) {
      for (const url of ${shared}.concat(matchMedia('${SHELL_MEDIA_QUERY.DESKTOP}').matches ? ${desktop} : ${mobile})) {
        const link = document.createElement('link');
        const style = url.endsWith('.css');
        link.rel = style ? 'preload' : 'modulepreload';
        if (style) link.as = 'style';
        link.crossOrigin = '';
        link.href = url;
        document.head.append(link);
      }
    }
  } catch {}`;
}

export function startupAssets() {
  let base;
  return {
    name: 'startup-assets',
    apply: 'build',
    configResolved(config) { base = config.base; },
    transformIndexHtml: {
      order: 'post',
      handler(html, { bundle }) {
        const script = shellHints(Object.keys(bundle), base);
        return html.replace('<!-- authenticated-shell-hints -->', () => `<script>${script}</script>`);
      }
    },
    writeBundle({ dir }, bundle) { return compressAssets(dir, Object.keys(bundle)); }
  };
}
