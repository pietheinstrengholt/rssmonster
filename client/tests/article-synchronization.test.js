import { afterEach, describe, expect, it, vi } from 'vitest';
import { createArticleSynchronization } from '../src/services/articleSynchronization.js';
const account = { apiOrigin: 'https://reader.example', userId: 1, accountKey: 'first' };
const action = { actionId: 'stable', articleId: 42, kind: 'set-status', value: 'read', attempts: 1 };
const fixture = (options = {}) => {
  let actions = [action];
  const database = { getActions: vi.fn(async () => actions), getSyncState: vi.fn(async () => ({})),
    dispatchActions: vi.fn(async () => actions), retryActions: vi.fn(),
    acknowledgeActions: vi.fn(async () => { actions = []; return true; }), completeSynchronization: vi.fn(async () => true) };
  const send = vi.fn(async () => ({ data: { results: [{ actionId: action.actionId, outcome: 'duplicate' }], articles: [{ id: 42, status: 'read' }] } }));
  const reconcile = vi.fn();
  const onStatus = vi.fn();
  const service = createArticleSynchronization({ database, send, validate: vi.fn(async () => ({ user: { id: 1, accountKey: 'first' } })),
    coordinate: async (_account, work) => work({ owner: 'tab', epoch: 0 }), publish: vi.fn(), ...options });
  service.start({ account, token: 'captured-token', isCurrent: () => true, reconcile, onStatus });
  return { service, database, send, reconcile, onStatus };
};
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });
describe('article synchronization coordinator', () => {
  it.each([false, true])('groups reads arriving during acknowledgement with concurrent replay %s', async concurrent => {
    vi.useFakeTimers();
    const { service, database, send, reconcile } = fixture();
    const first = { ...action, automatic: true };
    const next = { ...first, actionId: 'next', articleId: 43 };
    let queue = [first];
    database.getActions.mockImplementation(async () => queue);
    database.dispatchActions.mockImplementation(async () => queue);
    database.acknowledgeActions.mockImplementation(async () => {
      queue = queue[0] === first ? [next] : [];
      return true;
    });
    send.mockImplementation(async actions => ({ data: { articles: [], results: actions.map(({ actionId }) => ({ actionId, outcome: 'applied' })) } }));
    const running = service.request();
    if (concurrent) expect(service.request()).toBe(running);
    await running;
    expect(send).toHaveBeenCalledOnce();
    expect(reconcile).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(600);
    expect(send).toHaveBeenCalledTimes(2);
    expect(reconcile).toHaveBeenCalledOnce();
    service.stop();
  });

  it.each([400, 900])('counts %i ms spent awaiting acknowledgement toward the next automatic batch', async latency => {
    vi.useFakeTimers();
    const { service, database, send, reconcile } = fixture();
    const first = { ...action, automatic: true };
    const next = { ...first, actionId: 'next', articleId: 43, createdAt: Date.now() };
    let queue = [first];
    database.getActions.mockImplementation(async () => queue);
    database.dispatchActions.mockImplementation(async () => queue);
    send.mockImplementation(async ([{ actionId }]) => {
      if (actionId === first.actionId) {
        queue = [next];
        service.schedule();
        await new Promise(resolve => setTimeout(resolve, latency));
      } else queue = [];
      return { data: { articles: [], results: [{ actionId, outcome: 'applied' }] } };
    });
    const running = service.request();
    await vi.advanceTimersByTimeAsync(Math.max(600, latency) - 1);
    expect(send).toHaveBeenCalledOnce();
    await vi.advanceTimersByTimeAsync(1);
    await running;
    expect(send).toHaveBeenCalledTimes(2);
    expect(reconcile).toHaveBeenCalledOnce();
    service.stop();
  });

  it('keeps the active scroll window when new automatic reads arrive during replay', async () => {
    vi.useFakeTimers();
    const { service, database, send, reconcile } = fixture();
    let queue = [{ ...action, automatic: true }];
    database.getActions.mockImplementation(async () => queue);
    database.dispatchActions.mockImplementation(async () => queue);
    send.mockImplementation(async actions => {
      queue = [];
      return { data: { articles: [], results: actions.map(({ actionId }) => ({ actionId, outcome: 'applied' })) } };
    });
    const read = id => {
      queue.push({ ...action, articleId: id, actionId: String(id), createdAt: Date.now(), automatic: true });
      service.schedule();
    };
    database.acknowledgeActions.mockImplementationOnce(async () => {
      read(43);
      return true;
    });

    await service.request();
    for (let id = 44; id <= 53; id++) {
      await vi.advanceTimersByTimeAsync(100);
      read(id);
    }
    expect(send).toHaveBeenCalledOnce();
    await vi.advanceTimersByTimeAsync(150);
    expect(send).toHaveBeenCalledTimes(2);
    expect(send.mock.calls[1][0]).toHaveLength(11);
    expect(reconcile).toHaveBeenCalledOnce();
    service.stop();
  });

  it('does not requeue acknowledged reads if inspecting the following batch fails', async () => {
    vi.useFakeTimers();
    const { service, database } = fixture();
    database.dispatchActions.mockResolvedValueOnce([{ ...action, automatic: true }]);
    database.getActions.mockResolvedValueOnce([action]).mockRejectedValueOnce(new Error('Storage unavailable'));
    expect(await service.request()).toBe(false);
    expect(database.acknowledgeActions).toHaveBeenCalledOnce();
    expect(database.retryActions).not.toHaveBeenCalled();
    service.stop();
  });

  it('sends a manual unread arriving during automatic replay without waiting for another window', async () => {
    vi.useFakeTimers();
    const { service, database, send, reconcile } = fixture();
    const manual = { ...action, actionId: 'manual', value: 'unread' };
    database.dispatchActions.mockResolvedValueOnce([{ ...action, automatic: true }]);
    database.acknowledgeActions.mockImplementationOnce(async () => {
      database.getActions.mockResolvedValueOnce([manual]);
      database.dispatchActions.mockResolvedValueOnce([manual]);
      void service.request();
      return true;
    });
    send.mockImplementation(async ([{ actionId }]) => ({ data: { articles: [], results: [{ actionId, outcome: 'applied' }] } }));
    expect(await service.request()).toBe(true);
    expect(send.mock.calls.map(([batch]) => batch[0].value)).toEqual(['read', 'unread']);
    expect(reconcile).toHaveBeenCalledOnce();
    service.stop();
  });

  it('batches automatic reads without starving continuous scrolling or replaying a stopped session', async () => {
    vi.useFakeTimers();
    const { service, database, send, reconcile } = fixture();
    const next = { ...action, actionId: 'second', articleId: 43 };
    database.dispatchActions.mockResolvedValueOnce([action, next]);
    send.mockResolvedValueOnce({ data: { results: [action, next].map(({ actionId }) => ({ actionId, outcome: 'applied' })), articles: [] } });
    service.schedule();
    await vi.advanceTimersByTimeAsync(400);
    service.schedule();
    expect(send).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(200);
    expect(send).toHaveBeenCalledOnce();
    expect(send.mock.calls[0][0]).toHaveLength(2);
    expect(reconcile).toHaveBeenCalledOnce();
    service.schedule();
    service.stop();
    await vi.runAllTimersAsync();
    expect(database.getActions).toHaveBeenCalledTimes(3);
  });

  it('reconciles once after a rapid scroll crosses the first batching window', async () => {
    vi.useFakeTimers();
    const { service, reconcile } = fixture();
    service.schedule();
    for (let i = 0; i < 10; i++) {
      await vi.advanceTimersByTimeAsync(100);
      service.schedule();
    }
    expect(reconcile).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(150);
    expect(reconcile).toHaveBeenCalledOnce();
    service.stop();
  });

  it('bounds replay latency even when scrolling never pauses', async () => {
    vi.useFakeTimers();
    const { service, send } = fixture();
    for (let i = 0; i < 15; i++) {
      expect(send).not.toHaveBeenCalled();
      service.schedule();
      await vi.advanceTimersByTimeAsync(100);
    }
    expect(send).toHaveBeenCalledOnce();
    service.stop();
  });

  it('replays a manual request immediately while an automatic batch is waiting', async () => {
    vi.useFakeTimers();
    const { service, send, reconcile } = fixture();
    service.schedule();
    await vi.advanceTimersByTimeAsync(550);
    service.schedule();
    await service.request();
    expect(send).toHaveBeenCalledOnce();
    await vi.runAllTimersAsync();
    expect(reconcile).toHaveBeenCalledOnce();
    service.stop();
  });

  it.each(['validate', 'send', 'reconcile'])('respects Retry-After from %s despite new reads and manual replay', async step => {
    vi.useFakeTimers();
    const validate = vi.fn(async () => ({ user: { id: 1, accountKey: 'first' } }));
    const { service, database, send, reconcile } = fixture({ validate });
    if (step === 'reconcile') database.getSyncState.mockResolvedValue({ needsReconciliation: true });
    const target = { validate, send, reconcile }[step];
    target.mockRejectedValueOnce({ response: { status: 429, headers: { 'retry-after': '30' } } });
    await service.request();
    service.schedule();
    await service.request(true);
    await vi.advanceTimersByTimeAsync(29999);
    expect(validate).toHaveBeenCalledOnce();
    await vi.advanceTimersByTimeAsync(1);
    expect(target).toHaveBeenCalledTimes(2);
    expect(send).toHaveBeenCalledTimes(step === 'send' ? 2 : 1);
    service.stop();
  });

  it('honors a throttled assignment from another tab before validating again', async () => {
    vi.useFakeTimers();
    const validate = vi.fn(async () => ({ user: { id: 1, accountKey: 'first' } }));
    const { service, database, send } = fixture({ validate });
    database.getActions.mockResolvedValueOnce([{ ...action, errorCode: 'SYNC_THROTTLED', nextAttemptAt: Date.now() + 30000 }]);
    await service.request(true);
    await vi.advanceTimersByTimeAsync(29999);
    expect(validate).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(send).toHaveBeenCalledOnce();
    service.stop();
  });

  it('skips duplicate count reads when another tab drained and reconciled the queue before the lease', async () => {
    const { service, database, reconcile } = fixture();
    database.dispatchActions.mockResolvedValue([]);
    database.getActions.mockResolvedValueOnce([action]).mockResolvedValue([]);
    await service.request();
    expect(reconcile).not.toHaveBeenCalled();
    expect(database.completeSynchronization).not.toHaveBeenCalled();
  });

  it('keeps peer replay on standby while the writer is scrolling, then recovers after silence', async () => {
    vi.useFakeTimers();
    const validate = vi.fn(async () => ({ user: { id: account.userId, accountKey: account.accountKey } }));
    const { service, send } = fixture({ validate });
    for (let i = 0; i < 5; i++) {
      service.schedule(true);
      await vi.advanceTimersByTimeAsync(500);
    }
    await vi.advanceTimersByTimeAsync(1499);
    expect(validate).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(send).toHaveBeenCalledOnce();
    service.stop();
  });

  it('lets a peer recover unsent work after the initiating tab closes', async () => {
    vi.useFakeTimers();
    const { service, send } = fixture();
    service.schedule(true);
    await vi.advanceTimersByTimeAsync(1999);
    expect(send).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(send).toHaveBeenCalledOnce();
    service.stop();
  });

  it('coalesces replay and marks success only after durable acknowledgement and counts', async () => {
    const { service, database, send, reconcile } = fixture();
    const first = service.request();
    expect(service.request()).toBe(first);
    expect(await first).toBe(true);
    expect(send).toHaveBeenCalledExactlyOnceWith([{ actionId: 'stable', articleId: 42, kind: 'set-status', value: 'read' }], 'captured-token', 'first');
    expect(database.acknowledgeActions.mock.invocationCallOrder[0]).toBeLessThan(reconcile.mock.invocationCallOrder[0]);
    expect(reconcile.mock.invocationCallOrder[0]).toBeLessThan(database.completeSynchronization.mock.invocationCallOrder[0]);
    service.stop();
  });
  it('reconciles once with retained failures and keeps their status visible', async () => {
    const publish = vi.fn();
    const { service, database, reconcile, onStatus } = fixture({ publish });
    const failed = { ...action, actionId: 'unavailable', state: 'failed' };
    database.getActions.mockResolvedValueOnce([failed, action]).mockResolvedValue([failed]);
    expect(await service.request()).toBe(true);
    expect(onStatus).toHaveBeenLastCalledWith('failed');
    expect(publish).toHaveBeenLastCalledWith(account, undefined, { synchronized: true });
    expect(await service.request()).toBe(false);
    expect(reconcile).toHaveBeenCalledOnce();
    service.stop();
  });
  it('waits for retryable reads before reconciling counts', async () => {
    vi.useFakeTimers();
    const publish = vi.fn();
    const { service, database, reconcile } = fixture({ publish });
    database.dispatchActions.mockResolvedValueOnce([]);

    expect(await service.request()).toBe(false);
    expect(reconcile).not.toHaveBeenCalled();
    expect(publish.mock.calls.some(([, , details]) => details?.synchronized)).toBe(false);
    expect(await service.request(true)).toBe(true);
    expect(reconcile).toHaveBeenCalledOnce();
    expect(publish).toHaveBeenLastCalledWith(account, undefined, { synchronized: true });
    service.stop();
  });

  it('retains an ambiguous action unchanged and retries the same UUID after restart', async () => {
    vi.useFakeTimers();
    const { service, database, send } = fixture();
    send.mockRejectedValueOnce({ code: 'ECONNABORTED', message: 'Timeout after commit' });
    expect(await service.request()).toBe(false);
    expect(database.retryActions.mock.calls[0][2][0]).toBe(action);
    expect(database.acknowledgeActions).not.toHaveBeenCalled();
    expect(await service.request(true)).toBe(true);
    expect(send.mock.calls[0][0]).toEqual(send.mock.calls[1][0]);
    service.stop();
  });
  it.each([undefined, 'replacement'])('pauses before dispatch for a reused ID with key %s', async accountKey => {
    const { service, database, send, onStatus } = fixture({ validate: async () => ({ user: { id: 1, accountKey } }) });
    await service.request();
    expect(database.dispatchActions).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
    expect(onStatus).toHaveBeenCalledWith('paused', expect.any(String));
    service.stop();
  });

  it('fences an old response after account switching', async () => {
    let resolve;
    const { service, database, send } = fixture();
    send.mockImplementation(() => new Promise(done => { resolve = done; }));
    const pending = service.request();
    await vi.waitFor(() => expect(send).toHaveBeenCalledOnce());
    service.stop();
    resolve({ data: { results: [], articles: [] } });
    expect(await pending).toBe(false);
    expect(database.acknowledgeActions).not.toHaveBeenCalled();
  });
  it('pauses on expired credentials and never acknowledges them', async () => {
    const expired = vi.fn(); window.addEventListener('auth:expired', expired);
    const { service, database, onStatus } = fixture({ validate: vi.fn().mockRejectedValue({ response: { status: 401 } }) });
    expect(await service.request()).toBe(false);
    expect(expired).toHaveBeenCalledOnce();
    expect(onStatus).toHaveBeenLastCalledWith('paused', 'Sign in to synchronize changes.');
    expect(database.dispatchActions).not.toHaveBeenCalled();
    service.stop(); window.removeEventListener('auth:expired', expired);
  });
  it('retries count reconciliation when a different tab owns the lease and only failures remain', async () => {
    vi.useFakeTimers();
    const coordinate = vi.fn(async (_account, work) => work({ owner: 'tab', epoch: 0 })).mockResolvedValueOnce(false);
    const { service, database, reconcile, send, onStatus } = fixture({ coordinate });
    database.getActions.mockResolvedValue([{ ...action, state: 'failed' }]);
    database.dispatchActions.mockResolvedValue([]);
    database.getSyncState.mockResolvedValue({ needsReconciliation: true });

    expect(await service.request()).toBe(false);
    expect(reconcile).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(2000);
    expect(reconcile).toHaveBeenCalledOnce();
    expect(send).not.toHaveBeenCalled();
    expect(onStatus).toHaveBeenLastCalledWith('failed');
    service.stop();
  });

  it('retries durable reconciliation after restart even with an empty queue', async () => {
    const { service, database, reconcile, send } = fixture();
    database.getActions.mockResolvedValue([]); database.dispatchActions.mockResolvedValue([]);
    database.getSyncState.mockResolvedValue({ needsReconciliation: true });
    expect(await service.request()).toBe(true);
    expect(send).not.toHaveBeenCalled(); expect(reconcile).toHaveBeenCalledOnce();
    service.stop();
  });
});
