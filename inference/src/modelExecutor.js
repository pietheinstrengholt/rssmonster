import { Worker } from 'node:worker_threads';

const startWorker = () => new Worker(new URL('./modelWorker.js', import.meta.url), {
  workerData: { localModels: true }
});

// Startup initializes models sequentially. Once ready, the shared priority gate
// owns scheduling and keeps exactly one native operation in flight, even on abort.
export const createModelExecutor = (start = startWorker) => {
  let worker;
  let active;
  let failure;
  let closing = false;
  let onFailure;
  const fail = () => {
    if (failure) return;
    failure = new Error('Local inference worker stopped');
    active?.reject(failure);
    active = undefined;
    onFailure?.();
  };

  const call = async (capability, operation, input) => {
    if (failure) throw failure;
    if (closing) throw new Error('Local inference worker is shutting down');
    if (active) throw new Error('Concurrent local model dispatch');
    if (!worker) {
      worker = start();
      worker.once('error', fail);
      worker.once('exit', fail);
      worker.on('message', ({ error, result }) => {
        if (!active) return;
        if (error) active.reject(error);
        else active.resolve(result);
        active = undefined;
      });
    }
    const task = Promise.withResolvers();
    active = task;
    try {
      worker.postMessage({ capability, operation, input });
    } catch (error) {
      active = undefined;
      throw error;
    }
    return task.promise;
  };

  const model = capability => {
    let initialization;
    let loaded = false;
    return {
      initialize: () => initialization ??= call(capability, 'initialize').then(() => { loaded = true; }),
      isLoaded: () => loaded && !failure && !closing,
      run: input => call(capability, 'run', input)
    };
  };

  return {
    model,
    onFailure: callback => { onFailure = callback; },
    close: async () => {
      closing = true;
      onFailure = undefined;
      // A disconnected HTTP client can leave ONNX running. Terminating its
      // thread before the native callback settles can abort the entire process.
      if (active) await active.promise.catch(() => {});
      return worker?.terminate();
    }
  };
};

export const modelExecutor = createModelExecutor();
