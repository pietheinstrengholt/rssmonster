import { beforeAll, describe, expect, it, vi } from 'vitest';

const mocked = vi.hoisted(() => ({ analyzeArticleContent: vi.fn() }));

vi.mock('../../services/crawl/enrichment/analyzeArticleContent.js', () => ({
  default: mocked.analyzeArticleContent,
  isInferenceQueueFullError: () => false
}));

import { handleArticleEnrichmentJob } from '../../services/jobs/handlers/articleEnrichmentJobHandler.js';

import db from '../../models/index.js';
import saveArticle from '../../services/crawl/persistence/saveArticle.js';
import updateArticle from '../../services/crawl/persistence/updateArticle.js';
import processArticleRevision from '../../services/crawl/orchestration/processArticleRevision.js';

const { Article, Category, Event, Feed, ProcessingJob, Tag, User } = db;

const uniqueName = prefix => `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2)}`;

const analysis = {
  contentSummaryBullets: [],
  tags: [],
  advertisementScore: 70,
  toneScore: 70,
  qualityScore: 70
};

const actionResult = {
  shouldDiscard: false,
  status: 'unread',
  savedInd: false,
  openedOriginalCount: 0,
  hotInd: false,
  tags: [],
  advertisementScore: null,
  qualityScore: null
};

const articleData = (suffix, overrides = {}) => ({
  link: `https://example.com/enrichment-atomicity/${suffix}`,
  normalizedUrl: `https://example.com/enrichment-atomicity/${suffix}`,
  title: `Atomic article ${suffix}`,
  description: 'Atomic article description',
  categories: ['Provider'],
  contentOriginal: `<p>Atomic body ${suffix}</p>`,
  contentHtml: `<p>Atomic body ${suffix}</p>`,
  contentText: `Atomic body ${suffix}`,
  contentTextHash: `atomic-text-hash-${suffix}`,
  contentSourceHash: `atomic-source-hash-${suffix}`,
  language: 'en',
  aiAnalysisStatus: 'pending',
  publishedAt: new Date('2026-08-28T00:00:00Z'),
  ...overrides
});

const revise = async (feed, article, data, actions = actionResult) => {
  const updatePlan = await updateArticle(feed, data, { article });
  return processArticleRevision({ feed, updatePlan,
    candidate: { articleData: data, actionArticle: {}, hotlinkUrls: [] },
    precomputedActionResult: actions, preloadedActions: [], hotlinkBatcher: { add() {} }
  });
};

