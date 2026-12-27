import { EventEmitter } from 'node:events';
import { Worker } from 'node:worker_threads';
import { describe, expect, it, vi } from 'vitest';
import { createModelExecutor } from '../src/modelExecutor.js';
import { serveModels } from '../src/modelWorker.js';

describe('isolated local models', () => {
  it('keeps the main loop responsive to a blocked model and reuses a single worker', async () => {
    const start = vi.fn(() => new Worker(new URL('./blockingModel.js', import.meta.url)));
    const executor = createModelExecutor(start);
    const model = executor.model('generation');
    expect(start).not.toHaveBeenCalled();
    try {
      await model.initialize();
      expect(model.isLoaded()).toBe(true);
      const latch = new Int32Array(new SharedArrayBuffer(8));
      const result = model.run(latch);
      await Atomics.waitAsync(latch, 1, 0, 2000).value;
      expect(Atomics.load(latch, 1)).toBe(1);
      await expect(model.run(latch)).rejects.toThrow('Concurrent');
      Atomics.store(latch, 0, 1);
      Atomics.notify(latch, 0);
      expect(await result).toBe(1);
      expect(start).toHaveBeenCalledOnce();
    } finally {
      await executor.close();
    }
    expect(model.isLoaded()).toBe(false);
  });

  it('drains detached native work before shutdown and refuses further dispatch', async () => {
    const worker = new EventEmitter();
    worker.postMessage = vi.fn();
    worker.terminate = vi.fn();
    const executor = createModelExecutor(() => worker);
    const model = executor.model('scoring');
    const pending = model.run({ text: 'sample' });
    const closing = executor.close();
    expect(worker.terminate).not.toHaveBeenCalled();
    await expect(model.run({})).rejects.toThrow(/worker/);
    worker.emit('message', { result: 42 });
    expect(await pending).toBe(42);
    await closing;
    expect(worker.terminate).toHaveBeenCalledOnce();
  });

  it('handles each capability and permits further work after a model error', async () => {
    const port = new EventEmitter();
    port.terminate = vi.fn();
    const executor = createModelExecutor(() => port);
    const peer = new EventEmitter();
    peer.postMessage = value => port.emit('message', value);
    port.postMessage = value => peer.emit('message', value);
    const initialize = vi.fn();
    serveModels(peer, {
      embedding: { initialize, embed: vi.fn().mockRejectedValueOnce(new Error('invalid')).mockResolvedValue([[1]]) },
      scoring: { initialize, score: async input => input.title },
      generation: { initialize, generate: async input => input.prompt }
    });
    const embedding = executor.model('embedding');
    await embedding.initialize();
    await embedding.initialize();
    expect(initialize).toHaveBeenCalledOnce();
    await expect(embedding.run(['a'])).rejects.toThrow('invalid');
    expect(await embedding.run(['b'])).toEqual([[1]]);
    expect(await executor.model('scoring').run({ title: 'news' })).toBe('news');
    expect(await executor.model('generation').run({ prompt: 'summary' })).toBe('summary');
    await executor.close();
  });

  it('rejects a bad payload without blocking the next operation', async () => {
    const executor = createModelExecutor(() => new Worker(new URL('./blockingModel.js', import.meta.url)));
    const model = executor.model('embedding');
    try {
      await expect(model.run(() => {})).rejects.toMatchObject({ name: 'DataCloneError' });
      await model.initialize();
      expect(model.isLoaded()).toBe(true);
    } finally {
      await executor.close();
    }
  });

  it.each(['error', 'exit'])('rejects active and subsequent work after worker %s', async event => {
    const worker = new EventEmitter();
    worker.postMessage = vi.fn();
    const executor = createModelExecutor(() => worker);
    const failure = vi.fn();
    executor.onFailure(failure);
    const model = executor.model('embedding');
    const pending = model.initialize();
    worker.emit(event, new Error('unexpected'));
    worker.emit('exit', 1);
    await expect(pending).rejects.toThrow(/worker/);
    await expect(model.run([])).rejects.toThrow(/worker/);
    expect(model.isLoaded()).toBe(false);
    expect(failure).toHaveBeenCalledOnce();
  });
});

describe('parallel local generation', () => {
  it('keeps generation workers exclusive and drains detached calls before shutdown', async () => {
    const workers = [];
    const executor = createModelExecutor(() => {
      const worker = new EventEmitter();
      worker.postMessage = vi.fn(({ operation }) => {
        if (operation === 'initialize') worker.emit('message', {});
      });
      worker.terminate = vi.fn();
      workers.push(worker);
      return worker;
    });
    const generation = executor.model('generation', 2);
    await generation.initialize();
    expect(generation.isLoaded()).toBe(true);
    expect(workers).toHaveLength(2);
    const first = generation.run('first');
    const second = generation.run('second');
    await expect(generation.run('third')).rejects.toThrow('Concurrent');
    const scoring = executor.model('scoring').run('score');
    workers[2].emit('message', { result: 70 });
    expect(await scoring).toBe(70);
    workers[1].emit('message', { error: new Error('bad input') });
    await expect(second).rejects.toThrow('bad input');
    const replacement = generation.run('next');
    workers[1].emit('message', { result: 'next' });
    expect(await replacement).toBe('next');
    const closing = executor.close();
    expect(workers[0].terminate).not.toHaveBeenCalled();
    workers[0].emit('message', { result: 'first' });
    expect(await first).toBe('first');
    await closing;
    expect(generation.isLoaded()).toBe(false);
    for (const worker of workers) expect(worker.terminate).toHaveBeenCalledOnce();
  });
});

it('reports a failed generation worker once and drains the other worker safely', async () => {
  const workers = [];
  const executor = createModelExecutor(() => {
    const worker = new EventEmitter();
    worker.postMessage = vi.fn();
    worker.terminate = vi.fn();
    workers.push(worker);
    return worker;
  });
  const failure = vi.fn();
  executor.onFailure(failure);
  const model = executor.model('generation', 2);
  const first = model.run('first');
  const second = model.run('second');
  workers[1].emit('error', new Error('stopped'));
  workers[1].emit('exit', 1);
  await expect(second).rejects.toThrow('worker stopped');
  expect(failure).toHaveBeenCalledOnce();
  await expect(model.run('third')).rejects.toThrow('worker stopped');
  const closing = executor.close();
  expect(workers[0].terminate).not.toHaveBeenCalled();
  workers[0].emit('message', { result: 'finished' });
  expect(await first).toBe('finished');
  await closing;
  expect(workers[0].terminate).toHaveBeenCalledOnce();
});
