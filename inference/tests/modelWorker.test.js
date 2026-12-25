import { EventEmitter } from 'node:events';
import { expect, it, vi } from 'vitest';

const port = new EventEmitter();
vi.mock('node:worker_threads', async importOriginal => ({
  ...await importOriginal(),
  workerData: { localModels: true },
  parentPort: port
}));
const pipeline = vi.hoisted(() => vi.fn());
vi.mock('@huggingface/transformers', () => ({ env: {}, pipeline }));

it('initializes the selected model only and executes native work inside the worker', async () => {
  const extractor = vi.fn(async () => ({ tolist: () => [[1, 0]] }));
  pipeline.mockResolvedValue(extractor);
  await import('../src/modelWorker.js');
  expect(pipeline).not.toHaveBeenCalled();
  const send = operation => new Promise(resolve => {
    port.postMessage = resolve;
    port.emit('message', { capability: 'embedding', operation, input: ['test'] });
  });
  await expect(send('initialize')).resolves.toEqual({ result: undefined });
  await expect(send('run')).resolves.toEqual({ result: [[1, 0]] });
  expect(pipeline).toHaveBeenCalledOnce();
  expect(extractor).toHaveBeenCalledOnce();
});
