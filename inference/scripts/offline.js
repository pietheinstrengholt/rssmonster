// Preloaded in both the HTTP process and its model worker.
import { env } from '@huggingface/transformers';
env.allowRemoteModels = false;
