import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const getEmbeddingInfo = vi.fn();
const embedTextsMock = vi.fn();
const recordProcessingFailureMock = vi.fn();

vi.mock('../../services/embeddings/embeddingService.js', () => ({
  DEFAULT_EMBEDDING_MODEL: 'text-embedding-3-small',
  getEmbeddingInfo,
  embedTexts: embedTextsMock
}));

vi.mock('../../services/observability/processingFailures.js', () => ({
  recordProcessingFailure: recordProcessingFailureMock
}));

describe('embedArticle token limit guard', () => {
  beforeEach(() => {
    vi.resetModules();
    embedTextsMock.mockReset();
    recordProcessingFailureMock.mockReset().mockResolvedValue(undefined);
    vi.stubEnv('SKIP_ARTICLE_EMBEDDINGS', 'false');
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  });

  it('overlaps only the next request with a pending write and preserves batch order', async () => {
    const { default: db } = await import('../../models/index.js');
    const { embedArticleBatch } = await import('../../services/articles/embedArticle.js');
    const articles = [1, 2, 3, 4, 5, 6].map(id => db.Article.build({
      id, title: 'A sufficiently long news headline for an Article embedding with index ' + id
    }, { isNewRecord: false }));
    getEmbeddingInfo.mockResolvedValue({ supportsIndependentInputs: true, maxBatchSize: 2 });
    const firstWrite = Promise.withResolvers();
    const writes = vi.spyOn(db.sequelize, 'query')
      .mockReturnValueOnce(firstWrite.promise)
      .mockResolvedValueOnce([{ id: 4 }, { id: 3 }])
      .mockResolvedValueOnce([{ id: 6 }, { id: 5 }]);
    const response = id => ({ model: 'model', embeddings: [[id], [id + 1]] });
    embedTextsMock.mockResolvedValueOnce(response(1))
      .mockResolvedValueOnce(response(3))
      .mockResolvedValueOnce(response(5));

    const processing = embedArticleBatch(articles, { userId: 7 });
    try {
      await vi.waitFor(() => expect(writes).toHaveBeenCalledOnce());
      expect(embedTextsMock).toHaveBeenCalledTimes(2);
    } finally {
      firstWrite.resolve([{ id: 2 }, { id: 1 }]);
    }
    const results = await processing;
    expect(results.map(row => row.eventVector)).toEqual([[1], [2], [3], [4], [5], [6]]);
    expect(writes).toHaveBeenCalledTimes(3);
    expect(embedTextsMock).toHaveBeenCalledTimes(3);
  });

  it('retries only the rows of a failed prefetched batch without repeating the batch request', async () => {
    const { default: db } = await import('../../models/index.js');
    const { embedArticleBatch } = await import('../../services/articles/embedArticle.js');
    const articles = [1, 2, 3, 4].map(id => db.Article.build({
      id, title: 'A sufficiently long news headline for an Article embedding with index ' + id
    }, { isNewRecord: false }));
    for (const article of articles) vi.spyOn(article, 'update').mockResolvedValue(article);
    vi.spyOn(db.sequelize, 'query').mockResolvedValueOnce([{ id: 1 }, { id: 2 }]);
    getEmbeddingInfo.mockResolvedValue({ supportsIndependentInputs: true, maxBatchSize: 2 });
    embedTextsMock.mockResolvedValueOnce({ model: 'model', embeddings: [[1], [2]] })
      .mockRejectedValueOnce(new Error('batch unavailable'))
      .mockResolvedValueOnce({ model: 'model', embeddings: [[3]] })
      .mockResolvedValueOnce({ model: 'model', embeddings: [[4]] });

    const results = await embedArticleBatch(articles, { userId: 7 });
    expect(embedTextsMock.mock.calls.map(([texts]) => texts.length)).toEqual([2, 2, 1, 1]);
    expect(results.map(row => row.eventVector)).toEqual([[1], [2], [3], [4]]);
    expect(articles.map(article => article.update.mock.calls.length)).toEqual([0, 0, 1, 1]);
  });

  it('falls back to individual writes without repeating inference after a batch statement fails', async () => {
    const { default: db } = await import('../../models/index.js');
    const { embedArticleBatch } = await import('../../services/articles/embedArticle.js');
    const articles = [1, 2].map(id => ({
      id, title: 'A sufficiently long news headline for an Article embedding with index ' + id, update: vi.fn()
    }));
    getEmbeddingInfo.mockResolvedValue({ supportsIndependentInputs: true, maxBatchSize: 8 });
    embedTextsMock.mockResolvedValue({ model: 'test-model', embeddings: [[1, 0], [0, 1]] });
    vi.spyOn(db.sequelize, 'query').mockRejectedValueOnce(new Error('batch failed'));
    const embeddingWrites = { batches: 0, rows: 0, fallbacks: 0 };
    await embedArticleBatch(articles, { userId: 7, embeddingWrites });
    expect(embeddingWrites.fallbacks).toBe(1);
    expect(embedTextsMock).toHaveBeenCalledOnce();
    expect(articles[0].update).toHaveBeenCalledWith({ articleVector: [1, 0], embedding_model: 'test-model' });
    expect(articles[1].update).toHaveBeenCalledWith({ articleVector: [0, 1], embedding_model: 'test-model' });
  });

  it.each([true, false])('maps eligible rows in order with independent batch success=%s', async success => {
    const { embedArticleBatch, buildArticleEventEmbeddingText } = await import('../../services/articles/embedArticle.js');
    const articles = ['first', 'short', 'second', 'third'].map(title => ({
      title: title === 'short' ? title : title.repeat(30), update: vi.fn()
    }));
    getEmbeddingInfo.mockResolvedValue({ supportsIndependentInputs: true, maxBatchSize: 2 });
    const result = (...embeddings) => ({ model: 'model', embeddings });
    if (success) embedTextsMock.mockResolvedValueOnce(result([1], [2]));
    else embedTextsMock.mockRejectedValueOnce(new Error('batch failed'))
      .mockResolvedValueOnce(result([1])).mockResolvedValueOnce(result([2]));
    embedTextsMock.mockResolvedValueOnce(result([3]));

    const vectors = await embedArticleBatch(articles);
    expect(embedTextsMock.mock.calls[0]).toEqual([[articles[0], articles[2]].map(buildArticleEventEmbeddingText), { independent: true }]);
    expect(vectors.map(row => row?.eventVector)).toEqual([[1], undefined, [2], [3]]);
    expect(articles[1].update).not.toHaveBeenCalled();
    expect(articles[2].update).toHaveBeenCalledWith({ articleVector: [2], embedding_model: 'model' });
  });

  it.each([
    ['Video | Orchestra performs a benefit concert in Amsterdam', 'Orchestra performs a benefit concert in Amsterdam'],
    ['Explainer | How heat pumps work in older homes', 'How heat pumps work in older homes'],
    ['  LIVE | Video: Concert resumes after the storm  ', 'Concert resumes after the storm'],
    ['Exclusive - Orchestra announces a world tour', 'Orchestra announces a world tour'],
    ['Update — Concert venue reopens', 'Concert venue reopens'],
    ['Liverpool announces a summer concert', 'Liverpool announces a summer concert'],
    ['Update on concert safety', 'Update on concert safety'],
    ['Live music returns to Amsterdam', 'Live music returns to Amsterdam'],
    ['Concert review | Why the encore mattered', 'Concert review | Why the encore mattered'],
    ['Orchestra returns - a tribute to its conductor', 'Orchestra returns - a tribute to its conductor'],
    ['Video | Concert review | Why the encore mattered', 'Concert review | Why the encore mattered'],
    ['Video |', 'Video |']
  ])('preserves headline evidence from %s', async (title, expected) => {
    const { buildArticleEventEmbeddingText } = await import('../../services/articles/embedArticle.js');
    expect(buildArticleEventEmbeddingText({ title })).toBe(`Title: ${expected}`);
  });

  it('sends the substantive prefixed headline to the provider even without body text', async () => {
    const { embedArticle } = await import('../../services/articles/embedArticle.js');
    embedTextsMock.mockResolvedValue({ model: 'test-model', embeddings: [[1, 0]] });
    const headline = 'Orchestra performs a benefit concert for flood victims in Amsterdam';
    await expect(embedArticle({ title: `Video | ${headline}` })).resolves.toMatchObject({ reused: false });
    expect(embedTextsMock).toHaveBeenCalledWith([`Title: ${headline}`]);
  });

  it('does not call the embedding provider when embeddings are skipped', async () => {
    vi.stubEnv('SKIP_ARTICLE_EMBEDDINGS', 'true');
    const { embedArticle } = await import('../../services/articles/embedArticle.js');

    await expect(embedArticle({
      title: 'Inference-free article',
      contentText: 'Enough article text to normally request an embedding vector.'
    })).resolves.toBeNull();
    expect(embedTextsMock).not.toHaveBeenCalled();
  });

  it('clips oversized event embedding text before provider call', async () => {
    const { embedArticle } = await import('../../services/articles/embedArticle.js');

    embedTextsMock.mockResolvedValue({
      model: 'text-embedding-3-small',
      embeddings: [[0.7, 0.8, 0.9]]
    });

    const oversizedContent = Array.from(
      { length: 600 },
      (_, index) => `token${index}`
    ).join(' ');
    const result = await embedArticle({
      title: 'Breaking: Oversized event input',
      contentText: oversizedContent
    });

    expect(result.eventVector).toEqual([0.7, 0.8, 0.9]);
    expect(embedTextsMock).toHaveBeenCalledTimes(1);

    const input = embedTextsMock.mock.calls[0][0][0];
    expect(input.split(/\s+/)).toHaveLength(512);
    expect(input).toMatch(/^Title: Oversized event input\s+Body: token0/);
  });

  it('builds embedding text from contentText instead of contentHtml', async () => {
    const { buildArticleEventEmbeddingText } = await import('../../services/articles/embedArticle.js');

    const text = buildArticleEventEmbeddingText({
      title: 'Semantic source',
      contentText: 'Plain text article body with enough useful words to become embedding input.',
      contentHtml: '<p>Old sanitized HTML should not be used for semantic embedding.</p>'
    });

    expect(text).toContain('Plain text article body');
    expect(text).not.toContain('Old sanitized HTML');
  });

  it('builds structured event text without repeating summary sentences in the body', async () => {
    const { buildArticleEventEmbeddingText } = await import('../../services/articles/embedArticle.js');
    const repeatedSummary = 'Prince George starts at Eton College after the summer.';

    const text = buildArticleEventEmbeddingText({
      title: 'Prince George prepares for a new school',
      description: repeatedSummary,
      contentText: `${repeatedSummary}\n\nHis school choice has also attracted public criticism.`
    });

    expect(text).toContain('Title: Prince George prepares for a new school');
    expect(text).toContain(`Summary: ${repeatedSummary}`);
    expect(text).toContain('Body: His school choice has also attracted public criticism.');
    expect(text.match(/Prince George starts at Eton College/g)).toHaveLength(1);
  });

  it('omits a description that is effectively identical to the title', async () => {
    const { buildArticleEventEmbeddingText } = await import('../../services/articles/embedArticle.js');

    const text = buildArticleEventEmbeddingText({
      title: 'Prince George prepares for a new school this summer',
      description: 'Prince George prepares for a new school this summer.'
    });

    expect(text).toBe('Title: Prince George prepares for a new school this summer');
  });

  it('still calls provider for normal-sized event input', async () => {
    const { embedArticle } = await import('../../services/articles/embedArticle.js');

    embedTextsMock.mockResolvedValue({
      model: 'text-embedding-3-small',
      embeddings: [[0.1, 0.2, 0.3]]
    });

    const result = await embedArticle({
      title: 'Regular embedding input',
      contentText: 'alpha beta gamma delta epsilon zeta eta theta iota kappa lambda mu nu xi omicron'
    });

    expect(result).not.toBeNull();
    expect(result.eventVector).toEqual([0.1, 0.2, 0.3]);
    expect(embedTextsMock).toHaveBeenCalledTimes(1);
  });

  it('can embed short event input when explicitly allowed', async () => {
    const { embedArticle } = await import('../../services/articles/embedArticle.js');

    embedTextsMock.mockResolvedValue({
      model: 'text-embedding-3-small',
      embeddings: [[0.4, 0.5, 0.6]]
    });

    const result = await embedArticle(
      {
        title: 'Short saved article',
        contentText: ''
      },
      { allowShortEventText: true }
    );

    expect(result.eventVector).toEqual([0.4, 0.5, 0.6]);
    expect(embedTextsMock).toHaveBeenCalledTimes(1);
  });

  // Reuses an existing persisted vector without requiring provider access.
  it('reuses an existing article vector', async () => {
    const { embedArticle } = await import('../../services/articles/embedArticle.js');
    const article = {
      title: 'Video | Existing concert article keeps its stored embedding',
      articleVector: [0.8, 0.9],
      embedding_model: null,
      update: vi.fn()
    };

    await expect(embedArticle(article)).resolves.toEqual({
      eventVector: [0.8, 0.9],
      embedding_model: null,
      reused: true
    });
    expect(embedTextsMock).not.toHaveBeenCalled();
    expect(article.update).not.toHaveBeenCalled();
  });

  // Rejects short event text before calling the provider by default.
  it('skips event text below the usefulness threshold', async () => {
    const { embedArticle } = await import('../../services/articles/embedArticle.js');

    await expect(embedArticle({ title: 'Too short' })).resolves.toBeNull();
    expect(embedTextsMock).not.toHaveBeenCalled();
  });

  // Persists newly generated vectors on Sequelize article instances.
  it('persists a generated event vector on an article instance', async () => {
    const { embedArticle, EMBEDDING_MODEL } = await import('../../services/articles/embedArticle.js');
    embedTextsMock.mockResolvedValue({
      model: 'text-embedding-3-small',
      embeddings: [[0.3, 0.4]]
    });
    const article = {
      title: 'A sufficiently descriptive article title for embedding',
      description: 'This summary provides enough distinct detail for the event embedding provider request.',
      contentText: '',
      articleVector: null,
      update: vi.fn().mockResolvedValue(undefined)
    };

    const result = await embedArticle(article);

    expect(article.update).toHaveBeenCalledWith({
      articleVector: [0.3, 0.4],
      embedding_model: EMBEDDING_MODEL
    });
    expect(article.articleVector).toEqual([0.3, 0.4]);
    expect(result.reused).toBe(false);
  });

  // Converts provider failures into a safe skipped result for batch processing.
  it('returns null and warns when the provider fails', async () => {
    const { embedArticle } = await import('../../services/articles/embedArticle.js');
    const warning = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const providerError = Object.assign(
      new Error('private article https://user:password@example.com?token=secret'), {
      requestId: 'embedding-request-123'
      }
    );
    embedTextsMock.mockRejectedValue(providerError);

    await expect(embedArticle({
      id: 18,
      userId: 7,
      feedId: 9,
      title: 'A sufficiently descriptive title for provider error handling',
      description: 'A sufficiently descriptive summary that passes the minimum embedding input threshold.'
    }, {
      processingContext: {
        crawlRunId: 41,
        executionId: '3dc8f1c7-13bc-4f22-9b47-b478158fea11'
      }
    })).resolves.toBeNull();
    expect(recordProcessingFailureMock).toHaveBeenCalledWith(expect.objectContaining({
      crawlRunId: 41,
      userId: 7,
      stage: 'embedding',
      feedId: 9,
      error: providerError,
      context: expect.objectContaining({
        requestId: 'embedding-request-123'
      })
    }));
    expect(warning).toHaveBeenCalledWith(
      '[EMBED] failed:',
      'Inference embeddings request failed requestId=embedding-request-123'
    );
    expect(JSON.stringify(warning.mock.calls)).not.toContain('private article');
    expect(JSON.stringify(warning.mock.calls)).not.toContain('password');
    expect(JSON.stringify(warning.mock.calls)).not.toContain('token=secret');
  });

  it('logs only the first embedding warning for one open circuit', async () => {
    const { embedArticle } = await import('../../services/articles/embedArticle.js');
    const warning = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const createCircuitError = requestId => Object.assign(
      new Error('Inference circuit is open; retry after 30000ms'),
      {
        code: 'INFERENCE_CIRCUIT_OPEN',
        openedAt: 123456789,
        retryAfterMs: 30000,
        requestId
      }
    );
    embedTextsMock
      .mockRejectedValueOnce(createCircuitError('embedding-circuit-1'))
      .mockRejectedValueOnce(createCircuitError('embedding-circuit-2'));
    const article = {
      id: 18,
      userId: 7,
      feedId: 9,
      title: 'A sufficiently descriptive title for circuit error handling',
      description: 'A sufficiently descriptive summary that passes the embedding input threshold.'
    };

    await expect(embedArticle(article)).resolves.toBeNull();
    await expect(embedArticle(article)).resolves.toBeNull();

    expect(recordProcessingFailureMock).toHaveBeenCalledTimes(2);
    expect(recordProcessingFailureMock).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        context: expect.objectContaining({
          requestId: 'embedding-circuit-2'
        })
      })
    );
    expect(warning).toHaveBeenCalledOnce();
    expect(warning).toHaveBeenCalledWith(
      '[EMBED] failed:',
      'Inference embeddings circuit is open; retry after 30000ms ' +
      'requestId=embedding-circuit-1'
    );
  });
});
