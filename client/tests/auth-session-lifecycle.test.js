import axios from 'axios';
import Cookies from 'js-cookie';
import { flushPromises, mount } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { deferred } from './helpers/deferred.js';
import App from '../src/App.vue';
import api, { setAuthToken } from '../src/api/client.js';
import { preloadSettings } from '../src/api/settings.js';
import * as authApi from '../src/api/auth';
import { loadAppShell } from '../src/services/appShellLoader.js';
import { useAuthStore } from '../src/store/auth.js';

vi.mock('../src/api/settings.js', () => ({ preloadSettings: vi.fn().mockResolvedValue(null) }));

vi.mock('../src/api/auth', () => ({
  getAuthConfiguration: vi.fn().mockResolvedValue({}),
  developmentLogin: vi.fn(),
  login: vi.fn(),
  register: vi.fn(),
  validateSession: vi.fn()
}));

vi.mock('../src/services/appShellLoader.js', () => ({
  loadAppShell: vi.fn().mockResolvedValue({
    name: 'AppShellTestStub',
    template: '<div data-test="app-shell"></div>'
  })
}));

// This function creates the component state needed by authentication methods.
const createAuthContext = () => {
  const context = {
    authStore: useAuthStore(),
    isAuthenticated: false,
    message: 'old message',
    password: 'secret',
    password_repeat: 'secret',
    showSignup: true,
    username: 'reader'
  };
  // This function supplies the Vue method binding used by direct method tests.
  context.establishSession = response =>
    App.methods.establishSession.call(context, response);
  return context;
};

beforeEach(() => {
  setActivePinia(createPinia());
  vi.clearAllMocks();
  loadAppShell.mockResolvedValue({
    name: 'AppShellTestStub',
    template: '<div data-test="app-shell"></div>'
  });
  authApi.developmentLogin.mockRejectedValue({
    response: { status: 404 }
  });
  setAuthToken(null);
});

