import { describe, expect, it } from 'vitest';
import {
  getArticleScoringConfig,
  getAssistantConfig,
  getConfig,
  getLocalSessionOptions,
  getGenerationConfig,
  getEmbeddingConfig,
  getCompatibleClientOptions,
  getOpenAIOmitTemperature
} from '../src/config/config.js';

describe('inference config', () => {
  it('preserves automatic model threading unless configured', () => {
    expect(getLocalSessionOptions({})).toEqual({ session_options: { enableCpuMemArena: false } });
    expect(getLocalSessionOptions({ INFERENCE_CPU_THREADS: '6' }, { capacity: 8 }))
      .toEqual({ session_options: { enableCpuMemArena: false, intraOpNumThreads: 6 } });
  });

  it('keeps embedding threads independent and falls back on empty overrides', () => {
    const env = { INFERENCE_CPU_THREADS: '2', GENERATION_CPU_THREADS: '3', MODERNBERT_CPU_THREADS: '' };
    expect(getLocalSessionOptions(env, { capacity: 4 }).session_options.intraOpNumThreads).toBe(2);
    expect(getLocalSessionOptions(env, { threadKey: 'MODERNBERT_CPU_THREADS', capacity: 4 })
      .session_options.intraOpNumThreads).toBe(2);
    expect(() => getLocalSessionOptions(env, { threadKey: 'GENERATION_CPU_THREADS', capacity: 2 }))
      .toThrow(/GENERATION_CPU_THREADS/);
  });

  it.each(['0', '-1', '1.5', 'many', '99999999999'])('rejects invalid thread count %s', value => {
    expect(() => getLocalSessionOptions({ INFERENCE_CPU_THREADS: value })).toThrow(/INFERENCE_CPU_THREADS/);
  });

  it('uses loopback defaults', () => {
    expect(getConfig({})).toEqual({ host: '127.0.0.1', port: 3001 });
  });

  it('reads host and port from the environment', () => {
    expect(getConfig({ INFERENCE_HOST: '0.0.0.0', INFERENCE_PORT: '4001' }))
      .toEqual({ host: '0.0.0.0', port: 4001 });
  });

  it('rejects an invalid port', () => {
    expect(() => getConfig({ INFERENCE_PORT: 'invalid' }))
      .toThrow('INFERENCE_PORT must be an integer between 1 and 65535');
  });

  it('uses canonical endpoint and key settings', () => {
    expect(getCompatibleClientOptions('EMBEDDING', { EMBEDDING_API_KEY: 'test-key', EMBEDDING_BASE_URL: 'https://api.openai.com/v1', GENERATION_API_KEY: 'test-key', GENERATION_BASE_URL: 'https://api.openai.com/v1', CLASSIFICATION_API_KEY: 'test-key', CLASSIFICATION_BASE_URL: 'https://api.openai.com/v1', ASSISTANT_API_KEY: 'test-key', ASSISTANT_BASE_URL: 'https://api.openai.com/v1' })).toEqual({ apiKey: 'test-key', baseURL: 'https://api.openai.com/v1' });
  });

  it('adds the configured OpenAI base URL to client options', () => {
    expect(getCompatibleClientOptions('EMBEDDING', {
      EMBEDDING_API_KEY: 'test-key',  GENERATION_API_KEY: 'test-key',  CLASSIFICATION_API_KEY: 'test-key',  ASSISTANT_API_KEY: 'test-key',
      EMBEDDING_BASE_URL: 'https://litellm.example/v1', GENERATION_BASE_URL: 'https://litellm.example/v1', CLASSIFICATION_BASE_URL: 'https://litellm.example/v1', ASSISTANT_BASE_URL: 'https://litellm.example/v1'
    })).toEqual({
      apiKey: 'test-key',
      baseURL: 'https://litellm.example/v1'
    });
  });

  it('omits temperature only for an explicit true value', () => {
    expect(getOpenAIOmitTemperature({})).toBe(false);
    expect(getOpenAIOmitTemperature({ OPENAI_OMIT_TEMPERATURE: 'false' })).toBe(false);
    expect(getOpenAIOmitTemperature({ OPENAI_OMIT_TEMPERATURE: 'true' })).toBe(true);
  });
});

describe('generation config', () => {
  it('uses OpenAI for every currently supported classification capability', () => {
    expect(getGenerationConfig({})).toEqual({
      provider: 'openai-compatible',
      queueMaxPending: 4,
      modelId: 'gpt-4o-mini',
      dtype: undefined,
      articleModel: 'gpt-4o-mini',
      smartFolderModel: 'gpt-4.1-mini',
      feedRediscoveryModel: 'gpt-4.1-mini'
    });
  });

  it('keeps generation selection independent from the embedding provider', () => {
    const environment = {
      EMBEDDING_PROVIDER: 'local',
      GENERATION_PROVIDER: 'openai-compatible'
    };
    expect(getEmbeddingConfig(environment).provider).toBe('local');
    expect(getGenerationConfig(environment).provider).toBe('openai-compatible');
  });

  it('reads capability model overrides', () => {
    expect(getGenerationConfig({
      GENERATION_PROVIDER: 'openai-compatible',
      GENERATION_ARTICLE_MODEL: 'article-model',
      GENERATION_SMART_FOLDER_MODEL: 'folder-model',
      GENERATION_FEED_REDISCOVERY_MODEL: 'feed-model'
    })).toMatchObject({
      articleModel: 'article-model',
      smartFolderModel: 'folder-model',
      feedRediscoveryModel: 'feed-model'
    });
  });

  it('rejects unsupported generation providers', () => {
    expect(() => getGenerationConfig({ GENERATION_PROVIDER: 'other' }))
      .toThrow('GENERATION_PROVIDER must be local or openai-compatible');
  });

  it('configures Qwen generation', () => {
    expect(getGenerationConfig({
      GENERATION_PROVIDER: 'local',
      GENERATION_QUEUE_MAX_PENDING: '7'
    })).toMatchObject({
      provider: 'local',
      modelId: 'onnx-community/Qwen3.5-0.8B-ONNX',
      dtype: 'q4',
      queueMaxPending: 7
    });
  });

  it.each(['0', '-1', '1.5', 'invalid'])(
    'rejects invalid generation queue capacity %s',
    value => {
      expect(() => getGenerationConfig({ GENERATION_QUEUE_MAX_PENDING: value }))
        .toThrow('GENERATION_QUEUE_MAX_PENDING must be a positive integer');
    }
  );
});

