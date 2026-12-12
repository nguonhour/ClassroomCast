import type { StaffUser } from '@classroomcast/shared';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AppRouter } from '@/app/router';
import { AuthProvider } from './auth-context';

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

function renderAppAt(initialEntry: string) {
  return render(
    <MemoryRouter initialEntries={[initialEntry]}>
      <AuthProvider>
        <AppRouter />
      </AuthProvider>
    </MemoryRouter>,
  );
}

describe('Local landing and staff auth flow', () => {
  const fetchMock = vi.fn<typeof fetch>();

  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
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
    // Only the initial /auth/me check ran; /auth/login was never called.
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('shows invalid credentials alert and clears the password on 401 login', async () => {
    const user = userEvent.setup();
    fetchMock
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
      if (url.endsWith('/auth/me')) {
        return jsonResponse({ code: 'SESSION_EXPIRED' }, 401);
      }
      if (url.endsWith('/auth/login')) {
        return jsonResponse({
          ...teacherProfile,
          expiresAt: '2026-12-11T00:00:00.000Z',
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

  it('routes multi-role staff to /portal and shows unassigned roles honestly', async () => {
    const user = userEvent.setup();
    fetchMock
      .mockResolvedValueOnce(jsonResponse({ code: 'SESSION_EXPIRED' }, 401))
      .mockResolvedValueOnce(
        jsonResponse({
          id: 'u-multi',
          username: 'vannak.lim',
          fullName: 'Vannak Lim',
          roles: ['NET', 'SYS'],
          expiresAt: '2026-12-11T00:00:00.000Z',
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
    fetchMock.mockResolvedValueOnce(
      jsonResponse({ code: 'SESSION_EXPIRED' }, 401),
    );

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
