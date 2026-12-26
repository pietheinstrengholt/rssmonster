import api from '../api/client.js';
import { randomUUID } from '../utils/uuid.js';

// Only participants registered before dispatch can consume the snapshot.
// An assignment made during the request needs a later server read.
const collectParticipants = async (channel, fetch) => {
  const participants = [];
  channel.onmessage = ({ data }) => {
    if (data.join) participants.push(data.join);
  };
  await new Promise(resolve => setTimeout(resolve, 45));
  channel.onmessage = null;
  let response;
  let throttled;
  try {
    response = await fetch();
    return response;
  } catch (error) {
    if (error.response?.status === 429) throttled = { 'retry-after': error.response.headers?.['retry-after'] };
    throw error;
  } finally {
    if (participants.length) channel.postMessage({ participants, data: response?.data, throttled });
  }
};

const follow = channel => new Promise(resolve => {
  const join = randomUUID();
  const timer = setTimeout(resolve, 400);
  channel.onmessage = ({ data }) => {
    if (!data.participants?.includes(join)) return;
    clearTimeout(timer);
    resolve(data);
  };
  channel.postMessage({ join });
});

export async function requestCounts(account, scope, request) {
  if (!account?.userId || !account.apiOrigin || !navigator.locks || typeof BroadcastChannel === 'undefined') return request();
  const token = api.defaults.headers.common.Authorization;
  const fetch = () => {
    if (api.defaults.headers.common.Authorization !== token) throw new Error('The article account changed.');
    return request();
  };
  const key = JSON.stringify(['rssmonster-counts', account.apiOrigin, account.userId, account.accountKey, scope]);
  let dispatched = false;
  try {
    return await navigator.locks.request(key, { ifAvailable: true }, async lock => {
      const channel = new BroadcastChannel(key);
      try {
        if (lock) {
          dispatched = true;
          return await collectParticipants(channel, fetch);
        }
        const result = await follow(channel);
        if (result?.throttled) {
          dispatched = true;
          throw Object.assign(new Error('Count requests are rate limited.'), {
            response: { status: 429, headers: result.throttled }
          });
        }
        if (result?.data != null) return { data: result.data };
      } finally {
        channel.close();
      }
      dispatched = true;
      return fetch();
    });
  } catch (error) {
    // Storage restrictions can disable browser coordination. Never replay a failed HTTP request here.
    if (dispatched) throw error;
    return fetch();
  }
}
