import { createPinia, setActivePinia } from 'pinia';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useAuthStore } from '../src/store/auth.js';

beforeEach(() => {
  setActivePinia(createPinia());
});

describe('authentication store state', () => {
  it('clears the device badge on sign-out even without a loaded overview', () => {
    const clearAppBadge = vi.fn();
    vi.stubGlobal('navigator', { setAppBadge: vi.fn(), clearAppBadge });
    try {
      const store = useAuthStore();
      store.setSession({ token: 'session-token', role: 'user', userId: 7 });
      store.clearSession();
      expect(clearAppBadge).toHaveBeenCalledOnce();
    } finally { vi.unstubAllGlobals(); }
  });

  it('starts logged out', () => {
    const store = useAuthStore();

    expect(store.token).toBeNull();
    expect(store.role).toBeNull();
    expect(store.userId).toBeNull();
  });

  it('transitions authentication state and resets it safely', () => {
    const store = useAuthStore();

    store.setSession({
      token: 'session-token',
      role: 'admin',
      userId: 7
    });

    expect(store.token).toBe('session-token');
    expect(store.role).toBe('admin');
    expect(store.userId).toBe(7);

    store.clearSession();

    expect(store.token).toBeNull();
    expect(store.role).toBeNull();
    expect(store.userId).toBeNull();
  });
});