describe('assistant config', () => {
  it('keeps the assistant on its independent OpenAI provider', () => {
    expect(getAssistantConfig({})).toEqual({ provider: 'openai-compatible', modelId: 'gpt-4o-mini' });
    expect(getAssistantConfig({ ASSISTANT_MODEL: 'assistant-model' }).modelId)
      .toBe('assistant-model');
    expect(() => getAssistantConfig({ ASSISTANT_PROVIDER: 'local' }))
      .toThrow('ASSISTANT_PROVIDER must be openai-compatible');
  });
});

describe('article scoring config', () => {
  it('uses OpenAI scoring by default', () => {
    expect(getArticleScoringConfig({})).toEqual({
      provider: 'openai-compatible',
      queueMaxPending: 4,
      modelId: 'gpt-4o-mini',
      dtype: undefined
    });
  });

  it('configures the cached ModernBERT scoring model', () => {
    expect(getArticleScoringConfig({ CLASSIFICATION_PROVIDER: 'local' })).toEqual({
      provider: 'local',
      queueMaxPending: 4,
      modelId: 'onnx-community/ModernBERT-base-nli-ONNX',
      dtype: 'q8'
    });
  });

  it('reads ModernBERT overrides and rejects unsupported providers', () => {
    expect(getArticleScoringConfig({
      CLASSIFICATION_PROVIDER: 'local',
      CLASSIFICATION_MODEL: 'local/test-model',
      MODERNBERT_DTYPE: 'fp32',
      MODERNBERT_QUEUE_MAX_PENDING: '7'
    })).toMatchObject({ modelId: 'local/test-model', dtype: 'fp32', queueMaxPending: 7 });
    expect(() => getArticleScoringConfig({ CLASSIFICATION_PROVIDER: 'other' }))
      .toThrow('CLASSIFICATION_PROVIDER must be local or openai-compatible');
  });

  it.each(['0', '-1', '1.5', 'invalid'])(
    'rejects invalid ModernBERT queue capacity %s',
    value => {
      expect(() => getArticleScoringConfig({ MODERNBERT_QUEUE_MAX_PENDING: value }))
        .toThrow('MODERNBERT_QUEUE_MAX_PENDING must be a positive integer');
    }
  );
});

describe('embedding config', () => {
  it('uses the existing OpenAI embedding defaults', () => {
    expect(getEmbeddingConfig({})).toEqual({
      provider: 'openai-compatible',
      modelId: 'text-embedding-3-small',
      dimensions: 1536,
      maxBatchSize: 8,
      queueMaxPending: 4
    });
  });

  it('uses the Qwen3 embedding defaults', () => {
    expect(getEmbeddingConfig({ EMBEDDING_PROVIDER: 'local' })).toEqual({
      provider: 'local',
      modelId: 'onnx-community/Qwen3-Embedding-0.6B-ONNX',
      dimensions: 1024,
      maxBatchSize: 8,
      queueMaxPending: 4
    });
  });

  it('reads the model from the environment', () => {
    expect(getEmbeddingConfig({
      EMBEDDING_PROVIDER: 'local',
      EMBEDDING_MODEL: 'test/model',
      EMBEDDING_QUEUE_MAX_PENDING: '7'
    })).toEqual({
      provider: 'local',
      modelId: 'test/model',
      dimensions: 1024,
      maxBatchSize: 8,
      queueMaxPending: 7
    });
  });

  it('rejects dimension reduction', () => {
    expect(() => getEmbeddingConfig({ EMBEDDING_PROVIDER: 'local', EMBEDDING_DIMENSIONS: '256' }))
      .toThrow('EMBEDDING_DIMENSIONS must be 1024; dimension reduction is not supported');
  });

  it('validates the maximum batch size', () => {
    expect(() => getEmbeddingConfig({ EMBEDDING_MAX_BATCH_SIZE: '0' }))
      .toThrow('EMBEDDING_MAX_BATCH_SIZE must be a positive integer');
  });

  it.each(['0', '-1', '1.5', 'invalid'])(
    'rejects invalid embedding queue capacity %s',
    value => {
      expect(() => getEmbeddingConfig({ EMBEDDING_QUEUE_MAX_PENDING: value }))
        .toThrow('EMBEDDING_QUEUE_MAX_PENDING must be a positive integer');
    }
  );
});

it('bounds the number of local generation workers and defaults to one', () => {
  const config = value => getGenerationConfig({ GENERATION_PROVIDER: 'local', GENERATION_WORKERS: value });
  expect(config().workers).toBe(1);
  expect(config('3').workers).toBe(3);
  for (const value of ['0', '1.5', '5', 'many']) expect(() => config(value)).toThrow('GENERATION_WORKERS');
});
