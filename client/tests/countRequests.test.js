import { afterEach, expect, it, vi } from 'vitest';
import { BroadcastChannel } from 'node:worker_threads';
import { requestCounts } from '../src/services/countRequests.js';

const account = { userId: 5, apiOrigin: 'https://reader.example/api' };
const locks = new Set();
const mockTabs = () => {
  vi.stubGlobal('BroadcastChannel', BroadcastChannel);
  vi.stubGlobal('navigator', { locks: { async request(key, options, run) {
    if (locks.has(key)) return run(null);
    locks.add(key);
    try { return await run({ name: key }); } finally { locks.delete(key); }
  } } });
};
afterEach(() => vi.unstubAllGlobals());

it('shares equivalent count reads across tabs and separates accounts and filters', async () => {
  mockTabs();
  const fetch = vi.fn(async () => ({ data: { unread: 10 } }));
  const counts = (who = account, scope = 'none') => requestCounts(who, scope, fetch);
  const responses = await Promise.all([counts(), counts(), counts({ ...account, userId: 6 }), counts(account, 'event')]);
  expect(fetch).toHaveBeenCalledTimes(3);
  expect(responses.map(response => response.data.unread)).toEqual([10, 10, 10, 10]);
  await counts();
  expect(fetch).toHaveBeenCalledTimes(4);
});

it('falls back to a fresh request when a peer fails and never shares an earlier snapshot', async () => {
  mockTabs();
  const fetch = vi.fn().mockRejectedValueOnce(new Error('lost')).mockResolvedValue({ data: 2 });
  const result = await Promise.allSettled([requestCounts(account, 'folders', fetch), requestCounts(account, 'folders', fetch)]);
  expect(result.map(item => item.status)).toEqual(['rejected', 'fulfilled']);
  expect(fetch).toHaveBeenCalledTimes(2);
});

it('does not dispatch under a replacement session while collecting peers', async () => {
  mockTabs();
  const fetch = vi.fn();
  const { default: api } = await import('../src/api/client.js');
  const headers = api.defaults.headers.common;
  const previous = headers.Authorization;
  try {
    const pending = requestCounts(account, 'folders', fetch);
    headers.Authorization = 'changed';
    await expect(pending).rejects.toThrow('account changed');
    expect(fetch).not.toHaveBeenCalled();
  } finally { headers.Authorization = previous; }
});

it('shares throttling guidance instead of dispatching a redundant request from a waiting tab', async () => {
  mockTabs();
  const response = { status: 429, headers: { 'retry-after': '60' } };
  const fetch = vi.fn().mockRejectedValue({ response });
  const result = await Promise.allSettled([requestCounts(account, 'folders', fetch), requestCounts(account, 'folders', fetch)]);
  expect(fetch).toHaveBeenCalledOnce();
  for (const outcome of result) expect(outcome).toMatchObject({ status: 'rejected', reason: { response } });
});
