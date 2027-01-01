// --------------------
// Load environment variables
// --------------------
const requiredEnvVars = [
  'JWT_SECRET',
  'FEVER_CREDENTIAL_SECRET'
];

for (const key of requiredEnvVars) {
  if (!process.env[key]) {
    throw new Error(`Missing required env var: ${key}`);
  }
}

// --------------------
// Imports
// --------------------
import express from 'express';
import morgan from 'morgan';
import cors from 'cors';
import fs from 'fs';
import https from 'https';
import http from 'node:http';
import { getAuthConfiguration } from './services/auth/configuration.js';
import {
  apiRateLimiter,
  mcpRateLimiter
} from './middleware/rateLimit.js';
import { handleInferenceDisabledError } from './middleware/inferenceAvailability.js';
import {
  REQUEST_LOG_FORMAT,
  requestUrlForLogging
} from './utils/requestLogging.js';
import { getTrustProxySetting } from './utils/trustProxy.js';
import { compressReadingJson } from './middleware/compressReadingJson.js';
import { createStaticMiddleware } from './utils/staticCache.js';
import { serveServiceWorkerFallback } from './utils/serviceWorkerFallback.js';

// Sequelize + models (single source of truth)
import db from './models/index.js';
const { sequelize } = db;

// Cache (dependency-injected)
import hotlink from './controllers/hotlink.js';

// Routes
import categoryRoutes from "./routes/category.js";
import feedRoutes from "./routes/feed.js";
import articleRoutes from "./routes/article.js";
import crawlRoutes from "./routes/crawl.js";
import managerRoutes from "./routes/manager.js";
import settingRoutes from "./routes/setting.js";
import feverRoutes from "./routes/fever.js";
import healthRoutes from "./routes/health.js";
import cleanupRoutes from "./routes/cleanup.js";
import authRoutes from "./routes/auth.js";
import userRoutes from "./routes/user.js";
import mcpRoutes from "./routes/mcp.js";
import agentRoutes from "./routes/agent.js";
import opmlRoutes from "./routes/opml.js";
import { OPML_PREVIEW_JSON_MAX_BYTES } from './services/feeds/opmlImport.js';
import actionRoutes from "./routes/action.js";
import rssRoutes from "./routes/rss.js";
import tagRoutes from "./routes/tag.js";
import smartFolderRoutes from "./routes/smartFolder.js";
import generatedFeedRoutes from './routes/generatedFeed.js';
import webhookRoutes from './routes/webhook.js';
import greaderRoutes from "./routes/greader.js";
import eventRoutes from "./routes/events.js";
import interestRoutes from "./routes/interests.js";
import sidebarRoutes from "./routes/sidebar.js";
import briefingRoutes from "./routes/briefing.js";
import pushRoutes from "./routes/push.js";

// Controller
import { closeOverviewStreams } from './controllers/overviewEvents.js';
import errorController from "./controllers/error.js";

// --------------------
// Express app
// --------------------
const app = express();
app.locals.evidenceVectors = new Map();
app.locals.rankedArticles = new Map();
app.locals.overviewCounts = new Map();

app.set('trust proxy', getTrustProxySetting());

// This function removes server-only article source fields from every JSON response.
const omitServerOnlyJsonFields = (key, value) =>
  key === 'contentOriginal' ? undefined : value;

app.set('json replacer', omitServerOnlyJsonFields);

// Logging
morgan.token('redacted-url', requestUrlForLogging);
app.use(morgan(REQUEST_LOG_FORMAT, {
  skip: () => process.env.VITEST === 'true'
}));

// Static assets
let serveStatic = createStaticMiddleware();
app.use((req, res, next) => serveStatic(req, res, next));
app.get('/sw.js', serveServiceWorkerFallback);

// CORS
app.use(cors(async (req, next) => {
  if (!req.path.startsWith('/api/auth/oidc/')) return next(null, {});
  try {
    const { oidc } = await getAuthConfiguration();
    const origin = oidc ? new URL(oidc.frontendUrl).origin : null;
    return next(null, { origin: origin && req.get('origin') === origin ? origin : false, credentials: true });
  } catch (error) {
    return next(error);
  }
}));

