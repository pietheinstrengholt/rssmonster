// Retry-After accepts either delay seconds or an HTTP date.
export function retryAfterMs(error) {
  const value = error.response?.headers?.['retry-after'];
  if (!value) return 0;
  const delay = /^\d+$/.test(value) ? Number(value) * 1000 : Date.parse(value) - Date.now();
  return Number.isFinite(delay) ? Math.min(2147483647, Math.max(0, delay)) : 0;
}

// Publisher throttling arrives as a discovery error with a separate upstream status.
export function requestLimitNotice(error) {
  if (error?.response?.status !== 429) return null;
  const delay = retryAfterMs(error);
  const retry = delay
    ? `Try again at ${new Date(Date.now() + delay).toLocaleTimeString()}.`
    : 'Please try again later.';
  return { delay, message: `RSSMonster request limit reached. ${retry}` };
}
