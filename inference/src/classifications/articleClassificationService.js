// inference/src/classifications/articleClassificationService.js
import { createCompatibleClient } from '../providers/openaiCompatible.js';
import { createStructuredCompletion } from '../providers/structuredCompletion.js';
import {
  getArticleScoringConfig,
  getGenerationConfig,
  getCompatibleApiKey,
  getOpenAIOmitTemperature
} from '../config/config.js';
import modernBertArticleScoringProvider from './providers/modernBertArticleScoringProvider.js';
import qwenGenerationProvider from '../generation/providers/qwenGenerationProvider.js';
import { getSafeErrorDetails, logInferenceDebug } from '../debug.js';
import {
  recordSummary, recordGenerationRetry, recordGenerationFallback, recordIncompleteGeneration
} from '../resourceMonitor.js';
import { getInferenceRequestId } from '../middleware/requestLifecycle.js';
import { isInferenceQueueControlError } from '../queue/inferenceWorkQueue.js';

const normalizeTagName = tag => String(tag || '').trim().toLowerCase();
const TAG_HIERARCHY_SEPARATOR = /\s*(?:\/|>|→|›|\|)\s*/u;
const normalizeGeneratedTag = tag => normalizeTagName(tag)
  .replace(/[^\p{L}\p{N}]+/gu, ' ')
  .replace(/\s+/g, ' ')
  .trim()
  .slice(0, 32)
  .trim();

const splitTagHierarchy = tag => String(tag || '')
  .split(TAG_HIERARCHY_SEPARATOR)
  .map(normalizeGeneratedTag)
  .filter(Boolean);

// Expands explicit hierarchy-like model output into independent tags.
const normalizeGeneratedTags = tags => tags.flatMap(splitTagHierarchy);
const generationConfig = getGenerationConfig();
const articleScoringConfig = getArticleScoringConfig();
const hasApiKey = Boolean(getCompatibleApiKey('GENERATION'));
const omitTemperature = getOpenAIOmitTemperature();
const canGenerate = generationConfig.provider === 'local' || hasApiKey;
const client = generationConfig.provider === 'openai-compatible' && hasApiKey
  ? createCompatibleClient('GENERATION')
  : null;
const scoringClient = articleScoringConfig.provider === 'openai-compatible' && getCompatibleApiKey('CLASSIFICATION')
  ? createCompatibleClient('CLASSIFICATION')
  : null;
let openAIQueue = Promise.resolve();
let rateLimitDelay = 0;

const getRequestLogContext = () => {
  const requestId = getInferenceRequestId();
  return requestId ? ` requestId=${requestId}` : '';
};

const getGenerationRequestContext = context => ({
  requestId: context.requestId || getInferenceRequestId(),
  signal: context.signal
});

const defaultAnalysis = () => ({
  contentSummaryBullets: [],
  tags: [],
  advertisementScore: 70,
  toneScore: 70,
  qualityScore: 70
});

// Treat a validated code as advisory metadata; the article text remains authoritative.
const languageHintLines = language => {
  if (typeof language !== 'string' || language.length > 100) return [];
  try {
    const locale = new Intl.Locale(language);
    if (['und', 'mul', 'zxx'].includes(locale.language) ||
      !new Intl.DisplayNames(['en'], { type: 'language', fallback: 'none' }).of(locale.language)) return [];
    return [`Article language hint: ${locale.baseName}. Infer from the article text if it conflicts.`];
  } catch {
    return [];
  }
};

const truncateContentForLLM = (text, maxChars = 3500) => {
  if (!text || text.length <= maxChars) return text;
  return `${text.slice(0, 3000)}\n...\n${text.slice(-500)}`;
};