describe('article enrichment transaction atomicity', () => {
  let feed;

  beforeAll(async () => {
    const username = uniqueName('article-enrichment-user');
    const user = await User.create({
      username,
      password: 'secret',
      feverCredentialHash: `${username}-hash`,
      role: 'user'
    });
    const category = await Category.create({
      userId: user.id,
      name: uniqueName('article-enrichment-category')
    });
    feed = await Feed.create({
      userId: user.id,
      categoryId: category.id,
      feedName: 'Article enrichment atomicity feed',
      url: `https://example.com/${uniqueName('article-enrichment-feed')}.xml`,
      feedTags: []
    });
  });

  it.each([
    [493, 538, false, false, true],
    [499, 500, false, true, true],
    [499, 500, true, false, true],
    [499, 500, true, true, false],
    [499, 499, false, false, false],
    [500, 530, false, false, false]
  ])('handles %i to %i characters with summary=%s and publisher Tags=%s', async (before, after, summary, tagged, expected) => {
    const categories = tagged ? ['Publisher'] : [];
    const data = articleData(uniqueName('crossing'), {
      aiAnalysisStatus: 'complete', contentText: 'a'.repeat(before), categories
    });
    const { article } = await saveArticle(feed, data, {
      ...analysis, contentSummaryBullets: summary ? ['Existing summary'] : []
    }, actionResult);
    const clock = new Date('2026-08-28T12:00:00Z');
    const retained = { status: 'read', readAt: clock, savedInd: 1, savedAt: clock, openedOriginalCount: 2 };
    await article.update({ ...retained, aiAnalysisCompletedAt: clock });
    const where = { articleId: article.id, userId: feed.userId };
    await Tag.create({ ...where, tagType: 'manual', name: 'manual' });
    const revised = { ...data, contentText: 'b'.repeat(after), contentTextHash: 'revised-text',
      contentOriginal: '<p>Revised</p>', contentHtml: '<p>Revised</p>', contentSourceHash: 'revised-source' };
    await revise(feed, article, revised);
    await article.reload();
    expect(article).toMatchObject({ ...retained, aiAnalysisStatus: expected ? 'pending' : 'complete',
      aiAnalysisCompletedAt: expected ? null : clock });
    expect(await ProcessingJob.count({ where })).toBe(expected ? 1 : 0);
    if (!expected) return;
    const job = await ProcessingJob.findOne({ where });
    expect(job.payload.expectedContentTextHash).toBe(revised.contentTextHash);
    mocked.analyzeArticleContent.mockResolvedValue({ ...analysis, contentSummaryBullets: ['Revised fact'],
      tags: tagged ? [] : ['generated'] });
    await expect(handleArticleEnrichmentJob(job)).resolves.toMatchObject({ status: 'completed' });
    await article.reload();
    expect(article).toMatchObject({ ...retained, aiAnalysisStatus: 'complete', contentSummaryBullets: ['Revised fact'],
      aiAnalysisProvenance: { contentTextHash: revised.contentTextHash } });
    const tags = await Tag.findAll({ where });
    expect(tags.map(tag => tag.name)).toEqual(expect.arrayContaining(['manual', tagged ? 'publisher' : 'generated']));
    await revise(feed, article, { ...revised, title: 'Ordinary correction' });
    expect(await ProcessingJob.count({ where })).toBe(1);
    expect((await article.reload()).aiAnalysisStatus).toBe('complete');
  });

  it.each(['rule', 'feed'])('preserves completed analysis through revisions with overlapping %s tags', async tagType => {
    const suffix = uniqueName(tagType);
    const data = articleData(suffix, { categories: ['Provider', 'OpenAI'] });
    const actions = { ...actionResult, tags: tagType === 'rule' ? ['OpenAI'] : [] };
    await feed.update({ feedTags: tagType === 'feed' ? ['OpenAI'] : [] });
    mocked.analyzeArticleContent.mockResolvedValue({ ...analysis, qualityScore: 91 });

    const { article } = await saveArticle(feed, data, analysis, actions, {}, {
      providerTags: data.categories,
      actionResult: actions
    });
    const job = await ProcessingJob.findOne({ where: { articleId: article.id } });
    await expect(handleArticleEnrichmentJob(job)).resolves.toMatchObject({ status: 'completed' });
    await article.reload();
    expect(article.aiAnalysisStatus).toBe('complete');
    expect(article.qualityScore).toBe(91);

    const completedAt = article.aiAnalysisCompletedAt;
    const provenance = article.aiAnalysisProvenance;
    expect(provenance).toMatchObject({ inputHash: job.payload.expectedAnalysisInputHash,
      contentTextHash: data.contentTextHash, contractVersion: 1 });
    await ProcessingJob.destroy({ where: { articleId: article.id } });
    mocked.analyzeArticleContent.mockClear();
    for (const title of ['First publisher correction', 'Second publisher correction']) {
      const result = await revise(feed, article, { ...data, title,
        contentText: `Corrected body: ${title}`, contentTextHash: `corrected-hash-${title}` },
        { ...actions, qualityScore: 1, advertisementScore: 1 });
      expect(result).toMatchObject({ newArticles: 0, updatedArticles: 1 });
      await article.reload();
      expect(article).toMatchObject({ title, aiAnalysisStatus: 'complete', qualityScore: 91,
        aiAnalysisProvenance: provenance, aiAnalysisCompletedAt: completedAt });
      expect(article.contentTextHash).not.toBe(provenance.contentTextHash);
      expect(await ProcessingJob.count({ where: { articleId: article.id } })).toBe(0);
    }
    expect(mocked.analyzeArticleContent).not.toHaveBeenCalled();
  });

  it('rolls back a new article when its enrichment job cannot be inserted', async () => {
    const suffix = uniqueName('new');
    const data = articleData(suffix);
    const queueError = new Error('Queue insert failed');
    const insert = vi.spyOn(ProcessingJob, 'create').mockRejectedValue(queueError);
    try {
      await expect(saveArticle(feed, data, analysis, actionResult, {}, {
        providerTags: data.categories,
        actionResult
      })).rejects.toBe(queueError);
    } finally {
      insert.mockRestore();
    }
    expect(await Article.findOne({ where: { url: data.link } })).toBeNull();
  });

  it.each(['content', 'description', 'title'])('preserves all retained state on a %s revision and leaves legacy provenance unknown', async kind => {
    const suffix = uniqueName(kind);
    const data = articleData(suffix, { aiAnalysisStatus: 'complete' });
    const { article } = await saveArticle(feed, data, { ...analysis, tags: ['inferred-topic'],
      contentSummaryBullets: ['Previously analyzed fact'] }, actionResult);
    const supportingArticle = await Article.create({ userId: feed.userId, feedId: feed.id,
      title: 'Other reporting', publishedAt: data.publishedAt });
    const event = await Event.create({ userId: feed.userId, representativeArticleId: article.id,
      developingArticleId: supportingArticle.id, articleCount: 2 });
    await supportingArticle.update({ eventId: event.id });
    const clock = new Date('2026-08-28T12:00:00Z');
    const retained = { eventId: event.id, aiAnalysisCompletedAt: clock, aiAnalysisProvenance: null,
      articleVector: [1, 0], embedding_model: 'test-model', interestScore: 0.5,
      status: 'read', readAt: clock, savedInd: 1, savedAt: clock,
      openedOriginalCount: 2, lastOpenedOriginalAt: clock, positiveInd: 1, positiveFeedbackAt: clock,
      negativeInd: 0, negativeFeedbackAt: null, firstSeen: clock,
      attentionBucket: 3, lastMeaningfulReadAt: clock, interestScoredAt: clock };
    await article.update(retained);
    const changes = kind === 'content'
      ? { contentOriginal: '<p>Corrected body</p>', contentHtml: '<p>Corrected body</p>',
          contentText: 'Corrected body', contentTextHash: 'corrected-text-hash', contentSourceHash: 'corrected-source-hash' }
      : { [kind]: 'Corrected publisher text' };
    await revise(feed, article, { ...data, ...changes });
    await article.reload();
    expect(article).toMatchObject(changes);
    await event.reload();
    expect(event).toMatchObject({ representativeArticleId: article.id, developingArticleId: supportingArticle.id, articleCount: 2 });
    expect(article).toMatchObject({ ...retained, aiAnalysisStatus: 'complete',
      contentSummaryBullets: ['Previously analyzed fact'], qualityScore: 70,
      toneScore: 70, advertisementScore: 70 });
    expect(await Tag.count({ where: { articleId: article.id, tagType: 'inferred', name: 'inferred-topic' } })).toBe(1);
    expect(await ProcessingJob.count({ where: { articleId: article.id } })).toBe(0);
  });

  it('keeps completed scoring when a longer revision is filtered', async () => {
    const data = articleData(uniqueName('filtered-crossing'), { aiAnalysisStatus: 'complete' });
    const { article } = await saveArticle(feed, data, analysis, actionResult);
    await revise(feed, article, { ...data, contentText: 'x'.repeat(500), contentTextHash: 'longer',
      contentOriginal: '<p>Longer</p>', contentSourceHash: 'longer-source' }, { ...actionResult, shouldDiscard: true });
    expect((await article.reload()).aiAnalysisStatus).toBe('complete');
    expect(await ProcessingJob.count({ where: { articleId: article.id } })).toBe(0);
  });

  it.each(['skipped', 'filtered', 'disabled feed', 'disabled inference', 'duplicate'])(
    'does not schedule ineligible revised analysis for %s', async reason => {
      const data = articleData(uniqueName('ineligible'), { aiAnalysisStatus: reason === 'skipped' ? 'skipped' : 'failed' });
      const { article } = await saveArticle(feed, data, analysis, actionResult);
      if (reason === 'duplicate') {
        const { article: canonical } = await saveArticle(feed, articleData(uniqueName('canonical')), analysis, actionResult);
        await article.update({ duplicateOfArticleId: canonical.id });
      }
      if (reason === 'disabled feed') await feed.update({ applyAiAnalysis: false });
      if (reason === 'disabled inference') vi.stubEnv('SKIP_ARTICLE_CLASSIFICATION_ANALYSIS', 'true');
      try {
        await revise(feed, article, { ...data, title: 'Revised' }, { ...actionResult, shouldDiscard: reason === 'filtered' });
        expect((await article.reload()).aiAnalysisStatus).toBe(data.aiAnalysisStatus);
        expect(await ProcessingJob.count({ where: { articleId: article.id } })).toBe(0);
      } finally {
        if (reason === 'disabled feed') await feed.update({ applyAiAnalysis: true });
        vi.unstubAllEnvs();
      }
    }
  );

  it('does not reopen failed work for identical analysis inputs', async () => {
    const data = articleData(uniqueName('unchanged'), { aiAnalysisStatus: 'failed' });
    const { article } = await saveArticle(feed, data, analysis, actionResult);
    await revise(feed, article, { ...data, author: 'Changed byline' });
    expect((await article.reload()).aiAnalysisStatus).toBe('failed');
    expect(await ProcessingJob.count({ where: { articleId: article.id } })).toBe(0);
  });

  it('does not reopen analysis completed between planning and saving a revision', async () => {
    const data = articleData(uniqueName('finished'));
    const { article } = await saveArticle(feed, data, analysis, actionResult);
    await Article.update({ aiAnalysisStatus: 'complete' }, { where: { id: article.id } });
    await revise(feed, article, { ...data, title: 'New title after analysis' });
    expect((await article.reload()).aiAnalysisStatus).toBe('complete');
    expect(await ProcessingJob.count({ where: { articleId: article.id } })).toBe(0);
  });

  it('reuses an active job when a revision returns to an earlier input', async () => {
    const data = articleData(uniqueName('reverted'));
    const { article } = await saveArticle(feed, data, analysis, actionResult, {}, { actionResult });
    const first = await ProcessingJob.findOne({ where: { articleId: article.id } });
    await revise(feed, article, { ...data, title: 'Temporary correction' });
    await article.update({ aiAnalysisStatus: 'failed' });
    await revise(feed, article, data);
    expect(await ProcessingJob.count({ where: { articleId: article.id } })).toBe(2);
    expect((await article.reload()).aiAnalysisStatus).toBe('pending');
    mocked.analyzeArticleContent.mockResolvedValue(analysis);
    await expect(handleArticleEnrichmentJob(first)).resolves.toMatchObject({ status: 'completed' });
  });

  it('rolls back publisher changes and tags if scheduling the new version fails', async () => {
    const data = articleData(uniqueName('rollback'), { aiAnalysisStatus: 'failed' });
    const { article } = await saveArticle(feed, data, analysis, actionResult);
    const enqueue = vi.spyOn(ProcessingJob, 'create').mockRejectedValueOnce(new Error('queue failure'));
    try {
      await expect(revise(feed, article, { ...data, title: 'Correction', categories: ['Replacement'] }))
        .rejects.toThrow('queue failure');
    } finally {
      enqueue.mockRestore();
    }
    expect(await article.reload()).toMatchObject({ title: data.title, aiAnalysisStatus: 'failed' });
    expect(await Tag.count({ where: { articleId: article.id, tagType: 'provider', name: 'provider' } })).toBe(1);
  });

  it.each(['pending', 'processing', 'failed'])('schedules the revised input for %s analysis and rejects the old result', async status => {
    const data = articleData(uniqueName('pending-revision'));
    const { article } = await saveArticle(feed, data, analysis, actionResult, {}, { actionResult });
    const job = await ProcessingJob.findOne({ where: { articleId: article.id } });
    await article.update({ aiAnalysisStatus: status, qualityScoreActionOverrideInd: true, qualityScore: 93 });
    mocked.analyzeArticleContent.mockClear();
    const corrected = { ...data, title: 'Corrected pending title', categories: ['New topic'] };
    await revise(feed, article, corrected);
    await expect(handleArticleEnrichmentJob(job)).resolves.toMatchObject({ status: 'obsolete', reason: 'stale_version' });
    await article.reload();
    expect(article).toMatchObject({ aiAnalysisStatus: 'pending', aiAnalysisProvenance: null });
    expect(mocked.analyzeArticleContent).not.toHaveBeenCalled();
    await revise(feed, article, corrected);
    const jobs = await ProcessingJob.findAll({ where: { articleId: article.id } });
    expect(jobs).toHaveLength(2);
    const current = jobs.find(row => row.id !== job.id);
    expect(current.payload.scoreOverrides.qualityScore).toBe(93);
    mocked.analyzeArticleContent.mockResolvedValue(analysis);
    await expect(handleArticleEnrichmentJob(current)).resolves.toMatchObject({ status: 'completed' });
    expect((await article.reload()).aiAnalysisProvenance.inputHash).toBe(current.payload.expectedAnalysisInputHash);
  });
});
