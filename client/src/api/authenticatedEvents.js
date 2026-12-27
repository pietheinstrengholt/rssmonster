import { readServerEvents } from './serverEvents.js';
import api from './client.js';

// Capture the initiating session so reconnects never switch accounts.
export function openAuthenticatedEvents(url, authorization = api.defaults.headers.common.Authorization) {
  const listeners = new Map();
  let abortController = null;
  let closed = false;
  let reconnectDelayMs = 3000;
  let reconnectTimer = null;
  let terminalEventReceived = false;

  // Delivers one parsed server event through the EventSource-compatible interface.
  const dispatchEvent = (type, data = '', error = null) => {
    const event = { data, error, type };
    const propertyHandler = eventStream[`on${type}`];

    if (typeof propertyHandler === 'function') {
      propertyHandler(event);
    }

    for (const listener of listeners.get(type) || []) {
      listener(event);
    }
  };

  // Schedules the same automatic reconnect behavior expected from EventSource.
  const scheduleReconnect = () => {
    if (closed || terminalEventReceived || reconnectTimer) return;

    reconnectTimer = setTimeout(() => {
      reconnectTimer = null;
      connect();
    }, reconnectDelayMs);
  };

  // Opens an authenticated fetch stream without exposing credentials in its URL.
  const connect = async () => {
    abortController = new AbortController();
    const headers = { Accept: 'text/event-stream' };

    if (authorization) {
      headers.Authorization = authorization;
    }

    try {
      const response = await fetch(url, {
        headers,
        signal: abortController.signal
      });

      if (closed) return;
      if (!response.ok) {
        const error = new Error(`Event stream failed with status ${response.status}`);
        error.retryable = response.status >= 500;
        throw error;
      }

      dispatchEvent('open');
      await readServerEvents(response.body, {
        signal: abortController.signal,
        onRetry(delay) { reconnectDelayMs = delay; },
        onEvent({ event, data }) {
          terminalEventReceived = event === 'done' || event === 'error';
          dispatchEvent(event, data);
        }
      });

      if (!closed && !terminalEventReceived) {
        dispatchEvent('error');
        scheduleReconnect();
      }
    } catch (error) {
      if (closed || terminalEventReceived || error?.name === 'AbortError') return;

      dispatchEvent('error', '', error);
      if (error?.retryable !== false) {
        scheduleReconnect();
      }
    }
  };

  const eventStream = {
    onerror: null,
    onmessage: null,
    onopen: null,

    // Registers a handler for a named SSE event.
    addEventListener(type, listener) {
      if (!listeners.has(type)) {
        listeners.set(type, new Set());
      }
      listeners.get(type).add(listener);
    },

    // Closes the active request and prevents future reconnects.
    close() {
      closed = true;
      clearTimeout(reconnectTimer);
      reconnectTimer = null;
      abortController?.abort();
    },

    // Removes a previously registered named SSE event handler.
    removeEventListener(type, listener) {
      listeners.get(type)?.delete(listener);
    }
  };

  connect();
  return eventStream;
}