describe('authentication lifecycle', () => {
  it('owns one session-expiry listener and removes it on unmount', async () => {
    const context = {
      checkSession: vi.fn().mockResolvedValue(),
      handleAuthExpired: vi.fn(),
      isLoading: true
    };

    await App.created.call(context);
    await App.created.call(context);
    window.dispatchEvent(new Event('auth:expired'));

    expect(context.handleAuthExpired).toHaveBeenCalledOnce();
    expect(context.isLoading).toBe(false);

    App.beforeUnmount.call(context);
    window.dispatchEvent(new Event('auth:expired'));
    expect(context.handleAuthExpired).toHaveBeenCalledOnce();
  });

  it('validates a saved session and applies its role and token', async () => {
    vi.spyOn(Cookies, 'get').mockReturnValue('saved-token');
    authApi.validateSession.mockResolvedValue({
      user: { id: 7, role: 'admin' }
    });
    const context = createAuthContext();

    await App.methods.checkSession.call(context);

    expect(authApi.validateSession).toHaveBeenCalledWith('saved-token', { identityOnly: true });
    expect(context.authStore.token).toBe('saved-token');
    expect(context.authStore.role).toBe('admin');
    expect(context.authStore.userId).toBe(7);
    expect(api.defaults.headers.common.Authorization).toBe('Bearer saved-token');
    expect(context.isAuthenticated).toBe(true);
  });

  it('tries development login without loading the shell when no token is saved', async () => {
    vi.spyOn(Cookies, 'get').mockReturnValue(undefined);
    const tryDevelopmentLogin = vi.fn().mockResolvedValue();

    await App.methods.checkSession.call({
      ...createAuthContext(),
      tryDevelopmentLogin
    });

    expect(loadAppShell).not.toHaveBeenCalled();
    expect(tryDevelopmentLogin).toHaveBeenCalledOnce();
  });

  it('establishes the standard session when development login succeeds', async () => {
    vi.spyOn(Cookies, 'set').mockImplementation(() => {});
    authApi.developmentLogin.mockResolvedValueOnce({
      message: 'Connected!',
      token: 'development-token',
      expiresInSeconds: 86400,
      user: { id: 9, role: 'user' }
    });
    const context = createAuthContext();
    context.developmentLoginEnabled = true;

    await App.methods.tryDevelopmentLogin.call(context);

    expect(context.authStore.token).toBe('development-token');
    expect(context.authStore.userId).toBe(9);
    expect(context.isAuthenticated).toBe(true);
    expect(Cookies.set).toHaveBeenCalledWith(
      'rssmonster-v3-token',
      'development-token',
      {
        expires: 1,
        sameSite: 'strict',
        secure: false
      }
    );
  });

  it('starts shell preloading before saved-session validation resolves', async () => {
    const validation = deferred();
    vi.spyOn(Cookies, 'get').mockReturnValue('saved-token');
    authApi.validateSession.mockReturnValueOnce(validation.promise);
    const context = createAuthContext();

    const sessionCheck = App.methods.checkSession.call(context);

    expect(loadAppShell).toHaveBeenCalledOnce();
    expect(preloadSettings).toHaveBeenCalledExactlyOnceWith('saved-token');
    expect(authApi.validateSession).toHaveBeenCalledWith('saved-token', { identityOnly: true });
    expect(context.isAuthenticated).toBe(false);

    validation.resolve({ user: { role: 'user' } });
    await sessionCheck;

    expect(context.isAuthenticated).toBe(true);
  });

  it('mounts the shell after validation without waiting for login configuration', async () => {
    const configuration = deferred();
    authApi.getAuthConfiguration.mockReturnValueOnce(configuration.promise);
    const validation = deferred();
    const shell = deferred();
    vi.spyOn(Cookies, 'get').mockReturnValue('saved-token');
    authApi.validateSession.mockReturnValueOnce(validation.promise);
    loadAppShell.mockReturnValue(shell.promise);

    const wrapper = mount(App, {
      global: {
        plugins: [createPinia()]
      }
    });

    shell.resolve({
      name: 'AppShellTestStub',
      template: '<button data-test="app-shell" @click="$emit(\'logout\')">Reader</button>'
    });
    await flushPromises();
    expect(wrapper.find('[data-test="app-shell"]').exists()).toBe(false);

    validation.resolve({ user: { role: 'user' } });
    await flushPromises();

    expect(wrapper.get('[data-test="app-shell"]').text()).toBe('Reader');
    configuration.resolve({});
    await flushPromises();
    expect(loadAppShell.mock.results[0].value).toBe(shell.promise);
    expect(loadAppShell.mock.results.at(-1).value).toBe(shell.promise);

    await wrapper.get('[data-test="app-shell"]').trigger('click');
    expect(wrapper.find('[data-test="app-shell"]').exists()).toBe(false);
    expect(wrapper.find('.auth-form').exists()).toBe(true);
  });

  it('keeps login usable when saved-session validation fails', async () => {
    vi.spyOn(Cookies, 'get').mockReturnValue('expired-token');
    vi.spyOn(console, 'error').mockImplementation(() => {});
    authApi.validateSession.mockRejectedValueOnce(new Error('expired'));

    const wrapper = mount(App, {
      global: {
        plugins: [createPinia()]
      }
    });
    await flushPromises();

    expect(wrapper.find('[data-test="app-shell"]').exists()).toBe(false);
    expect(wrapper.get('.auth-form').exists()).toBe(true);
    expect(wrapper.get('#username').attributes('disabled')).toBeUndefined();
  });

  it('removes the authenticated shell when the session expires', async () => {
    vi.spyOn(Cookies, 'get').mockReturnValue('saved-token');
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    authApi.validateSession.mockResolvedValueOnce({ user: { role: 'user' } });

    const wrapper = mount(App, {
      global: {
        plugins: [createPinia()]
      }
    });
    await flushPromises();
    expect(wrapper.find('[data-test="app-shell"]').exists()).toBe(true);

    window.dispatchEvent(new Event('auth:expired'));
    await flushPromises();

    expect(wrapper.find('[data-test="app-shell"]').exists()).toBe(false);
    expect(wrapper.find('.auth-form').exists()).toBe(true);
  });

  it('populates the same auth feature state after login', async () => {
    vi.spyOn(Cookies, 'set').mockImplementation(() => {});
    authApi.login.mockResolvedValue({
      message: 'Connected!',
      token: 'login-token',
      expiresInSeconds: 86400,
      user: { id: 8, role: 'user' }
    });
    const context = createAuthContext();

    await App.methods.login.call(context);

    expect(context.authStore.token).toBe('login-token');
    expect(context.authStore.role).toBe('user');
    expect(context.authStore.userId).toBe(8);
    expect(context.isAuthenticated).toBe(true);
  });

  it('logs out when session validation fails or auth expiry is received', async () => {
    vi.spyOn(Cookies, 'get').mockReturnValue('expired-token');
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    authApi.validateSession.mockRejectedValue({ response: { status: 401 } });
    const logout = vi.fn();

    await App.methods.checkSession.call({ ...createAuthContext(), logout });
    App.methods.handleAuthExpired.call({ logout });

    expect(logout).toHaveBeenCalledTimes(2);
  });

  // This test verifies logout invalidates an outstanding session validation response.
  it('ignores session validation that resolves after logout', async () => {
    const oldValidation = deferred();
    vi.spyOn(Cookies, 'get').mockReturnValue('old-token');
    vi.spyOn(Cookies, 'remove').mockImplementation(() => {});
    authApi.validateSession.mockReturnValueOnce(oldValidation.promise);
    const context = createAuthContext();
    // This function exercises the same root cleanup used by production expiry and logout paths.
    context.logout = () => App.methods.logout.call(context);

    const validation = App.methods.checkSession.call(context);
    context.logout();
    oldValidation.resolve({ user: { role: 'admin' } });
    await validation;

    expect(context.authStore).toMatchObject({ token: null, role: null });
    expect(api.defaults.headers.common.Authorization).toBeUndefined();
    expect(context.isAuthenticated).toBe(false);
  });

  // This test verifies a newer login supersedes validation still running for the previous user.
  it('keeps the new login when the previous session validation resolves last', async () => {
    const oldValidation = deferred();
    vi.spyOn(Cookies, 'get').mockReturnValue('old-token');
    vi.spyOn(Cookies, 'set').mockImplementation(() => {});
    authApi.validateSession.mockReturnValueOnce(oldValidation.promise);
    authApi.login.mockResolvedValueOnce({
      message: 'Connected!',
      token: 'new-token',
      expiresInSeconds: 86400,
      user: { role: 'admin' }
    });
    const context = createAuthContext();
    context.authStore.setSession({ token: 'old-token', role: 'user' });

    const oldRequest = App.methods.checkSession.call(context);
    await App.methods.login.call(context);
    oldValidation.resolve({ user: { role: 'user' } });
    await oldRequest;

    expect(context.authStore).toMatchObject({ token: 'new-token', role: 'admin' });
    expect(context.isAuthenticated).toBe(true);
    expect(api.defaults.headers.common.Authorization).toBe('Bearer new-token');
  });

  it('clears store, cookie, and every Authorization default during logout', () => {
    const context = createAuthContext();
    vi.spyOn(Cookies, 'get').mockReturnValue('active-token');
    const removeCookie = vi.spyOn(Cookies, 'remove').mockImplementation(() => {});
    context.authStore.setSession({
      token: 'active-token',
      role: 'admin'
    });
    axios.defaults.headers.common.Authorization = 'Bearer stale-bootstrap-token';

    expect(api.defaults.headers.common.Authorization).toBe('Bearer active-token');
    expect(axios.defaults.headers.common.Authorization).toBe('Bearer stale-bootstrap-token');

    App.methods.logout.call(context);

    expect(api.defaults.headers.common.Authorization).toBeUndefined();
    expect(axios.defaults.headers.common.Authorization).toBeUndefined();
    expect(context.authStore.token).toBeNull();
    expect(context.authStore.role).toBeNull();
    expect(removeCookie).toHaveBeenCalledWith('rssmonster-v3-token');
    expect(context.isAuthenticated).toBe(false);
    expect(context.username).toBe('');
    expect(context.password).toBe('');
  });
});

