import { Worker } from 'node:worker_threads';

const startWorker = () => new Worker(new URL('./modelWorker.js', import.meta.url), {
  workerData: { localModels: true }
});

// Each worker owns its native models and accepts one call at a time, even on abort.
export const createModelExecutor = (start = startWorker) => {
  const shared = {};
  const slots = [shared];
  let failure;
  let closing = false;
  let onFailure;

  const startSlot = slot => {
    const worker = start();
    const fail = () => {
      failure ??= new Error('Local inference worker stopped');
      slot.active?.reject(failure);
      slot.active = undefined;
      onFailure?.();
      onFailure = undefined;
    };
    worker.once('error', fail);
    worker.once('exit', fail);
    worker.on('message', ({ error, result }) => {
      if (!slot.active) return;
      if (error) slot.active.reject(error);
      else slot.active.resolve(result);
      slot.active = undefined;
    });
    slot.worker = worker;
  };

  const call = async (slot, capability, operation, input) => {
    if (failure) throw failure;
    if (closing) throw new Error('Local inference worker is shutting down');
    if (!slot || slot.active) throw new Error('Concurrent local model dispatch');
    if (!slot.worker) startSlot(slot);
    const task = Promise.withResolvers();
    slot.active = task;
    try {
      slot.worker.postMessage({ capability, operation, input });
    } catch (error) {
      slot.active = undefined;
      throw error;
    }
    return task.promise;
  };

  const model = (capability, concurrency = 1) => {
    // Dedicated generation workers leave the shared worker available for scoring and embeddings.
    const pool = concurrency === 1 ? [shared] : Array.from({ length: concurrency }, () => ({}));
    if (concurrency > 1) slots.push(...pool);
    let initialization;
    let loaded = false;
    const initialize = async () => {
      for (const slot of pool) await call(slot, capability, 'initialize');
      loaded = true;
    };
    return {
      concurrency,
      initialize: () => initialization ??= initialize(),
      isLoaded: () => loaded && !failure && !closing,
      run: input => call(pool.find(slot => !slot.active), capability, 'run', input)
    };
  };

  return {
    model,
    onFailure: callback => {
      if (failure) throw failure;
      onFailure = callback;
    },
    close: async () => {
      closing = true;
      onFailure = undefined;
      // A disconnected HTTP client can leave ONNX running. Terminating its
      // thread before the native callback settles can abort the entire process.
      await Promise.all(slots.map(async slot => {
        if (slot.active) await slot.active.promise.catch(() => {});
        await slot.worker?.terminate();
      }));
    }
  };
};

export const modelExecutor = createModelExecutor();