// Only salvage a complete JSON string prefix of a capped local summary.
// Never complete an unfinished sentence or search arbitrary prose for facts.
const cappedSummary = raw => {
  const opening = /^\s*\{\s*"contentSummaryBullets"\s*:\s*\[/.exec(raw);
  if (!opening) return null;
  const item = /\s*("(?:[^"\\]|\\.)*")\s*([,\]]|$)/y;
  item.lastIndex = opening[0].length;
  const bullets = [];
  while (bullets.length < 3) {
    const match = item.exec(raw);
    if (!match) return null;
    try {
      const fact = JSON.parse(match[1]).trim();
      if (!fact) return null;
      bullets.push(fact);
    } catch {
      return null;
    }
    if (match[2] !== ',') break;
  }
  return bullets.length === 3 ? { contentSummaryBullets: bullets } : null;
};

const parseJsonObject = (raw, diagnostics = {}) => {
  diagnostics.parse = 'empty';
  if (typeof raw !== 'string' || !raw.trim()) return {};
  try {
    diagnostics.parse = 'json';
    return JSON.parse(raw) ?? {};
  } catch {
    const match = raw.match(/\{[\s\S]*\}/);
    if (match) {
      try {
        diagnostics.parse = 'wrapped';
        return JSON.parse(match[0]) ?? {};
      } catch {
        // Record only the outcome. The response may contain publisher content.
      }
    }
    const recovered = diagnostics.limitReached && cappedSummary(raw);
    if (recovered) {
      diagnostics.parse = 'recovered';
      return recovered;
    }
    diagnostics.parse = 'malformed';
    return {};
  }
};

const bucketScore = (value, fallback = 70) => {
  const number = Number(value);
  if (!Number.isFinite(number)) return fallback;
  return [0, 10, 20, 30, 40, 50, 60, 70, 80, 90, 100]
    .reduce((previous, current) =>
      Math.abs(current - number) < Math.abs(previous - number) ? current : previous
    );
};

const callOpenAI = ({
  prompt, maxCompletionTokens, rateLimitDelayMs, operation, model,
  requestClient = client, capability = 'GENERATION', reasoningEffort, diagnostics
}) => {
  const result = openAIQueue.then(async () => {
    try {
      if (rateLimitDelay > 0) {
        await new Promise(resolve => setTimeout(resolve, rateLimitDelay));
      }
      const raw = await createStructuredCompletion(requestClient, {
        model,
        messages: [
          { role: 'system', content: 'You produce strict JSON only.' },
          { role: 'user', content: prompt }
        ],
        ...(omitTemperature ? {} : { temperature: 0.2 }),
        max_completion_tokens: maxCompletionTokens
      }, { capability, operation, reasoningEffort });
      return parseJsonObject(raw, diagnostics);
    } catch (error) {
      if (error?.message?.includes('429') || error?.message?.toLowerCase().includes('rate limit')) {
        rateLimitDelay = rateLimitDelayMs;
        console.warn(
          `[OpenAI LLM] ${operation} rate limit hit, enabling request delay` +
          getRequestLogContext()
        );
      }
      console.error(
        `Error during article ${operation}${getRequestLogContext()}:`,
        getSafeErrorDetails(error)
      );
      // Let the enrichment worker retry instead of persisting default scores as complete.
      throw error instanceof Error ? error : new Error('Article inference provider failed', { cause: error });
    }
  });
  openAIQueue = result.catch(() => {});
  return result;
};

const callGenerationProvider = ({
  prompt,
  maxCompletionTokens,
  rateLimitDelayMs,
  operation,
  diagnostics
}, context = {}) => {
  if (generationConfig.provider === 'local') {
    return qwenGenerationProvider.generate({
      systemPrompt: 'You produce strict JSON only.',
      prompt,
      maxNewTokens: maxCompletionTokens,
      ...(diagnostics && { includeUsage: true }),
      operation,
      ...getGenerationRequestContext(context)
    }).then(result => {
      if (!diagnostics || typeof result === 'string') return parseJsonObject(result, diagnostics);
      diagnostics.completionTokens = result.completionTokens;
      diagnostics.limitReached = result.completionTokens >= maxCompletionTokens;
      return parseJsonObject(result.text, diagnostics);
    }).catch(error => {
      if (isInferenceQueueControlError(error)) throw error;
      console.error(
        `Error during article ${operation}${getRequestLogContext()}:`,
        getSafeErrorDetails(error)
      );
      throw error instanceof Error ? error : new Error('Article inference provider failed', { cause: error });
    });
  }

  return callOpenAI({
    prompt,
    maxCompletionTokens,
    rateLimitDelayMs,
    operation,
    diagnostics,
    model: generationConfig.articleModel,
    reasoningEffort: generationConfig.reasoningEffort
  });
};

const summaryOutcome = ({ parse, limitReached }, candidates, bullets) => {
  if (parse === 'empty' || parse === 'recovered') return parse;
  if (parse === 'malformed') return limitReached ? 'limit_incomplete' : 'malformed';
  if (!Array.isArray(candidates)) return 'invalid_shape';
  if (!candidates.length) return 'empty_array';
  return bullets.length ? 'accepted' : 'filtered';
};

const summaryBullets = parsed => Array.isArray(parsed.contentSummaryBullets)
  ? parsed.contentSummaryBullets
    .filter(bullet => typeof bullet === 'string' && bullet.trim())
    .map(bullet => bullet.trim())
    .slice(0, 7)
  : [];

const articleTags = tags => [...new Set(normalizeGeneratedTags(tags))].slice(0, 5);

// A short keyword string keeps the local model from continuing an open-ended Tag array.
const generateLocalSummaryAndTags = async (input, context, keywordsFirst = false) => {
  const startedAt = Date.now();
  const diagnostics = {};
  const text = truncateContentForLLM(input.text);
  const title = input.title || '';
  const instructions = [
    'Choose exactly three specific search keywords from the title or text, separated by commas. Prefer named entities.',
    'Write exactly three distinct standalone facts in the article language, at most 15 words each.',
    ...languageHintLines(input.language)
  ];
  const prompt = keywordsFirst ? [
    'Summarize this article. Use only facts supported by the text.',
    ...instructions,
    'Return only compact JSON: {"keywords":"keyword, keyword, keyword","contentSummaryBullets":["First fact.","Second fact.","Third fact."]}',
    `Title: ${title}`, 'Article:', text
  ] : [
    'You are a precise, neutral, and reliable assistant summarizing one RSS article.',
    ...instructions,
    'Return only compact JSON: {"contentSummaryBullets":["First fact.","Second fact.","Third fact."],"keywords":"keyword, keyword, keyword"}',
    `Article Title: ${title}`, 'Article Content:', '```', text, '```'
  ];
  const parsed = await callGenerationProvider({
    diagnostics,
    prompt: prompt.join('\n'),
    maxCompletionTokens: keywordsFirst ? 224 : 176,
    operation: 'article-bullet-summary'
  }, context);
  const bullets = [...new Set(summaryBullets(parsed))].slice(0, 3);
  const keywords = typeof parsed.keywords === 'string' ? parsed.keywords.split(',') : parsed.keywords ?? parsed.tags;
  const tags = articleTags(Array.isArray(keywords)
    ? keywords.filter(tag => typeof tag === 'string' && tag.trim().toLowerCase() !== 'keyword')
    : []);
  const outcome = summaryOutcome(diagnostics, parsed.contentSummaryBullets, bullets);
  const durationMs = Date.now() - startedAt;
  recordSummary(outcome, durationMs, diagnostics);
  logInferenceDebug(
    `completed bullet-summary provider=local count=${bullets.length} tags=${tags.length} ` +
    `durationMs=${durationMs} outcome=${outcome} parse=${diagnostics.parse} ` +
    `completionTokens=${diagnostics.completionTokens ?? 'unknown'} keywordsFirst=${keywordsFirst}`
  );
  return { contentSummaryBullets: bullets, tags };
};

const extractSummary = text => {
  const bullets = [];
  const sentences = new Intl.Segmenter(undefined, { granularity: 'sentence' });
  for (const { segment } of sentences.segment(text.trim().slice(0, 3500))) {
    if (segment.trim()) bullets.push(segment.trim());
    if (bullets.length === 3) break;
  }
  return bullets;
};

const localArticleGeneration = async (input, context) => {
  const result = await generateLocalSummaryAndTags(input, context);
  if (result.contentSummaryBullets.length === 3 && result.tags.length) return result;

  // Greedy decoding repeats the same failure on the same prompt. Change field order once.
  recordGenerationRetry();
  const retry = await generateLocalSummaryAndTags(input, context, true);
  if (retry.contentSummaryBullets.length > result.contentSummaryBullets.length) {
    result.contentSummaryBullets = retry.contentSummaryBullets;
  }
  if (!result.tags.length) result.tags = retry.tags;

  // If both responses omit a field, extract it from the source without another model call.
  if (!result.contentSummaryBullets.length || !result.tags.length) recordGenerationFallback();
  if (!result.contentSummaryBullets.length) result.contentSummaryBullets = extractSummary(input.text);
  if (!result.tags.length) {
    const words = `${input.title || ''} ${input.text.trim().slice(0, 500)}`.match(/[\p{L}\p{N}]+/gu) || [];
    const terms = words.filter(word => word.length >= 4);
    result.tags = articleTags(terms.length ? terms : words).slice(0, 3);
  }
  return result;
};

// Generates only the concise factual bullets used by article presentation.
export async function generateBulletSummary(input, context = {}) {
  const bullets = await requestBulletSummary(input, context);
  if (bullets.length) return bullets;

  // Change the prompt once so greedy decoding can recover without requesting Tags.
  recordGenerationRetry();
  const retry = await requestBulletSummary(input, context, true);
  if (retry.length) return retry;
  recordGenerationFallback();
  return extractSummary(input.text);
}

async function requestBulletSummary({
  text,
  title,
  feedName,
  language,
  rateLimitDelayMs = 0
}, context, retry = false) {
  const startedAt = Date.now();
  logInferenceDebug(
    `calling bullet-summary provider=${generationConfig.provider}`
  );
  const prompt = (retry ? [
    'Write three short standalone facts in the article language. Return only compact JSON.',
    '{"contentSummaryBullets":["First fact.","Second fact.","Third fact."]}',
    ...languageHintLines(language),
    `Title: ${title || ''}`, 'Article:', truncateContentForLLM(text)
  ] : [
    'You are a precise, neutral, and reliable assistant summarizing one RSS article.',
    '',
    generationConfig.provider === 'local'
      ? 'Write exactly three short facts in the article language. Use at most 15 words per fact.'
      : 'Write 3-6 bullet point summaries:',
    '- Each bullet expresses one clear fact or takeaway.',
    '- Use no filler, commentary, or subjective language.',
    '- Each bullet must stand on its own.',
    '',
    'Return ONLY valid JSON with exactly this key:',
    generationConfig.provider === 'local'
      ? '{"contentSummaryBullets":["First fact.","Second fact.","Third fact."]}'
      : '{"contentSummaryBullets":["string"]}',
    '',
    `Feed Name: ${feedName || 'unknown'}`,
    `Article Title: ${title || ''}`,
    ...languageHintLines(language),
    'Article Content:',
    '```',
    truncateContentForLLM(text),
    '```'
  ]).join('\n');
  const diagnostics = {};
  const parsed = await callGenerationProvider({
    diagnostics,
    prompt,
    maxCompletionTokens: generationConfig.provider === 'local' ? 144 : 250,
    rateLimitDelayMs,
    operation: 'article-bullet-summary'
  }, context);
  const bullets = summaryBullets(parsed);
  const outcome = summaryOutcome(diagnostics, parsed.contentSummaryBullets, bullets);
  const durationMs = Date.now() - startedAt;
  recordSummary(outcome, durationMs, diagnostics);
  logInferenceDebug(
    `completed bullet-summary provider=${generationConfig.provider} ` +
    `count=${bullets.length} durationMs=${durationMs} ` +
    `outcome=${outcome} parse=${diagnostics.parse} completionTokens=${diagnostics.completionTokens ?? 'unknown'} ` +
    `limitReached=${diagnostics.limitReached ?? 'unknown'} model=${generationConfig.provider === 'local' ? generationConfig.modelId : generationConfig.articleModel} ` +
    `threads=${generationConfig.provider === 'local' ? process.env.INFERENCE_CPU_THREADS || 'auto' : 'remote'}`
  );
  return bullets;
}

// Generates only content-specific tags; feed-category tags are merged by orchestration.
export async function generateTags({
  text,
  title,
  categories,
  feedName,
  language,
  rateLimitDelayMs = 0
}, context = {}) {
  const startedAt = Date.now();
  logInferenceDebug(
    `calling tag-generation provider=${generationConfig.provider}`
  );
  const prompt = [
    'You are a precise assistant generating tags for one RSS article.',
    '',
    'Provide 3-5 SEO-friendly tags:',
    '- Each array item must represent exactly one concise concept.',
    '- Use one or at most two words per tag, lowercase, without punctuation or duplicates.',
    '- Prefer named entities, products, laws, events, policies, and mechanisms.',
    '- Avoid broad tags: news, politics, economy, business, technology, finance, world.',
    '- Keep established multi-word concepts readable, such as rate hike or export controls.',
    '- Never copy a category hierarchy into one tag and never concatenate separate category',
    '  levels. For "news / computers / browsers", return separate relevant tags such as',
    '  "computers" and "browsers"; never return "news computers browsers" or',
    '  "newscomputersbrowsers".',
    '- At least two tags should refer to concrete entities or mechanisms.',
    '- Categories are only a starting signal; discard categories that remain broad.',
    '',
    'Return ONLY valid JSON with exactly this key: {"tags":["string"]}',
    '',
    `Feed Name: ${feedName || 'unknown'}`,
    `Article Title: ${title || ''}`,
    ...languageHintLines(language),
    `Article Categories: ${categories.join(', ')}`,
    'Article Content:',
    '```',
    truncateContentForLLM(text),
    '```'
  ].join('\n');
  const parsed = await callGenerationProvider({
    prompt,
    maxCompletionTokens: 120,
    rateLimitDelayMs,
    operation: 'article-tag-generation'
  }, context);
  const tags = Array.isArray(parsed.tags) ? parsed.tags.slice(0, 5) : [];
  logInferenceDebug(
    `completed tag-generation provider=${generationConfig.provider} ` +
    `count=${tags.length} durationMs=${Date.now() - startedAt}`
  );
  return tags;
}

// Generates only advertisement, tone, and writing/information-quality scores.
export async function scoreArticle({
  text,
  title,
  feedName,
  language,
  rateLimitDelayMs = 0
}, context = {}) {
  const startedAt = Date.now();
  logInferenceDebug(
    `calling article-scoring provider=${articleScoringConfig.provider}`
  );
  if (articleScoringConfig.provider === 'local') {
    const scores = await modernBertArticleScoringProvider.score({
      text: truncateContentForLLM(text),
      title,
      feedName,
      requestId: context.requestId || getInferenceRequestId(),
      signal: context.signal,
      operation: 'article-scoring'
    });
    logInferenceDebug(
      'completed article-scoring provider=local ' +
      `durationMs=${Date.now() - startedAt}`
    );
    return scores;
  }

  const prompt = [
    'You are a precise, neutral, and consistent evaluator scoring one RSS article.',
    '',
    'Evaluate exactly three independent dimensions:',
    '1. qualityScore: writing craftsmanship, information quality, and readability.',
    '2. toneScore: emotional neutrality and restraint.',
    '3. advertisementScore: absence of commercial or promotional intent.',
    '',
    'Scores must be one of: 0,10,20,30,40,50,60,70,80,90,100.',
    'Score each dimension independently. A weakness in one dimension must not',
    'automatically reduce another dimension.',
    '',
    'Judge only the article text and title provided below.',
    'Do not infer quality from the publisher, feed name, topic, political viewpoint,',
    'subject matter, or your prior knowledge of the source.',
    '',
    'WRITING SCORE',
    'qualityScore measures writing craftsmanship, information quality, clarity,',
    'structure, and readability.',
    '',
    '- 100: exceptional professional writing; exceptionally clear, concise, natural,',
    '  well structured, and polished. Use sparingly.',
    '- 90: excellent writing with very strong clarity, flow, and structure.',
    '- 80: clearly above-average writing; polished and easy to follow.',
    '- 70: competent, normal professional writing with no major problems.',
    '- 60: somewhat weak; noticeable awkwardness, repetition, poor flow, or structure.',
    '- 40-50: substantially difficult, repetitive, fragmented, or poorly structured.',
    '- 0-30: extremely poor, incoherent, broken, spam-like, or largely unreadable.',
    '',
    'Consider:',
    '- clarity and precision',
    '- sentence construction',
    '- grammar and language quality',
    '- logical organization',
    '- flow between ideas',
    '- conciseness',
    '- unnecessary repetition',
    '- readability',
    '',
    'Do NOT reduce qualityScore because:',
    '- the article is emotional or opinionated',
    '- the topic is trivial or serious',
    '- you disagree with the article',
    '- the article contains advertising',
    '- the article is short, unless its writing itself is fragmented or incomplete',
    '',
    'TONE SCORE',
    'toneScore measures emotional neutrality and restraint.',
    'It does NOT measure whether the subject matter is positive or negative.',
    '',
    '- 100: completely calm, factual, neutral, and emotionally restrained.',
    '- 90: highly neutral with only minimal emotional or persuasive framing.',
    '- 80: mostly neutral with mild emotive, opinionated, or persuasive language.',
    '- 70: noticeable emotional or opinionated framing, but still reasonably restrained.',
    '- 60: clearly emotionally loaded, sensationalized, or provocative.',
    '- 40-50: strongly emotional, polarizing, manipulative, outraged, or fear-driven.',
    '- 0-30: extreme sensationalism, inflammatory rhetoric, manipulation, or agitation.',
    '',
    'Reduce toneScore for:',
    '- sensationalism',
    '- outrage or fear framing',
    '- catastrophizing',
    '- inflammatory or polarizing language',
    '- manipulative emotional language',
    '- false urgency',
    '- exaggerated claims used for emotional effect',
    '- excessive punctuation or capitalization used for emphasis',
    '- emotionally manipulative clickbait',
    '',
    'Do NOT reduce toneScore merely because the article discusses:',
    '- death, disasters, war, crime, illness, or other negative events',
    '- positive or celebratory events',
    '- controversial subjects',
    '- criticism presented in calm, factual language',
    '',
    'A factual article about a tragic event can score 100.',
    '',
    'ADVERTISEMENT SCORE',
    'advertisementScore measures absence of commercial, promotional, or self-promotional',
    'intent. A higher score means less promotion.',
    '',
    '- 100: entirely editorial; no meaningful promotional intent.',
    '- 90: editorial with only incidental references to products, services, or organizations.',
    '- 80: mostly editorial with small promotional elements.',
    '- 70: editorial content with noticeable promotion or calls to action.',
    '- 60: substantial promotional content mixed with editorial content.',
    '- 40-50: predominantly promotional, affiliate-driven, sponsored, or sales-oriented.',
    '- 0-30: essentially an advertisement, sales pitch, promotion, or commercial solicitation.',
    '',
    'Reduce advertisementScore for:',
    '- explicit product or service promotion',
    '- affiliate-driven recommendations',
    '- sponsored or advertorial messaging',
    '- repeated brand promotion',
    '- purchase calls to action',
    '- pricing, discounts, coupons, or sales language used to encourage a transaction',
    '- subscription or signup promotion when it is a significant part of the article',
    '- promotional self-marketing',
    '',
    'Do NOT reduce advertisementScore merely because:',
    '- a company, product, or service is discussed editorially',
    '- prices are reported as factual information',
    '- an article reviews a commercial product',
    '- a brand name appears in normal reporting',
    '- the feed or publisher itself is commercial',
    '',
    'Before returning the result, independently compare each selected score with the',
    'bucket immediately above and below it and choose the best-fitting bucket.',
    '',
    'Return ONLY valid JSON with exactly these keys and no additional text:',
    '{"qualityScore":70,"toneScore":70,"advertisementScore":70}',
    '',
    `Feed Name: ${feedName || 'unknown'}`,
    `Article Title: ${title || ''}`,
    ...languageHintLines(language),
    'Article Content:',
    '```',
    truncateContentForLLM(text),
    '```'
  ].join('\n');
  const parsed = await callOpenAI({
    prompt,
    maxCompletionTokens: 100,
    rateLimitDelayMs,
    operation: 'scoring',
    model: articleScoringConfig.modelId,
    requestClient: scoringClient,
    capability: 'CLASSIFICATION',
    reasoningEffort: articleScoringConfig.reasoningEffort
  });
  const scores = {
    advertisementScore: bucketScore(parsed.advertisementScore),
    toneScore: bucketScore(parsed.toneScore),
    qualityScore: bucketScore(parsed.qualityScore)
  };
  logInferenceDebug(
    'completed article-scoring provider=openai-compatible ' +
    `durationMs=${Date.now() - startedAt}`
  );
  return scores;
}

// Orchestrates generation and scoring into the server's existing contract.
async function analyzeArticleContent({
  text,
  title,
  categories: categoryNames,
  feedName,
  language,
  rateLimitDelayMs = 0
}, context = {}) {
  const startedAt = Date.now();
  logInferenceDebug(
    `received article-classification characters=${text?.length || 0}`
  );
  const categories = Array.isArray(categoryNames) ? categoryNames : [];
  const hasProviderTags = categories.some(category =>
    typeof category === 'string' && category.trim()
  );
  const analysis = defaultAnalysis();

  if (
    String(process.env.SKIP_ARTICLE_CLASSIFICATION_ANALYSIS).toLowerCase() === 'true' ||
    !text ||
    text.trim().length < 200
  ) {
    const reason = String(process.env.SKIP_ARTICLE_CLASSIFICATION_ANALYSIS).toLowerCase() === 'true'
      ? 'disabled'
      : 'below-200-characters';
    logInferenceDebug(`skipped article-classification reason=${reason}`);
    return analysis;
  }

  const input = { text, title, categories, feedName, language, rateLimitDelayMs };
  if (canGenerate && text.length >= 500) {
    if (generationConfig.provider === 'local' && !hasProviderTags) {
      Object.assign(analysis, await localArticleGeneration(input, context));
    } else {
      analysis.contentSummaryBullets = await generateBulletSummary(input, context);
      if (hasProviderTags) {
        logInferenceDebug('skipped tag-generation reason=provider-tags-available');
      } else {
        analysis.tags = articleTags(await generateTags(input, context));
      }
    }
    if (!analysis.contentSummaryBullets.length || (!hasProviderTags && !analysis.tags.length)) {
      recordIncompleteGeneration();
    }
  } else if (text.length < 500) {
    logInferenceDebug(
      'skipped article-generation reason=below-500-characters'
    );
  } else {
    logInferenceDebug(
      'skipped article-generation reason=provider-unavailable'
    );
  }
  if (scoringClient || articleScoringConfig.provider === 'local') {
    Object.assign(analysis, await scoreArticle(input, context));
  }
  logInferenceDebug(
    `completed article-classification bullets=${analysis.contentSummaryBullets.length} ` +
    `tags=${analysis.tags.length} ` +
    `durationMs=${Date.now() - startedAt}`
  );
  return analysis;
}

export default analyzeArticleContent;
