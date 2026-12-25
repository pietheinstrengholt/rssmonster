import { env } from '@huggingface/transformers';

// The Transformers environment is thread-local. Disable downloads before loading the worker.
env.allowRemoteModels = false;
await import('../src/modelWorker.js');
