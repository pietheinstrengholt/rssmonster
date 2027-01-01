import { applePush } from '../services/push/applePush.js';

// Streams carry invalidations only. Each tab reloads its own grouped, authorized counts.
const subscribers = new Map();
const accountScope = ({ userId, accountKey, passwordChangedAt }) =>
  JSON.stringify([userId, accountKey, passwordChangedAt ?? null]);

export const streamOverviewEvents = (req, res) => {
  // The client may have navigated away during asynchronous authentication.
  if (res.destroyed) return;
  const { userId, accountKey, exp } = req.userData;
  if (!userId || !accountKey) return res.sendStatus(401);

  const key = accountScope(req.userData);
  const clients = subscribers.get(key) ?? new Set();
  subscribers.set(key, clients);
  clients.add(res);
  res.set({
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-store, no-transform',
    'X-Accel-Buffering': 'no'
  });

  // Refresh authorization periodically and never keep a stream past token expiry.
  const lifetime = 15 * 60 * 1000;
  const expiry = setTimeout(() => res.end(), exp ? Math.min(lifetime, exp * 1000 - Date.now()) : lifetime).unref();
  const heartbeat = setInterval(() => {
    if (!res.write(': keep-alive\n\n')) res.destroy();
  }, 25000).unref();
  res.once('close', () => {
    clearTimeout(expiry);
    clearInterval(heartbeat);
    clients.delete(res);
    if (!clients.size) subscribers.delete(key);
  });
  res.flushHeaders();
};

export const notifyOverviewChange = user => {
  applePush.badgeChanged(user.userId);
  for (const client of subscribers.get(accountScope(user)) ?? []) {
    if (!client.write('event: counts-changed\ndata: {}\n\n')) client.destroy();
  }
};

export const closeOverviewStreams = server => {
  for (const clients of subscribers.values()) {
    for (const client of clients) {
      if (client.req.socket.server === server) client.end();
    }
  }
};