// Rate limiting
app.use(['/api', '/mcp', '/rss'], apiRateLimiter);
app.use('/mcp', mcpRateLimiter);

// Body parsing
app.use(express.urlencoded({ extended: true }));
app.use('/api/opml/import', express.json({ limit: OPML_PREVIEW_JSON_MAX_BYTES }));
app.use(express.json());

// Explicit CORS headers
app.use((req, res, next) => {
  if (!req.path.startsWith('/api/auth/oidc/')) res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader(
    "Access-Control-Allow-Methods",
    "OPTIONS, GET, POST, PUT, PATCH, DELETE"
  );
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization");
  next();
});

// --------------------
// Routes
// --------------------
app.use(['/api/articles', '/api/manager', '/api/smartfolders/counts', '/api/tags'], compressReadingJson);
app.use("/api/categories", categoryRoutes);
app.use("/api/feeds", feedRoutes);
app.use("/api/articles", articleRoutes);
app.use("/api/crawl", crawlRoutes);
app.use("/api/manager", managerRoutes);
app.use("/api/setting", settingRoutes);
app.use("/api/fever", feverRoutes);
app.use("/api/health", healthRoutes);
app.use("/api/cleanup", cleanupRoutes);
app.use("/api/auth", authRoutes);
app.use("/api/users", userRoutes);
app.use("/api/push", pushRoutes);
app.use("/mcp", mcpRoutes);
app.use("/api/agent", agentRoutes);
app.use("/api/opml", opmlRoutes);
app.use("/api/actions", actionRoutes);
app.use("/api/tags", tagRoutes);
app.use("/api/smartfolders", smartFolderRoutes);
app.use('/api/generated-feeds', generatedFeedRoutes);
app.use('/api/webhooks', webhookRoutes);
app.use("/api/events", eventRoutes);
app.use("/api/interests", interestRoutes);
app.use("/api/briefing", briefingRoutes);
app.use("/api/sidebar", sidebarRoutes);
app.use("/api/greader", greaderRoutes);
app.use("/rss", rssRoutes);

// Expected inference-disable failures are capability responses, not server errors.
app.use(handleInferenceDisabledError);

// 404 handler
app.use(errorController.get404);

// --------------------
// Server startup
// --------------------
export const startServer = async ({
  port = process.env.PORT || 3000,
  host,
  staticDirectory
} = {}) => {
  // DB
  await sequelize.authenticate();
  await getAuthConfiguration();
  console.log('Database connection established');

  if (process.env.DISABLE_LISTENER === 'true') {
    console.log('Server listener disabled by DISABLE_LISTENER env.');
    return;
  }

  if (staticDirectory) {
    serveStatic = createStaticMiddleware(staticDirectory);
  }

  const secure = process.env.ENABLE_HTTPS === 'true';
  const server = secure
    ? https.createServer({
      cert: fs.readFileSync('cert/fullchain.pem'),
      key: fs.readFileSync('cert/privkey.pem')
    }, app)
    : http.createServer(app);

  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, () => {
      server.removeListener('error', reject);
      console.log(`${secure ? 'HTTPS' : 'HTTP'} server running on port ${server.address().port}`);
      resolve();
    });
  });
  return server;
};

export const stopServer = server => new Promise((resolve, reject) => {
  if (!server?.listening) return resolve();
  closeOverviewStreams(server);
  server.close(error => error ? reject(error) : resolve());
});

// --------------------
// Clear cache refresh
// --------------------
const CACHE_REFRESH_INTERVAL = 5 * 60 * 1000;

let cacheRefreshInterval;

export const startCacheRefresh = () => {
  if (cacheRefreshInterval) {
    return cacheRefreshInterval;
  }

  cacheRefreshInterval = setInterval(() => {
    app.locals.evidenceVectors.clear();
    app.locals.rankedArticles.clear();
    app.locals.overviewCounts.clear();
    hotlink.clearCache().catch(err => {
      console.error('Error clearing hotlink cache:', err);
    });
  }, CACHE_REFRESH_INTERVAL);

  return cacheRefreshInterval;
};

export default app;
