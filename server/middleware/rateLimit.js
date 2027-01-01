import { rateLimit } from 'express-rate-limit';

const DEFAULT_WINDOW_MS = 15 * 60 * 1000;
const DEFAULT_API_LIMIT = 10_000;
const DEFAULT_ARTICLE_INTERACTION_LIMIT = 3000;
const DEFAULT_MCP_LIMIT = 100;
const DEFAULT_PASSWORD_RESET_WINDOW_MS = 60 * 60 * 1000;
const DEFAULT_PASSWORD_RESET_LIMIT = 5;
const DEFAULT_HTML_XPATH_PREVIEW_LIMIT = 20;

// This function reads a positive integer from the environment or uses its default.
const getPositiveInteger = (name, defaultValue) => {
  const value = process.env[name];

  if (value === undefined) {
    return defaultValue;
  }

  const parsedValue = Number(value);

  if (!Number.isSafeInteger(parsedValue) || parsedValue <= 0) {
    throw new Error(`${name} must be a positive integer`);
  }

  return parsedValue;
};

// This function excludes requests that should remain available without rate limiting.
const skipRateLimit = req => {
  const requestPath = req.originalUrl.split('?')[0];

  return (
    req.method === 'OPTIONS' ||
    requestPath === '/api/health' ||
    requestPath === '/api/health/'
  );
};

// This function creates a rate limiter with RSSMonster's shared response behavior.
export const createRateLimiter = ({ windowMs, limit, identifier }) =>
  rateLimit({
    windowMs,
    limit,
    identifier,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    skip: skipRateLimit,
    handler: (_req, res) =>
      res.append('Access-Control-Expose-Headers', 'Retry-After').status(429).json({
        message: 'Too many requests. Please try again later.'
      })
  });

const apiWindowMs = getPositiveInteger(
  'API_RATE_LIMIT_WINDOW_MS',
  DEFAULT_WINDOW_MS
);
const apiLimit = getPositiveInteger('API_RATE_LIMIT_MAX', DEFAULT_API_LIMIT);
const mcpWindowMs = getPositiveInteger(
  'MCP_RATE_LIMIT_WINDOW_MS',
  DEFAULT_WINDOW_MS
);
const mcpLimit = getPositiveInteger('MCP_RATE_LIMIT_MAX', DEFAULT_MCP_LIMIT);

// Keep frequent reading interactions out of the general API request budget.
const isArticleInteraction = req => {
  const path = req.originalUrl.split('?')[0];
  if (req.method === 'GET') return /^\/api\/(?:articles|smartfolders\/counts)\/?$/i.test(path);
  if (req.method !== 'POST') return false;
  if (/^\/api\/manager\/overview-counts\/?$/i.test(path)) return true;
  return /^\/api\/articles\/(?:sync-actions|observations|details|markasread|markallasread|(?:markasseen|marktounread)\/[^/]+)\/?$/i.test(path);
};

export const createApiRateLimiter = ({
  windowMs = apiWindowMs,
  limit = apiLimit,
  articleInteractionLimit = getPositiveInteger(
    'ARTICLE_INTERACTION_RATE_LIMIT_MAX',
    DEFAULT_ARTICLE_INTERACTION_LIMIT
  )
} = {}) => {
  const generalLimiter = createRateLimiter({ windowMs, limit, identifier: 'api' });
  const articleLimiter = createRateLimiter({
    windowMs,
    limit: articleInteractionLimit,
    identifier: 'article-interaction'
  });

  return (req, res, next) =>
    (isArticleInteraction(req) ? articleLimiter : generalLimiter)(req, res, next);
};

export const apiRateLimiter = createApiRateLimiter();

export const mcpRateLimiter = createRateLimiter({
  windowMs: mcpWindowMs,
  limit: mcpLimit,
  identifier: 'mcp'
});

export const createPasswordResetRateLimiter = ({
  windowMs = getPositiveInteger(
    'PASSWORD_RESET_RATE_LIMIT_WINDOW_MS',
    DEFAULT_PASSWORD_RESET_WINDOW_MS
  ),
  limit = getPositiveInteger('PASSWORD_RESET_RATE_LIMIT_MAX', DEFAULT_PASSWORD_RESET_LIMIT)
} = {}) => createRateLimiter({
  windowMs,
  limit,
  identifier: 'password-reset'
});

export const passwordResetRateLimiter = createPasswordResetRateLimiter();

export const htmlXpathPreviewRateLimiter = createRateLimiter({
  windowMs: apiWindowMs,
  limit: getPositiveInteger(
    'HTML_XPATH_PREVIEW_RATE_LIMIT_MAX',
    DEFAULT_HTML_XPATH_PREVIEW_LIMIT
  ),
  identifier: 'html-xpath-preview'
});
