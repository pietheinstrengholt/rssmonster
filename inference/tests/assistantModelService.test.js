import { describe, expect, it, vi } from 'vitest';
import { createAssistantModelService } from '../src/assistant/assistantModelService.js';

const { OpenAIProviderMock, defaultModel } = vi.hoisted(() => ({
  OpenAIProviderMock: vi.fn(),
  defaultModel: { getResponse: vi.fn().mockResolvedValue({ output: ['default'] }) }
}));

vi.mock('@openai/agents', async importOriginal => ({
  ...await importOriginal(),
  OpenAIProvider: OpenAIProviderMock.mockImplementation(function Provider() {
    this.getModel = vi.fn().mockReturnValue(defaultModel);
  })
}));

describe('assistant model service', () => {
  it('reuses one provider for normal and streaming model calls', async () => {
    const model = {
      getResponse: vi.fn().mockResolvedValue({ output: [] }),
      getStreamedResponse: vi.fn().mockReturnValue((async function* () { yield { type: 'done' }; })())
    };
    const provider = { getModel: vi.fn().mockResolvedValue(model) };
    const createProvider = vi.fn(() => provider);
    const service = createAssistantModelService({
      environment: { EMBEDDING_API_KEY: 'key', EMBEDDING_BASE_URL: 'https://api.openai.com/v1', GENERATION_API_KEY: 'key', GENERATION_BASE_URL: 'https://api.openai.com/v1', CLASSIFICATION_API_KEY: 'key', CLASSIFICATION_BASE_URL: 'https://api.openai.com/v1', ASSISTANT_API_KEY: 'key', ASSISTANT_BASE_URL: 'https://api.openai.com/v1', ASSISTANT_MODEL: 'agent-model' },
      createProvider
    });
    await expect(service.respond({ request: { input: [] } })).resolves.toEqual({ output: [] });
    const stream = await service.stream({ request: { input: [] } });
    await expect(Array.fromAsync(stream)).resolves.toEqual([{ type: 'done' }]);
    expect(createProvider).toHaveBeenCalledOnce();
    expect(provider.getModel).toHaveBeenCalledTimes(2);
    expect(provider.getModel).toHaveBeenCalledWith('agent-model');
  });

  it('requires an API key when the provider is first used', async () => {
    const service = createAssistantModelService({ environment: {} });

    await expect(service.respond({ request: {} })).rejects.toThrow('ASSISTANT_API_KEY is required');
  });

  it('creates the default OpenAI provider', async () => {
    const service = createAssistantModelService({ environment: { EMBEDDING_API_KEY: 'default-key', EMBEDDING_BASE_URL: 'https://api.openai.com/v1', GENERATION_API_KEY: 'default-key', GENERATION_BASE_URL: 'https://api.openai.com/v1', CLASSIFICATION_API_KEY: 'default-key', CLASSIFICATION_BASE_URL: 'https://api.openai.com/v1', ASSISTANT_API_KEY: 'default-key', ASSISTANT_BASE_URL: 'https://api.openai.com/v1' } });

    await expect(service.respond({ request: {} })).resolves.toEqual({ output: ['default'] });
    expect(OpenAIProviderMock).toHaveBeenCalledWith({
      apiKey: 'default-key',
      baseURL: 'https://api.openai.com/v1',
      useResponses: false
    });
  });

  it('passes the configured base URL to the Chat Completions provider', async () => {
    const service = createAssistantModelService({
      environment: {
        EMBEDDING_API_KEY: 'default-key',  GENERATION_API_KEY: 'default-key',  CLASSIFICATION_API_KEY: 'default-key',  ASSISTANT_API_KEY: 'default-key',
        EMBEDDING_BASE_URL: 'https://litellm.example/v1', GENERATION_BASE_URL: 'https://litellm.example/v1', CLASSIFICATION_BASE_URL: 'https://litellm.example/v1', ASSISTANT_BASE_URL: 'https://litellm.example/v1'
      }
    });

    await expect(service.respond({ request: {} })).resolves.toEqual({ output: ['default'] });
    expect(OpenAIProviderMock).toHaveBeenCalledWith({
      apiKey: 'default-key',
      baseURL: 'https://litellm.example/v1',
      useResponses: false
    });
  });
});
