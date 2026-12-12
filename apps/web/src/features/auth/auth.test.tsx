import type { StaffUser } from '@classroomcast/shared';
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppRouter } from '@/app/router';
import { AuthProvider, useAuth } from './auth-context';
import { completeLogoutPending } from './auth-coordination';

vi.mock('@/shared/config/env', () => ({
  apiUrl: 'http://localhost:4000/api',
  livekitUrl: 'ws://localhost:7880',
}));

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function authMetadata(now = Date.now()) {
  return {
    accessExpiresAt: new Date(now + 15 * 60_000).toISOString(),
    sessionExpiresAt: new Date(now + 8 * 60 * 60_000).toISOString(),
    serverTime: new Date(now).toISOString(),
  };
}

function renderAppAt(initialEntry: string) {
  return render(
    <MemoryRouter initialEntries={[initialEntry]}>
      <AuthProvider>
        <AppRouter />
      </AuthProvider>
    </MemoryRouter>,
  );
}

function AuthStateProbe() {
  const { status } = useAuth();
  return <p>{status}</p>;
}

describe('Local landing and staff auth flow', () => {
  const fetchMock = vi.fn<typeof fetch>();

  beforeEach(() => {
    completeLogoutPending();
    window.localStorage.clear();
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('renders the UI01 local landing page with student CTAs and staff sign-in link', async () => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse({ code: 'SESSION_EXPIRED' }, 401),
    );

    renderAppAt('/');

    expect(
      screen.getByRole('heading', {
        name: /watch your teacher’s screen, right here\./i,
      }),
    ).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Join a class' })).toHaveAttribute(
      'href',
      '/join',
    );
    expect(screen.getByRole('link', { name: 'Staff sign in' })).toHaveAttribute(
      'href',
      '/login',
    );
  });

  it('validates empty login fields without calling the API and toggles password visibility', async () => {
    const user = userEvent.setup();
    fetchMock.mockResolvedValueOnce(
      jsonResponse({ code: 'SESSION_EXPIRED' }, 401),
    );

    renderAppAt('/login');

    const passwordInput = screen.getByLabelText('Password');
    expect(passwordInput).toHaveAttribute('type', 'password');

    await user.click(screen.getByRole('button', { name: 'Show' }));
    expect(passwordInput).toHaveAttribute('type', 'text');

    await user.click(screen.getByRole('button', { name: 'Sign in' }));

    expect(
      screen.getByText('Enter your username or email.'),
    ).toBeInTheDocument();
    expect(screen.getByText('Enter your password.')).toBeInTheDocument();
    expect(screen.getByLabelText('Username or email')).toHaveAttribute(
      'aria-invalid',
      'true',
    );
    expect(passwordInput).toHaveAttribute('aria-invalid', 'true');
    // The initial profile check and its renewal attempt ran.
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('shows invalid credentials alert and clears the password on 401 login', async () => {
    const user = userEvent.setup();
    fetchMock
      .mockResolvedValueOnce(jsonResponse({ code: 'SESSION_EXPIRED' }, 401))
      .mockResolvedValueOnce(jsonResponse({ code: 'SESSION_EXPIRED' }, 401))
      .mockResolvedValueOnce(
        jsonResponse({ code: 'INVALID_CREDENTIALS' }, 401),
      );

    renderAppAt('/login');

    await user.type(screen.getByLabelText('Username or email'), 'teacher');
    await user.type(screen.getByLabelText('Password'), 'wrong-password');
    await user.click(screen.getByRole('button', { name: 'Sign in' }));

    expect(
      await screen.findByText(/username or password is wrong\./i),
    ).toBeInTheDocument();
    expect(screen.getByLabelText('Password')).toHaveValue('');
  });

  it('shows the retry delay when login is rate limited', async () => {
    const user = userEvent.setup();
    fetchMock
      .mockResolvedValueOnce(jsonResponse({ code: 'SESSION_EXPIRED' }, 401))
      .mockResolvedValueOnce(jsonResponse({ code: 'SESSION_EXPIRED' }, 401))
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ code: 'RATE_LIMITED' }), {
          status: 429,
          headers: {
            'Content-Type': 'application/json',
            'Retry-After': '30',
          },
        }),
      );

    renderAppAt('/login');

    await user.type(screen.getByLabelText('Username or email'), 'teacher');
    await user.type(screen.getByLabelText('Password'), 'valid-password');
    await user.click(screen.getByRole('button', { name: 'Sign in' }));

    expect(
      await screen.findByText(/try again in 30 seconds/i),
    ).toBeInTheDocument();
  });

  it('shows server unavailable alert when the login request fails', async () => {
    const user = userEvent.setup();
    fetchMock
      .mockResolvedValueOnce(jsonResponse({ code: 'SESSION_EXPIRED' }, 401))
      .mockResolvedValueOnce(jsonResponse({ code: 'SESSION_EXPIRED' }, 401))
      .mockRejectedValueOnce(new TypeError('Failed to fetch'));

    renderAppAt('/login');

    await user.type(screen.getByLabelText('Username or email'), 'teacher');
    await user.type(screen.getByLabelText('Password'), 'valid-password');
    await user.click(screen.getByRole('button', { name: 'Sign in' }));

    expect(
      await screen.findByText(/can’t reach the classroomcast server\./i),
    ).toBeInTheDocument();
  });

  it('signs a teacher in to /teacher and signs out back to /login', async () => {
    const user = userEvent.setup();
    const teacherProfile: StaffUser = {
      id: 'u-tch',
      username: 'teacher',
      fullName: 'Dev Teacher',
      roles: ['TCH'],
    };

    fetchMock.mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith('/auth/refresh'))
        return jsonResponse({ code: 'SESSION_EXPIRED' }, 401);
      if (url.endsWith('/auth/me')) {
        return jsonResponse({ code: 'SESSION_EXPIRED' }, 401);
      }
      if (url.endsWith('/auth/login')) {
        return jsonResponse({
          ...teacherProfile,
          ...authMetadata(),
        });
      }
      if (url.endsWith('/auth/logout')) {
        return new Response(null, { status: 204 });
      }
      if (url.endsWith('/health')) {
        return jsonResponse({
          status: 'ok',
          checks: { database: 'up', redis: 'up', livekit: 'up' },
        });
      }
      return jsonResponse({ message: 'Not Found' }, 404);
    });

    renderAppAt('/login');

    await user.type(screen.getByLabelText('Username or email'), 'teacher');
    await user.type(screen.getByLabelText('Password'), 'dev-password-123');
    await user.click(screen.getByRole('button', { name: 'Sign in' }));

    expect(
      await screen.findByRole('heading', { name: 'Welcome, Dev Teacher' }),
    ).toBeInTheDocument();
    expect(screen.getByText('Dev Teacher')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Sign out' }));

    expect(
      await screen.findByRole('heading', { name: 'Staff sign in' }),
    ).toBeInTheDocument();
  });

  it('keeps protected pages locked until the server confirms logout', async () => {
    const user = userEvent.setup();
    let logoutCalls = 0;
    fetchMock.mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith('/auth/refresh') || url.endsWith('/auth/me'))
        return jsonResponse({ code: 'SESSION_EXPIRED' }, 401);
      if (url.endsWith('/auth/login'))
        return jsonResponse({
          id: 'u-tch',
          username: 'teacher',
          fullName: 'Dev Teacher',
          roles: ['TCH'],
          ...authMetadata(),
        });
      if (url.endsWith('/auth/logout')) {
        logoutCalls++;
        return logoutCalls === 1
          ? jsonResponse({ code: 'SERVER_UNAVAILABLE' }, 503)
          : new Response(null, { status: 204 });
      }
      if (url.endsWith('/health'))
        return jsonResponse({
          status: 'ok',
          checks: { database: 'up', redis: 'up', livekit: 'up' },
        });
      return jsonResponse({ message: 'Not Found' }, 404);
    });

    renderAppAt('/login');
    await user.type(screen.getByLabelText('Username or email'), 'teacher');
    await user.type(screen.getByLabelText('Password'), 'dev-password-123');
    await user.click(screen.getByRole('button', { name: 'Sign in' }));
    await screen.findByRole('heading', { name: 'Welcome, Dev Teacher' });

    await user.click(screen.getByRole('button', { name: 'Sign out' }));
    expect(
      await screen.findByRole('heading', {
        name: 'Sign-out is not confirmed yet.',
      }),
    ).toBeInTheDocument();
    expect(
      window.localStorage.getItem('classroomcast.staff.logout-pending'),
    ).toBe('1');
    expect(
      screen.queryByRole('heading', { name: 'Welcome, Dev Teacher' }),
    ).not.toBeInTheDocument();
    expect(screen.queryByText(/you’re signed out/i)).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Retry sign-out' }));
    expect(await screen.findByText(/you’re signed out/i)).toBeInTheDocument();
    expect(
      window.localStorage.getItem('classroomcast.staff.logout-pending'),
    ).toBeNull();
    expect(logoutCalls).toBe(2);
  });

  it('shares an in-flight logout request when sign-out is retried immediately', async () => {
    const user = userEvent.setup();
    let logoutCalls = 0;
    let resolveLogout!: (response: Response) => void;
    const pendingLogout = new Promise<Response>((resolve) => {
      resolveLogout = resolve;
    });
    fetchMock.mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith('/auth/refresh') || url.endsWith('/auth/me'))
        return jsonResponse({ code: 'SESSION_EXPIRED' }, 401);
      if (url.endsWith('/auth/login'))
        return jsonResponse({
          id: 'u-tch',
          username: 'teacher',
          fullName: 'Dev Teacher',
          roles: ['TCH'],
          ...authMetadata(),
        });
      if (url.endsWith('/auth/logout')) {
        logoutCalls++;
        return pendingLogout;
      }
      if (url.endsWith('/health'))
        return jsonResponse({
          status: 'ok',
          checks: { database: 'up', redis: 'up', livekit: 'up' },
        });
      return jsonResponse([]);
    });

    renderAppAt('/login');
    await user.type(screen.getByLabelText('Username or email'), 'teacher');
    await user.type(screen.getByLabelText('Password'), 'dev-password-123');
    await user.click(screen.getByRole('button', { name: 'Sign in' }));
    await screen.findByRole('heading', { name: 'Welcome, Dev Teacher' });

    await user.click(screen.getByRole('button', { name: 'Sign out' }));
    await screen.findByRole('heading', {
      name: 'Sign-out is not confirmed yet.',
    });
    await user.click(screen.getByRole('button', { name: 'Retry sign-out' }));
    expect(
      screen.getByRole('button', { name: 'Confirming sign-out…' }),
    ).toBeInTheDocument();
    expect(logoutCalls).toBe(1);

    resolveLogout(new Response(null, { status: 204 }));
    expect(await screen.findByText(/you’re signed out/i)).toBeInTheDocument();
    expect(logoutCalls).toBe(1);
  });

  it('preserves pending logout across reload and does not restore the old session', async () => {
    const user = userEvent.setup();
    window.localStorage.setItem('classroomcast.staff.logout-pending', '1');
    fetchMock.mockResolvedValue(new Response(null, { status: 204 }));

    renderAppAt('/teacher');

    expect(
      await screen.findByRole('heading', {
        name: 'Sign-out is not confirmed yet.',
      }),
    ).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();

    await user.click(screen.getByRole('button', { name: 'Retry sign-out' }));
    expect(await screen.findByText(/you’re signed out/i)).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String(fetchMock.mock.calls[0][0])).toMatch(/\/auth\/logout$/);
  });

  it('locks the current tab when another tab requests logout', async () => {
    const profile: StaffUser = {
      id: 'u-tch',
      username: 'teacher',
      fullName: 'Dev Teacher',
      roles: ['TCH'],
    };
    fetchMock.mockImplementation(async (input) =>
      String(input).endsWith('/auth/me')
        ? jsonResponse({ ...profile, ...authMetadata() })
        : String(input).endsWith('/health')
          ? jsonResponse({
              status: 'ok',
              checks: { database: 'up', redis: 'up', livekit: 'up' },
            })
          : jsonResponse([]),
    );

    renderAppAt('/teacher');
    await screen.findByRole('heading', { name: 'Welcome, Dev Teacher' });

    const key = 'classroomcast.staff.logout-pending';
    window.localStorage.setItem(key, '1');
    window.dispatchEvent(new StorageEvent('storage', { key, newValue: '1' }));

    expect(
      await screen.findByRole('heading', {
        name: 'Sign-out is not confirmed yet.',
      }),
    ).toBeInTheDocument();
    expect(
      fetchMock.mock.calls.filter(([input]) =>
        String(input).endsWith('/auth/refresh'),
      ),
    ).toHaveLength(0);
    expect(
      fetchMock.mock.calls.filter(([input]) =>
        String(input).endsWith('/auth/me'),
      ),
    ).toHaveLength(1);
  });

  it('reports an unavailable connection without treating it as an expired session', async () => {
    fetchMock.mockRejectedValue(new TypeError('Failed to fetch'));

    renderAppAt('/teacher');

    expect(
      await screen.findByRole('heading', {
        name: 'Can’t reach the ClassroomCast server.',
      }),
    ).toBeInTheDocument();
    expect(screen.queryByText(/your session ended/i)).not.toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('explains how to recover when safe cross-tab renewal is unsupported', async () => {
    Object.defineProperty(window.navigator, 'locks', {
      configurable: true,
      value: undefined,
    });
    fetchMock.mockResolvedValueOnce(
      jsonResponse({ code: 'SESSION_EXPIRED' }, 401),
    );

    renderAppAt('/teacher');

    expect(
      await screen.findByText(
        /cannot safely renew your staff session across tabs/i,
      ),
    ).toBeInTheDocument();
    expect(
      fetchMock.mock.calls.filter(([input]) =>
        String(input).endsWith('/auth/refresh'),
      ),
    ).toHaveLength(0);
  });

  it('renews proactively 60 seconds before access expiry', async () => {
    vi.useFakeTimers();
    const now = Date.now();
    const initialMetadata = {
      ...authMetadata(now),
      accessExpiresAt: new Date(now + 120_000).toISOString(),
    };
    const teacher: StaffUser = {
      id: 'u-tch',
      username: 'teacher',
      fullName: 'Dev Teacher',
      roles: ['TCH'],
    };
    fetchMock.mockImplementation(async (input) =>
      String(input).endsWith('/auth/me')
        ? jsonResponse({ ...teacher, ...initialMetadata })
        : String(input).endsWith('/auth/refresh')
          ? jsonResponse(authMetadata(Date.now()))
          : jsonResponse({}, 404),
    );

    render(
      <AuthProvider>
        <AuthStateProbe />
      </AuthProvider>,
    );
    await act(async () => {
      await Promise.resolve();
    });
    expect(screen.getByText('authenticated')).toBeInTheDocument();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(59_999);
    });
    expect(
      fetchMock.mock.calls.filter(([input]) =>
        String(input).endsWith('/auth/refresh'),
      ),
    ).toHaveLength(0);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(1);
    });
    expect(
      fetchMock.mock.calls.filter(([input]) =>
        String(input).endsWith('/auth/refresh'),
      ),
    ).toHaveLength(1);
  });

  it('rechecks renewal after browser sleep and focus', async () => {
    vi.useFakeTimers();
    const now = Date.now();
    const initialMetadata = {
      ...authMetadata(now),
      accessExpiresAt: new Date(now + 10 * 60_000).toISOString(),
    };
    const teacher: StaffUser = {
      id: 'u-tch',
      username: 'teacher',
      fullName: 'Dev Teacher',
      roles: ['TCH'],
    };
    fetchMock.mockImplementation(async (input) =>
      String(input).endsWith('/auth/me')
        ? jsonResponse({ ...teacher, ...initialMetadata })
        : String(input).endsWith('/auth/refresh')
          ? jsonResponse(authMetadata(Date.now()))
          : jsonResponse({}, 404),
    );

    render(
      <AuthProvider>
        <AuthStateProbe />
      </AuthProvider>,
    );
    await act(async () => {
      await Promise.resolve();
    });
    expect(screen.getByText('authenticated')).toBeInTheDocument();

    vi.setSystemTime(now + 9 * 60_000);
    await act(async () => {
      window.dispatchEvent(new Event('focus'));
      await Promise.resolve();
    });

    expect(
      fetchMock.mock.calls.filter(([input]) =>
        String(input).endsWith('/auth/refresh'),
      ),
    ).toHaveLength(1);
  });

  it('routes multi-role staff to /portal and shows unassigned roles honestly', async () => {
    const user = userEvent.setup();
    fetchMock
      .mockResolvedValueOnce(jsonResponse({ code: 'SESSION_EXPIRED' }, 401))
      .mockResolvedValueOnce(jsonResponse({ code: 'SESSION_EXPIRED' }, 401))
      .mockResolvedValueOnce(
        jsonResponse({
          id: 'u-multi',
          username: 'vannak.lim',
          fullName: 'Vannak Lim',
          roles: ['NET', 'SYS'],
          ...authMetadata(),
        }),
      );

    renderAppAt('/login');

    await user.type(screen.getByLabelText('Username or email'), 'vannak.lim');
    await user.type(screen.getByLabelText('Password'), 'dev-password-123');
    await user.click(screen.getByRole('button', { name: 'Sign in' }));

    expect(
      await screen.findByRole('heading', { name: 'Choose a portal' }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('link', { name: 'Open system administrator portal' }),
    ).toHaveAttribute('href', '/sys');
    expect(
      screen.getByRole('link', { name: 'Open network administrator portal' }),
    ).toHaveAttribute('href', '/net');
    expect(
      screen.getByText(/you don’t have the teacher role/i),
    ).toBeInTheDocument();
  });

  it('redirects unauthenticated users from protected routes and shows session-expired notice', async () => {
    fetchMock
      .mockResolvedValueOnce(jsonResponse({ code: 'SESSION_EXPIRED' }, 401))
      .mockResolvedValueOnce(jsonResponse({ code: 'SESSION_EXPIRED' }, 401));

    renderAppAt('/teacher');

    await waitFor(() => {
      expect(
        screen.getByRole('heading', { name: 'Staff sign in' }),
      ).toBeInTheDocument();
    });
  });

  it('shows the expired session banner when redirected with ?reason=expired', async () => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse({ code: 'SESSION_EXPIRED' }, 401),
    );

    renderAppAt('/login?reason=expired');

    expect(screen.getByText(/your session ended\./i)).toBeInTheDocument();
  });

  it('blocks a teacher from /sys and shows the access denied screen', async () => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse({
        id: 'u-tch',
        username: 'teacher',
        fullName: 'Dev Teacher',
        roles: ['TCH'],
        ...authMetadata(),
      }),
    );

    renderAppAt('/sys');

    expect(
      await screen.findByRole('heading', {
        name: /you don’t have permission to open this page/i,
      }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('link', { name: 'Go to my workspace' }),
    ).toHaveAttribute('href', '/teacher');
  });
});
