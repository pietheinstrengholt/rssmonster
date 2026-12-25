import express from 'express';
import { isAbsolute, relative, resolve, sep } from 'node:path';

export const IMMUTABLE_ASSET_CACHE_CONTROL = 'public, max-age=31536000, immutable';
export const REVALIDATED_ENTRY_CACHE_CONTROL = 'no-cache';

const REVALIDATED_ENTRY_FILES = new Set([
  'index.html',
  'manifest.webmanifest',
  'push-sw.js',
  'registerSW.js',
  'sw.js'
]);

// This function selects cache behavior only for Vite assets and root PWA control files.
export const cacheControlForStaticFile = (filePath, staticDirectory) => {
  const relativePath = relative(staticDirectory, filePath);

  if (!relativePath || relativePath === '..' || relativePath.startsWith(`..${sep}`)
    || isAbsolute(relativePath)) {
    return undefined;
  }

  const pathSegments = relativePath.split(sep);
  if (pathSegments[0] === 'assets' && pathSegments.length > 1) {
    return IMMUTABLE_ASSET_CACHE_CONTROL;
  }

  if (pathSegments.length === 1 && REVALIDATED_ENTRY_FILES.has(pathSegments[0])) {
    return REVALIDATED_ENTRY_CACHE_CONTROL;
  }

  return undefined;
};

// This function creates the Express static hook for the configured build directory.
export const createStaticCacheHeaders = (staticDirectory = resolve('dist')) =>
  (response, filePath) => {
    const cacheControl = cacheControlForStaticFile(filePath, staticDirectory);
    if (cacheControl) response.setHeader('Cache-Control', cacheControl);
  };

// Negotiate only generated scripts and styles. Keep their public URLs and original media types.
export const createStaticMiddleware = (directory = 'dist') => {
  const root = resolve(directory);
  const serve = express.static(root, { setHeaders: createStaticCacheHeaders(root) });
  return (req, res, next) => {
    const asset = /^\/assets\/[\w.-]+\.(js|css)$/.exec(req.path);
    if (!asset || !['GET', 'HEAD'].includes(req.method)) return serve(req, res, next);

    res.vary('Accept-Encoding');
    const encoding = !req.headers.range && req.acceptsEncodings('br', 'gzip', 'identity');
    if (!encoding || encoding === 'identity') return serve(req, res, next);

    const suffix = encoding === 'br' ? '.br' : '.gz';
    res.sendFile(req.path.slice(1) + suffix, {
      root,
      headers: {
        'Content-Type': asset[1] === 'js' ? 'text/javascript; charset=utf-8' : 'text/css; charset=utf-8',
        'Content-Encoding': encoding,
        'Cache-Control': IMMUTABLE_ASSET_CACHE_CONTROL
      }
    }, error => {
      if (error?.status === 404) return serve(req, res, next);
      if (error) next(error);
    });
  };
};