it('leaves a replacement cookie intact when a stale tab expires', () => {
  const context = createAuthContext();
  context.authStore.setSession({ token: 'old', userId: 1 });
  vi.spyOn(Cookies, 'get').mockReturnValue('replacement');
  const remove = vi.spyOn(Cookies, 'remove');
  App.methods.logout.call(context, { expired: true });
  expect(remove).not.toHaveBeenCalled();
  expect(context.authStore.token).toBeNull();
});

it('ignores an earlier logout and does not echo a current peer logout', async () => {
  const { useOfflineReadingStore } = await import('../src/store/offlineReading.js');
  const offline = useOfflineReadingStore();
  const account = { userId: 3, apiOrigin: 'https://reader.example' };
  offline.$patch({ account, sessionEpoch: 5 });
  const listener = vi.fn();
  window.addEventListener('auth:expired', listener);
  try {
    for (const epoch of [4, 5]) offline.handleSessionChange({ detail: { account, remote: true, epoch } });
    expect(listener).not.toHaveBeenCalled();
    offline.handleSessionChange({ detail: { account, remote: true, epoch: 6 } });
    expect(listener).toHaveBeenCalledWith(expect.objectContaining({ detail: { remote: true } }));
  } finally {
    window.removeEventListener('auth:expired', listener);
  }
});
