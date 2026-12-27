import { gzip } from 'node:zlib';

// Compress serialized JSON only. Event streams and static files keep their own delivery paths.
export function compressReadingJson(req, res, next) {
  const send = res.send.bind(res);
  res.send = body => {
    if (typeof body !== 'string' || !res.get('Content-Type')?.startsWith('application/json') ||
      res.statusCode !== 200 || res.hasHeader('Content-Encoding') ||
      /\bno-transform\b/i.test(res.get('Cache-Control') || '') || Buffer.byteLength(body) < 1024) {
      return send(body);
    }

    res.vary('Accept-Encoding');
    if (!req.get('Accept-Encoding') || req.acceptsEncodings('gzip', 'identity') !== 'gzip') return send(body);

    gzip(body, { level: 4 }, (error, compressed) => {
      if (res.destroyed) return;
      if (error || compressed.length >= Buffer.byteLength(body)) return send(body);
      res.set('Content-Encoding', 'gzip');
      send(compressed);
    });
    return res;
  };
  next();
}
