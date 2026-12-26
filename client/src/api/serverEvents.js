// Decode complete server-sent events. Each endpoint owns its payload and terminal events.
function parseBlock(block, onRetry) {
  let eventType = 'message';
  const dataLines = [];

  for (const line of block.split(/\r?\n/)) {
    if (!line || line.startsWith(':')) continue;

    const separatorIndex = line.indexOf(':');
    const field = separatorIndex === -1 ? line : line.slice(0, separatorIndex);
    const value = separatorIndex === -1
      ? ''
      : line.slice(separatorIndex + 1).replace(/^ /, '');

    if (field === 'event') {
      eventType = value || 'message';
    } else if (field === 'data') {
      dataLines.push(value);
    } else if (field === 'retry' && /^\d+$/.test(value)) {
      onRetry?.(Number(value));
    }
  }

  return dataLines.length ? { event: eventType, data: dataLines.join('\n') } : null;
}

export async function readServerEvents(stream, { signal, onEvent, onRetry }) {
  const reader = stream?.getReader();
  if (!reader) throw new Error('Streaming responses are not supported in this browser');

  const decoder = new TextDecoder();
  let buffer = '';
  try {
    while (!signal.aborted) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const blocks = buffer.split(/\r?\n\r?\n/);
      buffer = blocks.pop();
      for (const block of blocks) {
        // A listener can close the stream while more events remain in this chunk.
        if (signal.aborted) return;
        const parsed = parseBlock(block, onRetry);
        if (parsed) onEvent(parsed);
      }
    }
  } finally {
    reader.releaseLock?.();
  }
}
