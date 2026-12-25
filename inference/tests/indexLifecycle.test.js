import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  readiness: {
    announce: vi.fn(),
    transitionTo: vi.fn()
  },
  server: { close: vi.fn(), once: vi.fn() },
  app: { locals: { embeddingService: {}, readiness: null }, listen: vi.fn() },
  getConfig: vi.fn(() => ({ host: '127.0.0.1', port: 3030 })),
  initializeConfiguredModels: vi.fn()
}));

vi.mock('../src/app.js', () => ({ default: mocks.app }));
vi.mock('../src/config/config.js', () => ({ getConfig: mocks.getConfig }));
vi.mock('../src/configuredModelStartup.js', () => ({
  initializeConfiguredModels: mocks.initializeConfiguredModels
}));

describe('inference server lifecycle', () => {
  let signalSpy;
  let logSpy;
  let errorSpy;
  let handlers;

  beforeEach(() => {
    vi.resetModules();
    delete process.env.pm_id;
    process.exitCode = undefined;
    handlers = {};
    mocks.app.locals.readiness = mocks.readiness;
    mocks.readiness.announce.mockReset();
    mocks.readiness.transitionTo.mockReset();
    mocks.server.close.mockReset().mockImplementation(callback => callback?.());
    mocks.server.once.mockReset();
    mocks.app.listen.mockReset().mockImplementation((_port, _host, callback) => {
      callback();
      return mocks.server;
    });
    mocks.getConfig.mockClear();
    mocks.initializeConfiguredModels.mockReset().mockResolvedValue(undefined);
    signalSpy = vi.spyOn(process, 'on').mockImplementation((signal, handler) => {
      handlers[signal] = handler;
      return process;
    });
    logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
    errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  afterEach(() => {
    delete process.env.pm_id;
    process.exitCode = undefined;
    signalSpy.mockRestore();
    logSpy.mockRestore();
    errorSpy.mockRestore();
  });

  it('starts, logs, and performs shutdown only once', async () => {
    const { startServer } = await import('../src/index.js');

    await expect(startServer()).resolves.toBe(mocks.server);
    handlers.SIGTERM('SIGTERM');
    handlers.SIGINT('SIGINT');

    expect(mocks.initializeConfiguredModels).toHaveBeenCalledWith({
      embeddingService: mocks.app.locals.embeddingService
    });
    expect(mocks.app.listen).toHaveBeenCalledWith(3030, '127.0.0.1', expect.any(Function));
    expect(mocks.readiness.announce).toHaveBeenCalledOnce();
    expect(mocks.readiness.transitionTo).toHaveBeenNthCalledWith(1, 'ready');
    expect(mocks.readiness.transitionTo).toHaveBeenNthCalledWith(2, 'shutting_down');
    expect(mocks.server.close).toHaveBeenCalledOnce();
    expect(mocks.readiness.transitionTo.mock.invocationCallOrder[1])
      .toBeLessThan(mocks.server.close.mock.invocationCallOrder[0]);
    expect(process.exitCode).toBeUndefined();
  });

  it('retains both signal handlers until the model worker finishes draining', async () => {
    signalSpy.mockRestore();
    const { startServer } = await import('../src/index.js');
    const { modelExecutor } = await import('../src/modelExecutor.js');
    const drain = Promise.withResolvers();
    vi.spyOn(modelExecutor, 'close').mockReturnValue(drain.promise);
    const signals = ['SIGTERM', 'SIGINT'];
    const previous = new Set(signals.flatMap(signal => process.rawListeners(signal)));
    await startServer();
    const installed = signal => process.rawListeners(signal).filter(handler => !previous.has(handler));
    try {
      for (const signal of signals) installed(signal)[0](signal);
      const closing = mocks.server.once.mock.calls
        .filter(([event]) => event === 'close')
        .map(([, callback]) => callback());
      for (const signal of signals) expect(installed(signal)).toHaveLength(1);
      drain.resolve();
      await Promise.all(closing);
      for (const signal of signals) expect(installed(signal)).toHaveLength(0);
    } finally {
      drain.resolve();
      for (const signal of signals) {
        for (const handler of installed(signal)) process.off(signal, handler);
      }
    }
  });

  it('withdraws readiness and closes the listener after losing the model worker', async () => {
    const { modelExecutor } = await import('../src/modelExecutor.js');
    const onFailure = vi.spyOn(modelExecutor, 'onFailure');
    const { startServer } = await import('../src/index.js');
    await startServer();
    onFailure.mock.calls[0][0]();
    expect(mocks.readiness.transitionTo).toHaveBeenLastCalledWith('failed');
    expect(mocks.server.close).toHaveBeenCalledOnce();
    expect(process.exitCode).toBe(1);
  });

  it('sets a failing exit code when shutdown fails', async () => {
    const closeError = new Error('close failed');
    mocks.server.close.mockImplementation(callback => callback(closeError));
    const { startServer } = await import('../src/index.js');

    await startServer();
    handlers.SIGINT('SIGINT');

    expect(errorSpy).toHaveBeenCalledWith('[INFERENCE] Shutdown failed:', { name: 'Error' });
    expect(process.exitCode).toBe(1);
  });

  it('opens the listener before configured model initialization resolves', async () => {
    let resolveInitialization;
    mocks.initializeConfiguredModels.mockReturnValue(new Promise(resolve => {
      resolveInitialization = resolve;
    }));
    const { startServer } = await import('../src/index.js');

    const onListening = vi.fn();
    const startup = startServer({ host: '127.0.0.1', port: 0, onListening });
    await vi.waitFor(() => expect(mocks.initializeConfiguredModels).toHaveBeenCalledOnce());

    expect(mocks.app.listen).toHaveBeenCalledWith(0, '127.0.0.1', expect.any(Function));
    expect(onListening).toHaveBeenCalledWith(mocks.server);
    expect(mocks.readiness.transitionTo).not.toHaveBeenCalledWith('ready');

    resolveInitialization();
    await startup;
    expect(mocks.readiness.transitionTo).toHaveBeenCalledWith('ready');
  });

  it('marks initialization failure and closes the listener before rejecting', async () => {
    const startupError = new Error('load failed');
    mocks.initializeConfiguredModels.mockRejectedValue(startupError);
    const { startServer } = await import('../src/index.js');

    await expect(startServer()).rejects.toBe(startupError);

    expect(mocks.readiness.transitionTo).toHaveBeenCalledWith('failed');
    expect(mocks.server.close).toHaveBeenCalledOnce();
    expect(mocks.readiness.transitionTo.mock.invocationCallOrder[0])
      .toBeLessThan(mocks.server.close.mock.invocationCallOrder[0]);
    expect(errorSpy).toHaveBeenCalledWith(
      '[INFERENCE] Model initialization failed:',
      { name: 'Error', message: 'load failed' }
    );
  });

  it('handles startup failure when loaded as the process entry point', async () => {
    process.env.pm_id = '0';
    const startupError = new Error('startup failed');
    mocks.initializeConfiguredModels.mockRejectedValue(startupError);

    await import('../src/index.js');

    expect(mocks.readiness.transitionTo).toHaveBeenCalledWith('failed');
    expect(mocks.server.close).toHaveBeenCalledOnce();
    expect(errorSpy).toHaveBeenCalledWith(
      '[INFERENCE] Startup failed:',
      { name: 'Error', message: 'startup failed' }
    );
    expect(process.exitCode).toBe(1);
  });
});
