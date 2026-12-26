import { readServerEvents } from './serverEvents.js';
import api from './client';

const AGENT_TIMEOUT_MS = 60000;
const MAX_CONVERSATION_MESSAGES = 13;
const MAX_CONVERSATION_MESSAGE_CHARACTERS = 1200;

const renderedHtmlToText = html => {
  const document = new DOMParser().parseFromString(String(html || ''), 'text/html');
  return (document.body.textContent || '').replace(/\s+/g, ' ').trim();
};

export const compactAgentMessages = messages => messages
  .filter(message => message?.role === 'user' || message?.role === 'assistant')
  .slice(-MAX_CONVERSATION_MESSAGES)
  .map(message => ({
    role: message.role,
    content: (message.role === 'assistant'
      ? message.historyContent ?? renderedHtmlToText(message.content)
      : String(message.content ?? '').trim()
    ).slice(0, MAX_CONVERSATION_MESSAGE_CHARACTERS)
  }))
  .filter(message => message.content);

/**
 * Streams a chat response and resolves with the authoritative final output.
 */
export const sendChatMessages = async (messages, { onEvent, signal } = {}) => {
  signal?.throwIfAborted();
  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), AGENT_TIMEOUT_MS);
  const abort = () => controller.abort();
  signal?.addEventListener('abort', abort, { once: true });

  try {
    const response = await api.post('/agent', {
      messages: compactAgentMessages(messages)
    }, {
      adapter: 'fetch',
      headers: {
        Accept: 'text/event-stream'
      },
      responseType: 'stream',
      signal: controller.signal,
      timeout: AGENT_TIMEOUT_MS
    });

    if (!response.data) throw new Error('Agent response stream is unavailable');

    let finalOutput;
    await readServerEvents(response.data, {
      signal: controller.signal,
      onEvent({ event, data }) {
        const payload = JSON.parse(data);
        if (event === 'error') throw new Error(payload.error || 'Agent stream failed');
        if (event === 'complete') finalOutput = payload.output ?? '';
        onEvent?.({ event, data: payload });
      }
    });
    controller.signal.throwIfAborted();

    if (!finalOutput?.trim()) throw new Error('Incomplete Assistant response');
    return { data: { output: finalOutput } };
  } finally {
    controller.abort();
    window.clearTimeout(timeout);
    signal?.removeEventListener('abort', abort);
  }
};
