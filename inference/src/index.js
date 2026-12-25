import { modelExecutor } from './modelExecutor.js';
import { startResourceMonitor } from './resourceMonitor.js';
import dotenv from 'dotenv';
import { pathToFileURL } from 'node:url';
import { getConfig } from './config/config.js';
import { getSafeErrorDetails, getSafeStartupErrorDetails } from './debug.js';
import { checkAssistantHandshake, checkGenerationHandshake } from './providerHandshake.js';

const dotenvResult = dotenv.config({ quiet: true });

// A missing .env uses local models; explicit process settings still take precedence.
if (dotenvResult.error?.code === 'ENOENT') {
  process.env.EMBEDDING_PROVIDER ||= 'local';
  process.env.GENERATION_PROVIDER ||= 'local';
  process.env.CLASSIFICATION_PROVIDER ||= process.env.ARTICLE_SCORING_PROVIDER || 'local';
}

// Load the app and startup providers only after dotenv so their singletons see inference/.env.
const [
  { default: app },
  { initializeConfiguredModels }
] = await Promise.all([
  import('./app.js'),
  import('./configuredModelStartup.js')
]);

const closeServer = server => new Promise((resolve, reject) => {
  server.close(error => error ? reject(error) : resolve());
});

export const startServer = async (options = {}) => {
  const { host, port } = { ...getConfig(), ...options };
  let resolveListening;
  let rejectListening;
  const listening = new Promise((resolve, reject) => {
    resolveListening = resolve;
    rejectListening = reject;
  });
  const server = app.listen(port, host, () => {
    resolveListening();
  });
  server.once?.('error', rejectListening);

  let shuttingDown = false;
  const shutdown = signal => {
    if (shuttingDown) return;
    shuttingDown = true;
    app.locals.readiness.transitionTo('shutting_down');
    console.log(`[INFERENCE] ${signal} received, shutting down`);

    server.close(error => {
      if (error) {
        console.error('[INFERENCE] Shutdown failed:', getSafeErrorDetails(error));
        process.exitCode = 1;
      }
    });
  };

  // Keep the signal handlers installed until native work drains. Restoring
  // default signal handling mid-call can abort the process during shutdown.
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);

  await listening;
  console.log(`[INFERENCE] Listening on http://${host}:${server.address?.()?.port ?? port}`);
  options.onListening?.(server);
  server.removeListener?.('error', rejectListening);
  server.once('close', startResourceMonitor());
  server.once('close', async () => {
    await modelExecutor.close();
    process.off('SIGTERM', shutdown);
    process.off('SIGINT', shutdown);
  });
  app.locals.readiness.announce();
  void checkGenerationHandshake();
  void checkAssistantHandshake();

  try {
    await initializeConfiguredModels({ embeddingService: app.locals.embeddingService });
    modelExecutor.onFailure(() => {
      app.locals.readiness.transitionTo('failed');
      console.error('[INFERENCE] Local model worker stopped unexpectedly');
      process.exitCode = 1;
      server.close();
    });
    app.locals.readiness.transitionTo('ready');
  } catch (error) {
    app.locals.readiness.transitionTo('failed');
    console.error(
      '[INFERENCE] Model initialization failed:',
      getSafeStartupErrorDetails(error)
    );
    try {
      await closeServer(server);
    } catch (closeError) {
      console.error('[INFERENCE] Startup listener close failed:', getSafeErrorDetails(closeError));
    }
    throw error;
  }

  return server;
};

export const isInferenceEntryPoint = ({
  argv = process.argv,
  environment = process.env,
  moduleUrl = import.meta.url
} = {}) => Boolean(
  environment.pm_id !== undefined ||
  (argv[1] && moduleUrl === pathToFileURL(argv[1]).href)
);

if (isInferenceEntryPoint()) {
  try {
    await startServer();
  } catch (error) {
    console.error('[INFERENCE] Startup failed:', getSafeStartupErrorDetails(error));
    process.exitCode = 1;
  }
}
