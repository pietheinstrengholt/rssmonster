// Retry-After accepts either delay seconds or an HTTP date.
export function retryAfterMs(error) {
  const value = error.response?.headers?.['retry-after'];
  if (!value) return 0;
  const delay = /^\d+$/.test(value) ? Number(value) * 1000 : Date.parse(value) - Date.now();
  return Number.isFinite(delay) ? Math.min(2147483647, Math.max(0, delay)) : 0;
}
