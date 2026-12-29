import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AppRouter } from '@/app/router';
import { AuthProvider } from '@/features/auth/auth-context';
import { connectRealtime } from '@/shared/lib/realtime';
import { GuestPlayer } from './components/guest-player';
import { GuestWaitingPage } from './pages/guest-waiting-page';

vi.mock('@/shared/lib/realtime', () => ({ connectRealtime: vi.fn() }));

vi.mock('@/shared/config/env', () => ({
  apiUrl: 'http://localhost:4000/api',
  livekitUrl: 'ws://localhost:7880',
}));

const UUID_V4_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function getRequestUrl(input: RequestInfo | URL): string {
  if (typeof input === 'string') return input;
  if (input instanceof URL) return input.toString();
  return input.url;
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

describe('Guest admission UI flow (T13.54–T13.62, T13.66)', () => {
  const fetchMock = vi.fn<typeof fetch>();

  beforeEach(() => {
    window.localStorage.clear();
    window.sessionStorage.clear();
    vi.mocked(connectRealtime).mockReset();
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
  });

  it.each([401, 403])(
    'requests a fresh admission check on stream status %i without connecting',
    async (status) => {
      const verify = vi.fn();
      fetchMock.mockResolvedValue(jsonResponse({}, status));
      render(
        <MemoryRouter>
          <GuestPlayer classroomId="cls-1" verify={verify} />
        </MemoryRouter>,
      );
      await waitFor(() => expect(verify).toHaveBeenCalledTimes(1));
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(getRequestUrl(fetchMock.mock.calls[0][0])).toMatch(
        /\/stream\/status$/,
      );
    },
  );

  it('can retry an unavailable stream and wait for a paused lesson', async () => {
    const user = userEvent.setup();
    fetchMock
      .mockResolvedValueOnce(jsonResponse({}, 503))
      .mockResolvedValueOnce(
        jsonResponse({
          classroomState: 'OPEN',
          admissionState: 'ADMITTED',
          broadcast: { broadcastState: 'PAUSED' },
        }),
      );
    render(
      <MemoryRouter>
        <GuestPlayer classroomId="cls-1" verify={vi.fn()} />
      </MemoryRouter>,
    );
    await user.click(
      await screen.findByRole('button', { name: 'Retry video' }),
    );
    expect(await screen.findByText('Paused by your teacher')).toBeVisible();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('opens the QR tip from the guest landing page without requiring an account (T13.54)', async () => {
    const user = userEvent.setup();
    fetchMock.mockImplementation(async (input) => {
      if (getRequestUrl(input).endsWith('/auth/me')) {
        return jsonResponse({ code: 'SESSION_EXPIRED' }, 401);
      }
      return jsonResponse({ code: 'NOT_FOUND' }, 404);
    });

    renderAppAt('/');

    const qrLink = screen.getByRole('link', { name: 'I scanned a QR code' });
    expect(qrLink).toHaveAttribute('href', '/join?qr=1');

    await user.click(qrLink);

    expect(
      screen.getByRole('heading', { name: 'Join your class' }),
    ).toBeInTheDocument();
    expect(screen.getByText('Using a QR code?')).toBeInTheDocument();
  });

  it('prefills the join code from ?code= and validates code and display name locally (T13.55, T13.56)', async () => {
    const user = userEvent.setup();
    fetchMock.mockImplementation(async (input) => {
      if (getRequestUrl(input).endsWith('/auth/me')) {
        return jsonResponse({ code: 'SESSION_EXPIRED' }, 401);
      }
      return jsonResponse({ code: 'NOT_FOUND' }, 404);
    });

    renderAppAt('/join?code=k7q-42m');

    const codeInput = screen.getByLabelText('Class code');
    const nameInput = screen.getByLabelText('Your name');

    expect(codeInput).toHaveValue('K7Q-42M');
    expect(
      screen.getByText('Filled in from your QR link. Enter your name to join.'),
    ).toBeInTheDocument();

    // Name too short: blocked before hitting POST /api/sessions/join.
    await user.type(nameInput, 'A');
    await user.click(screen.getByRole('button', { name: 'Join class' }));

    expect(
      screen.getByText('Enter your name — at least 2 letters.'),
    ).toBeInTheDocument();
    expect(nameInput).toHaveAttribute('aria-invalid', 'true');

    // Short code also rejected locally.
    await user.clear(codeInput);
    await user.type(codeInput, 'AB12');
    await user.click(screen.getByRole('button', { name: 'Join class' }));

    expect(
      screen.getByText('Class codes have 6 letters and numbers, like K7Q-42M.'),
    ).toBeInTheDocument();
    expect(codeInput).toHaveAttribute('aria-invalid', 'true');

    const joinCalls = fetchMock.mock.calls.filter(([input]) =>
      getRequestUrl(input).endsWith('/sessions/join'),
    );
    expect(joinCalls).toHaveLength(0);
  });

  it('reuses the same requestKey UUID across network retries and rotates it after edits (T13.57)', async () => {
    const user = userEvent.setup();
    const joinBodies: Array<{
      code: string;
      displayName: string;
      requestKey?: string;
    }> = [];
    let attempt = 0;

    fetchMock.mockImplementation(async (input, init) => {
      const url = getRequestUrl(input);
      if (url.endsWith('/auth/me')) {
        return jsonResponse({ code: 'SESSION_EXPIRED' }, 401);
      }
      if (url.endsWith('/sessions/join')) {
        expect(init?.credentials).toBe('include');
        joinBodies.push(JSON.parse(String(init?.body)));
        attempt += 1;
        if (attempt <= 2) {
          throw new TypeError('Failed to fetch');
        }
        return jsonResponse({ code: 'CODE_NOT_FOUND' }, 404);
      }
      return jsonResponse({ code: 'NOT_FOUND' }, 404);
    });

    renderAppAt('/join');

    await user.type(screen.getByLabelText('Class code'), 'K7Q-42M');
    await user.type(screen.getByLabelText('Your name'), 'Dara Kim');

    // Attempt 1 fails with a network error.
    await user.click(screen.getByRole('button', { name: 'Join class' }));
    expect(
      await screen.findByText('Can’t reach the classroom server.'),
    ).toBeInTheDocument();

    // Attempt 2 retries unchanged input -> MUST send the exact same requestKey.
    await user.click(screen.getByRole('button', { name: 'Join class' }));
    await waitFor(() => expect(joinBodies).toHaveLength(2));
    expect(joinBodies[0].requestKey).toMatch(UUID_V4_PATTERN);
    expect(joinBodies[1].requestKey).toBe(joinBodies[0].requestKey);

    // Editing the name clears the retry key -> Attempt 3 generates a fresh UUID.
    await user.type(screen.getByLabelText('Your name'), ' Jr');
    await user.click(screen.getByRole('button', { name: 'Join class' }));
    await waitFor(() => expect(joinBodies).toHaveLength(3));
    expect(joinBodies[2].requestKey).toMatch(UUID_V4_PATTERN);
    expect(joinBodies[2].requestKey).not.toBe(joinBodies[0].requestKey);
  });

  it('transitions from pending waiting room (NOT_STARTED -> OPEN -> ADMITTED) into the student classroom (T13.57, T13.58)', async () => {
    const user = userEvent.setup();
    let admissionPollCount = 0;
    let exchangedSession = false;

    fetchMock.mockImplementation(async (input, init) => {
      const url = getRequestUrl(input);
      if (url.endsWith('/auth/me')) {
        return jsonResponse({ code: 'SESSION_EXPIRED' }, 401);
      }
      if (url.endsWith('/sessions/join') && init?.method === 'POST') {
        return jsonResponse({
          participantId: 'part-1',
          classroomSessionId: 'cls-101',
          admissionState: 'PENDING',
          classState: 'NOT_STARTED',
          requestedAt: '2026-12-14T08:09:14.000Z',
        });
      }
      if (url.endsWith('/sessions/cls-101/stream/status')) {
        return jsonResponse({
          classroomState: 'OPEN',
          admissionState: 'ADMITTED',
          broadcast: null,
        });
      }
      if (url.endsWith('/sessions/cls-101/admission')) {
        admissionPollCount += 1;
        if (admissionPollCount === 1) {
          return jsonResponse({
            participantId: 'part-1',
            admissionState: 'PENDING',
            classState: 'NOT_STARTED',
            requestedAt: '2026-12-14T08:09:14.000Z',
            admittedAt: null,
          });
        }
        if (admissionPollCount === 2) {
          return jsonResponse({
            participantId: 'part-1',
            admissionState: 'PENDING',
            classState: 'OPEN',
            requestedAt: '2026-12-14T08:09:14.000Z',
            admittedAt: null,
          });
        }
        return jsonResponse({
          participantId: 'part-1',
          admissionState: 'ADMITTED',
          classState: 'OPEN',
          requestedAt: '2026-12-14T08:09:14.000Z',
          admittedAt: '2026-12-14T08:11:00.000Z',
        });
      }
      if (
        url.endsWith('/sessions/cls-101/participant-session') &&
        init?.method === 'POST'
      ) {
        exchangedSession = true;
        return jsonResponse({
          participantId: 'part-1',
          classroomSessionId: 'cls-101',
          expiresAt: '2026-12-14T10:11:00.000Z',
        });
      }
      return jsonResponse({ code: 'NOT_FOUND' }, 404);
    });

    renderAppAt('/join?code=K7Q-42M');

    await user.type(screen.getByLabelText('Your name'), 'Dara Kim');
    await user.click(screen.getByRole('button', { name: 'Join class' }));

    // Pending while class is NOT_STARTED.
    expect(
      await screen.findByRole('heading', {
        name: 'Your teacher hasn’t started the class yet',
      }),
    ).toBeInTheDocument();
    expect(screen.getByText('Waiting')).toBeInTheDocument();
    expect(screen.getByText('Dara Kim')).toBeInTheDocument();

    // Teacher starts the class -> Check status shows OPEN waiting wording.
    await user.click(screen.getByRole('button', { name: 'Check status' }));
    expect(
      await screen.findByRole('heading', {
        name: 'Waiting for your teacher to let you in',
      }),
    ).toBeInTheDocument();

    // Teacher admits student -> auto-exchanges participant-session and offers Open the lesson.
    await user.click(screen.getByRole('button', { name: 'Check status' }));
    expect(
      await screen.findByRole('heading', { name: 'You’re in' }),
    ).toBeInTheDocument();
    expect(screen.getByText('In class')).toBeInTheDocument();
    await waitFor(() => expect(exchangedSession).toBe(true));

    await user.click(screen.getByRole('button', { name: 'Open the lesson' }));

    expect(
      await screen.findByText('Waiting for your teacher’s screen'),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('heading', { name: /you’re in class · dara kim/i }),
    ).toBeInTheDocument();
  });

  it.each([
    ['admission:approved', 'ADMITTED', 'You’re in'],
    ['admission:rejected', 'REJECTED', 'Your teacher didn’t let you in'],
  ] as const)(
    'refreshes on %s without polling and ignores a late pending response (T13.73)',
    async (event, admissionState, heading) => {
      const disconnect = vi.fn();
      vi.mocked(connectRealtime).mockReturnValue(disconnect);
      const notice = { classroomSessionId: 'cls-live', participantId: 'guest' };
      const status = {
        participantId: notice.participantId,
        classState: 'OPEN',
        requestedAt: '2026-12-14T08:15:00.000Z',
        admittedAt: null,
      };
      let resolveFirst!: (response: Response) => void;
      fetchMock
        .mockImplementationOnce(
          () =>
            new Promise<Response>((resolve) => {
              resolveFirst = resolve;
            }),
        )
        .mockResolvedValueOnce(jsonResponse({ ...status, admissionState }))
        .mockResolvedValueOnce(
          jsonResponse({ ...notice, expiresAt: '2026-12-14T08:30:00.000Z' }),
        );
      render(
        <MemoryRouter initialEntries={['/join/cls-live/waiting']}>
          <Routes>
            <Route
              element={<GuestWaitingPage pollIntervalMs={0} />}
              path="/join/:classroomId/waiting"
            />
          </Routes>
        </MemoryRouter>,
      );
      const [scope, handlers] = vi.mocked(connectRealtime).mock.calls[0];
      expect(scope).toEqual({ kind: 'pending', classroomId: 'cls-live' });
      act(() =>
        handlers?.[event]?.({ ...notice, classroomSessionId: 'another' }),
      );
      expect(fetchMock).toHaveBeenCalledTimes(1);
      act(() => handlers?.[event]?.(notice));
      expect(
        await screen.findByRole('heading', { name: heading }),
      ).toBeInTheDocument();
      await act(async () => {
        resolveFirst(jsonResponse({ ...status, admissionState: 'PENDING' }));
      });
      expect(
        screen.getByRole('heading', { name: heading }),
      ).toBeInTheDocument();
      expect(disconnect).toHaveBeenCalledTimes(1);
      expect(fetchMock).toHaveBeenCalledTimes(
        admissionState === 'ADMITTED' ? 3 : 2,
      );
    },
  );

  it('automatically polls the admission API while waiting and upgrades when admitted (T13.58)', async () => {
    let calls = 0;
    fetchMock.mockImplementation(async (input, init) => {
      const url = getRequestUrl(input);
      if (url.endsWith('/sessions/cls-poll/admission')) {
        calls += 1;
        if (calls === 1) {
          return jsonResponse({
            participantId: 'part-2',
            admissionState: 'PENDING',
            classState: 'OPEN',
            requestedAt: '2026-12-14T08:15:00.000Z',
            admittedAt: null,
          });
        }
        return jsonResponse({
          participantId: 'part-2',
          admissionState: 'ADMITTED',
          classState: 'OPEN',
          requestedAt: '2026-12-14T08:15:00.000Z',
          admittedAt: '2026-12-14T08:15:30.000Z',
        });
      }
      if (
        url.endsWith('/sessions/cls-poll/participant-session') &&
        init?.method === 'POST'
      ) {
        return jsonResponse({
          participantId: 'part-2',
          classroomSessionId: 'cls-poll',
          expiresAt: '2026-12-14T10:15:30.000Z',
        });
      }
      return jsonResponse({ code: 'NOT_FOUND' }, 404);
    });

    render(
      <MemoryRouter initialEntries={['/join/cls-poll/waiting']}>
        <Routes>
          <Route
            element={<GuestWaitingPage pollIntervalMs={30} />}
            path="/join/:classroomId/waiting"
          />
        </Routes>
      </MemoryRouter>,
    );

    expect(
      await screen.findByRole('heading', { name: 'You’re in' }),
    ).toBeInTheDocument();
    expect(calls).toBeGreaterThanOrEqual(2);
  });

  it('handles automatic admission directly from POST /api/sessions/join (T13.57)', async () => {
    const user = userEvent.setup();
    let exchangedSession = false;

    fetchMock.mockImplementation(async (input, init) => {
      const url = getRequestUrl(input);
      if (url.endsWith('/auth/me')) {
        return jsonResponse({ code: 'SESSION_EXPIRED' }, 401);
      }
      if (url.endsWith('/sessions/join') && init?.method === 'POST') {
        return jsonResponse({
          participantId: 'part-auto',
          classroomSessionId: 'cls-auto',
          admissionState: 'ADMITTED',
          classState: 'OPEN',
          admittedAt: '2026-12-14T09:00:00.000Z',
        });
      }
      if (
        url.endsWith('/sessions/cls-auto/participant-session') &&
        init?.method === 'POST'
      ) {
        exchangedSession = true;
        return jsonResponse({
          participantId: 'part-auto',
          classroomSessionId: 'cls-auto',
          expiresAt: '2026-12-14T11:00:00.000Z',
        });
      }
      if (url.endsWith('/sessions/cls-auto/stream/status')) {
        return jsonResponse({
          classroomState: 'OPEN',
          admissionState: 'ADMITTED',
          broadcast: null,
        });
      }
      if (url.endsWith('/sessions/cls-auto/admission')) {
        return jsonResponse({
          participantId: 'part-auto',
          admissionState: 'ADMITTED',
          classState: 'OPEN',
          requestedAt: '2026-12-14T09:00:00.000Z',
          admittedAt: '2026-12-14T09:00:00.000Z',
        });
      }
      return jsonResponse({ code: 'NOT_FOUND' }, 404);
    });

    renderAppAt('/join');

    await user.type(screen.getByLabelText('Class code'), 'AUTO22');
    await user.type(screen.getByLabelText('Your name'), 'Bopha Heng');
    await user.click(screen.getByRole('button', { name: 'Join class' }));

    expect(
      await screen.findByRole('heading', { name: 'You’re in' }),
    ).toBeInTheDocument();
    expect(
      screen.getByText('This class lets students straight in.'),
    ).toBeInTheDocument();
    expect(exchangedSession).toBe(true);

    await user.click(screen.getByRole('button', { name: 'Open the lesson' }));
    expect(
      await screen.findByText('Waiting for your teacher’s screen'),
    ).toBeInTheDocument();
  });

  it('shows the rejection screen on waiting and keeps classroom content inaccessible on /class (T13.59)', async () => {
    fetchMock.mockImplementation(async (input) => {
      const url = getRequestUrl(input);
      if (url.endsWith('/auth/me')) {
        return jsonResponse({ code: 'SESSION_EXPIRED' }, 401);
      }
      if (url.endsWith('/sessions/cls-rej/admission')) {
        return jsonResponse({
          participantId: 'part-rej',
          admissionState: 'REJECTED',
          classState: 'OPEN',
          requestedAt: '2026-12-14T08:05:00.000Z',
          admittedAt: null,
        });
      }
      return jsonResponse({ code: 'NOT_FOUND' }, 404);
    });

    // Waiting screen transitions to rejected state.
    const { unmount } = renderAppAt('/join/cls-rej/waiting');
    expect(
      await screen.findByRole('heading', {
        name: 'Your teacher didn’t let you in',
      }),
    ).toBeInTheDocument();
    expect(screen.getByText('Rejected')).toBeInTheDocument();
    expect(
      screen.queryByText('Waiting for your teacher’s screen'),
    ).not.toBeInTheDocument();
    unmount();

    // Direct navigation to /class still blocks access completely.
    renderAppAt('/join/cls-rej/class');
    expect(
      await screen.findByRole('heading', {
        name: 'Your teacher didn’t let you in',
      }),
    ).toBeInTheDocument();
    expect(
      screen.queryByText('Waiting for your teacher’s screen'),
    ).not.toBeInTheDocument();
  });

  it('shows distinct removed and blocked outcomes when a participant loses access', async () => {
    fetchMock.mockImplementation(async (input) => {
      const url = getRequestUrl(input);
      if (url.endsWith('/auth/me')) {
        return jsonResponse({ code: 'SESSION_EXPIRED' }, 401);
      }
      if (url.endsWith('/sessions/cls-rem/admission')) {
        return jsonResponse({
          participantId: 'part-rem',
          admissionState: 'REMOVED',
          classState: 'OPEN',
          requestedAt: '2026-12-14T08:05:00.000Z',
          admittedAt: '2026-12-14T08:06:00.000Z',
        });
      }
      if (url.endsWith('/sessions/cls-blk/admission')) {
        return jsonResponse({
          participantId: 'part-blk',
          admissionState: 'BLOCKED',
          classState: 'OPEN',
          requestedAt: '2026-12-14T08:05:00.000Z',
          admittedAt: null,
        });
      }
      return jsonResponse({ code: 'NOT_FOUND' }, 404);
    });

    const { unmount } = renderAppAt('/join/cls-rem/class');
    expect(
      await screen.findByRole('heading', {
        name: 'You were removed from the class',
      }),
    ).toBeInTheDocument();
    expect(screen.getByText('Removed')).toBeInTheDocument();
    unmount();

    renderAppAt('/join/cls-blk/class');
    expect(
      await screen.findByRole('heading', {
        name: 'This browser can’t join this class',
      }),
    ).toBeInTheDocument();
    expect(screen.getByText('Blocked')).toBeInTheDocument();
  });

  it('shows the full-class state when the server cannot allocate a seat (T13.60)', async () => {
    const user = userEvent.setup();
    fetchMock.mockImplementation(async (input) => {
      const url = getRequestUrl(input);
      if (url.endsWith('/auth/me')) {
        return jsonResponse({ code: 'SESSION_EXPIRED' }, 401);
      }
      if (url.endsWith('/sessions/join')) {
        return jsonResponse({ code: 'CLASS_FULL' }, 409);
      }
      return jsonResponse({ code: 'NOT_FOUND' }, 404);
    });

    renderAppAt('/join');

    await user.type(screen.getByLabelText('Class code'), 'FULL99');
    await user.type(screen.getByLabelText('Your name'), 'Visal Chan');
    await user.click(screen.getByRole('button', { name: 'Join class' }));

    expect(await screen.findByText('Class is full.')).toBeInTheDocument();
    expect(
      screen.getByText(
        'Ask your teacher — they can add seats or let someone out, then try again.',
      ),
    ).toBeInTheDocument();
    // Keeps input editable so the student can retry once a seat frees up.
    expect(screen.getByLabelText('Class code')).toHaveValue('FULL99');
    expect(screen.getByLabelText('Your name')).toHaveValue('Visal Chan');
  });

  it('explains invalid and expired join codes and lets the guest enter a current code (T13.61)', async () => {
    const user = userEvent.setup();
    let calls = 0;

    fetchMock.mockImplementation(async (input) => {
      const url = getRequestUrl(input);
      if (url.endsWith('/auth/me')) {
        return jsonResponse({ code: 'SESSION_EXPIRED' }, 401);
      }
      if (url.endsWith('/sessions/join')) {
        calls += 1;
        if (calls === 1) {
          return jsonResponse({ code: 'CODE_NOT_FOUND' }, 404);
        }
        if (calls === 2) {
          return jsonResponse({ code: 'CODE_EXPIRED' }, 409);
        }
        return jsonResponse({
          participantId: 'part-ok',
          classroomSessionId: 'cls-new',
          admissionState: 'PENDING',
          classState: 'OPEN',
          requestedAt: '2026-12-14T08:30:00.000Z',
        });
      }
      if (url.endsWith('/sessions/cls-new/admission')) {
        return jsonResponse({
          participantId: 'part-ok',
          admissionState: 'PENDING',
          classState: 'OPEN',
          requestedAt: '2026-12-14T08:30:00.000Z',
          admittedAt: null,
        });
      }
      return jsonResponse({ code: 'NOT_FOUND' }, 404);
    });

    renderAppAt('/join');

    const codeInput = screen.getByLabelText('Class code');
    const nameInput = screen.getByLabelText('Your name');

    // Invalid code (404 CODE_NOT_FOUND).
    await user.type(codeInput, 'BAD000');
    await user.type(nameInput, 'Sophea Nhem');
    await user.click(screen.getByRole('button', { name: 'Join class' }));

    expect(
      await screen.findByText(
        'Code not found. Check the code on the board and try again — 0 and O look alike.',
      ),
    ).toBeInTheDocument();

    // Expired code (409 CODE_EXPIRED).
    await user.clear(codeInput);
    await user.type(codeInput, 'OLD111');
    await user.click(screen.getByRole('button', { name: 'Join class' }));

    expect(
      await screen.findByText('This class code has expired.'),
    ).toBeInTheDocument();
    expect(
      screen.getByText('Enter the current code from the board.'),
    ).toBeInTheDocument();

    // Student enters the current code and succeeds.
    await user.clear(codeInput);
    await user.type(codeInput, 'NEW222');
    await user.click(screen.getByRole('button', { name: 'Join class' }));

    expect(
      await screen.findByRole('heading', {
        name: 'Waiting for your teacher to let you in',
      }),
    ).toBeInTheDocument();
  });

  it('shows the ended state and stops offering entry to an ended class (T13.62)', async () => {
    const user = userEvent.setup();
    fetchMock.mockImplementation(async (input) => {
      const url = getRequestUrl(input);
      if (url.endsWith('/auth/me')) {
        return jsonResponse({ code: 'SESSION_EXPIRED' }, 401);
      }
      if (url.endsWith('/sessions/join')) {
        return jsonResponse({ code: 'CLASS_ENDED' }, 409);
      }
      if (url.endsWith('/sessions/cls-end/admission')) {
        return jsonResponse({
          participantId: 'part-end',
          admissionState: 'ADMITTED',
          classState: 'ENDED',
          requestedAt: '2026-12-14T08:00:00.000Z',
          admittedAt: '2026-12-14T08:01:00.000Z',
        });
      }
      return jsonResponse({ code: 'NOT_FOUND' }, 404);
    });

    // Submitting an ended class code stops offering entry to that class.
    const { unmount } = renderAppAt('/join?code=END123');
    await user.type(screen.getByLabelText('Your name'), 'Rithy Sok');
    await user.click(screen.getByRole('button', { name: 'Join class' }));

    expect(
      await screen.findByRole('heading', { name: 'This class has ended' }),
    ).toBeInTheDocument();
    expect(screen.getByText('Class ended')).toBeInTheDocument();
    expect(screen.queryByLabelText('Class code')).not.toBeInTheDocument();

    // Choosing "Join another class" resets cleanly to a blank join form.
    await user.click(
      screen.getByRole('button', { name: 'Join another class' }),
    );
    expect(screen.getByLabelText('Class code')).toHaveValue('');
    unmount();

    // Opening /class after the class ended shows Class ended and hides the stage.
    renderAppAt('/join/cls-end/class');
    expect(
      await screen.findByRole('heading', { name: 'This class has ended' }),
    ).toBeInTheDocument();
    expect(
      screen.queryByText('Waiting for your teacher’s screen'),
    ).not.toBeInTheDocument();
  });

  it('handles rate limits on join and missing credentials on the waiting screen', async () => {
    const user = userEvent.setup();
    fetchMock.mockImplementation(async (input) => {
      const url = getRequestUrl(input);
      if (url.endsWith('/auth/me')) {
        return jsonResponse({ code: 'SESSION_EXPIRED' }, 401);
      }
      if (url.endsWith('/sessions/join')) {
        return jsonResponse({ code: 'RATE_LIMITED' }, 429);
      }
      if (url.endsWith('/sessions/cls-missing/admission')) {
        return jsonResponse({ code: 'CREDENTIAL_REQUIRED' }, 401);
      }
      return jsonResponse({ code: 'NOT_FOUND' }, 404);
    });

    const { unmount } = renderAppAt('/join');
    await user.type(screen.getByLabelText('Class code'), 'K7Q-42M');
    await user.type(screen.getByLabelText('Your name'), 'Dara Kim');
    await user.click(screen.getByRole('button', { name: 'Join class' }));

    expect(
      await screen.findByText('Too many tries right now.'),
    ).toBeInTheDocument();
    unmount();

    renderAppAt('/join/cls-missing/waiting');
    expect(
      await screen.findByRole('heading', {
        name: 'We couldn’t find your join request',
      }),
    ).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Join a class' })).toHaveAttribute(
      'href',
      '/join',
    );
  });

  it('validates optional studentReference on /join, handles INVALID_REFERENCE, and submits valid references', async () => {
    const user = userEvent.setup();
    const submittedBodies: Record<string, unknown>[] = [];
    let callCount = 0;

    fetchMock.mockImplementation(async (input, init) => {
      const url = getRequestUrl(input);
      if (url.endsWith('/auth/me')) {
        return jsonResponse({ code: 'SESSION_EXPIRED' }, 401);
      }
      if (url.endsWith('/sessions/join')) {
        callCount += 1;
        submittedBodies.push(
          JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>,
        );
        if (callCount === 1) {
          return jsonResponse({ code: 'INVALID_REFERENCE' }, 400);
        }
        return jsonResponse({
          participantId: 'p-ref-1',
          classroomSessionId: 'cls-ref',
          admissionState: 'PENDING',
          classState: 'OPEN',
          requestedAt: '2026-12-28T08:05:00.000Z',
        });
      }
      if (url.endsWith('/sessions/cls-ref/admission')) {
        return jsonResponse({
          participantId: 'p-ref-1',
          admissionState: 'PENDING',
          classState: 'OPEN',
          requestedAt: '2026-12-28T08:05:00.000Z',
          admittedAt: null,
        });
      }
      return jsonResponse({ code: 'NOT_FOUND' }, 404);
    });

    renderAppAt('/join');

    await user.type(screen.getByLabelText('Class code'), 'K7Q-42M');
    await user.type(screen.getByLabelText('Your name'), 'Dara Kim');
    const refInput = screen.getByLabelText(/Student number/i);
    await user.type(refInput, '12345');
    await user.click(screen.getByRole('button', { name: 'Join class' }));

    // Client-side validation rejects malformed student number before calling API
    expect(
      screen.getByText(/enter a student number like wpa-008/i),
    ).toBeInTheDocument();
    expect(refInput).toHaveAttribute('aria-invalid', 'true');
    expect(submittedBodies).toHaveLength(0);

    // Valid format sent to API; server INVALID_REFERENCE surfaces beside the field
    await user.clear(refInput);
    await user.type(refInput, 'WPA-008');
    await user.click(screen.getByRole('button', { name: 'Join class' }));
    expect(
      await screen.findByText(/enter a student number like wpa-008/i),
    ).toBeInTheDocument();
    expect(submittedBodies[0]).toMatchObject({
      code: 'K7Q-42M',
      displayName: 'Dara Kim',
      studentReference: 'WPA-008',
    });

    // Retry succeeds and navigates to waiting screen
    await user.click(screen.getByRole('button', { name: 'Join class' }));
    expect(
      await screen.findByRole('heading', {
        name: 'Waiting for your teacher to let you in',
      }),
    ).toBeInTheDocument();
  });
});
