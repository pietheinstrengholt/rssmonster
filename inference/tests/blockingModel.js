import { parentPort } from 'node:worker_threads';

parentPort.on('message', ({ input }) => {
  if (input) {
    Atomics.store(input, 1, 1);
    Atomics.notify(input, 1);
    Atomics.wait(input, 0, 0, 2000);
  }
  parentPort.postMessage({ result: input && Atomics.load(input, 0) });
});
