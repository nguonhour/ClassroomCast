import type {
  ClassroomRecord,
  ParticipantSummary,
  RevokeParticipantMediaResponse,
  StaffUser,
} from '@classroomcast/shared';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppRouter } from '@/app/router';
import { AuthProvider } from '@/features/auth/auth-context';
import { connectRealtime } from '@/shared/lib/realtime';

vi.mock('@/shared/config/env', () => ({
  apiUrl: 'http://localhost:4000/api',
  livekitUrl: 'ws://localhost:7880',
}));

vi.mock('@/shared/lib/realtime', () => ({
  connectRealtime: vi.fn(),
}));

const TEACHER_USER: StaffUser = {
  id: 'u-tch',
  username: 'teacher',
  fullName: 'Sokha Chea',
  roles: ['TCH'],
};

function staffAuthMetadata() {
  const now = Date.now();
  return {
    accessExpiresAt: new Date(now + 15 * 60_000).toISOString(),
    sessionExpiresAt: new Date(now + 8 * 60 * 60_000).toISOString(),
    serverTime: new Date(now).toISOString(),
  };
}

function makeClassroom(
  overrides: Partial<ClassroomRecord> = {},
): ClassroomRecord {
  return {
    id: 'cls-1',
    title: 'Web Programming — Group A',
    description: 'HTML forms and accessibility',
    capacity: 45,
    scopeId: 'scope-kit-a',
    scopeName: 'Portable Kit A',
    wifiSsid: 'KitA-Class',
    policyProfileId: null,
    policyProfileName: null,
    admissionMode: 'MANUAL',
    classroomState: 'OPEN',
    sharingState: 'LIVE',
    networkState: 'NO_RESTRICTIONS',
    joinCode: 'K7Q-42M',
    joinCodeExpiresAt: '2026-12-22T10:00:00.000Z',
    createdAt: '2026-12-22T08:00:00.000Z',
    openedAt: '2026-12-22T08:02:00.000Z',
    endedAt: null,
    participants: [
      {
        id: 'p-1',
        displayName: 'Bopha Heng',
        admissionState: 'ADMITTED',
        connectionState: 'CONNECTED',
        requestedAt: '2026-12-22T08:02:31.000Z',
        admittedAt: '2026-12-22T08:02:40.000Z',
        rejectedAt: null,
      },
      {
        id: 'p-2',
        displayName: 'Rithy Sok',
        admissionState: 'ADMITTED',
        connectionState: 'DISCONNECTED',
        requestedAt: '2026-12-22T08:05:48.000Z',
        admittedAt: '2026-12-22T08:06:02.000Z',
        rejectedAt: null,
      },
      {
        id: 'p-3',
        displayName: 'Dara Kim',
        admissionState: 'PENDING',
        connectionState: 'DISCONNECTED',
        requestedAt: '2026-12-22T08:09:14.000Z',
        admittedAt: null,
        rejectedAt: null,
      },
    ],
    ...overrides,
  };
}

function makeDirectoryParticipants(): ParticipantSummary[] {
  return [
    {
      participantId: 'p-1',
      displayName: 'Bopha Heng',
      admissionState: 'ADMITTED',
      connectionState: 'CONNECTED',
      requestedAt: '2026-12-22T08:02:31.000Z',
      admittedAt: '2026-12-22T08:02:40.000Z',
      rejectedAt: null,
      removedAt: null,
      blockedAt: null,
      lastSeenAt: '2026-12-22T08:12:00.000Z',
      mediaAccess: null,
    },
    {
      participantId: 'p-2',
      displayName: 'Rithy Sok',
      admissionState: 'ADMITTED',
      connectionState: 'DISCONNECTED',
      requestedAt: '2026-12-22T08:05:48.000Z',
      admittedAt: '2026-12-22T08:06:02.000Z',
      rejectedAt: null,
      removedAt: null,
      blockedAt: null,
      lastSeenAt: '2026-12-22T08:11:00.000Z',
      mediaAccess: null,
    },
    {
      participantId: 'p-3',
      displayName: 'Dara Kim',
      admissionState: 'PENDING',
      connectionState: 'DISCONNECTED',
      requestedAt: '2026-12-22T08:09:14.000Z',
      admittedAt: null,
      rejectedAt: null,
      removedAt: null,
      blockedAt: null,
      lastSeenAt: null,
      mediaAccess: null,
    },
    {
      participantId: 'p-4',
      displayName: 'Mony Roth',
      admissionState: 'REMOVED',
      connectionState: 'DISCONNECTED',
      requestedAt: '2026-12-22T08:02:58.000Z',
      admittedAt: '2026-12-22T08:03:10.000Z',
      rejectedAt: null,
      removedAt: '2026-12-22T08:15:00.000Z',
      blockedAt: null,
      lastSeenAt: '2026-12-22T08:15:00.000Z',
      mediaAccess: 'ENDED',
    },
    {
      participantId: 'p-5',
      displayName: 'Guest 4471',
      admissionState: 'REJECTED',
      connectionState: 'DISCONNECTED',
      requestedAt: '2026-12-22T08:07:12.000Z',
      admittedAt: null,
      rejectedAt: '2026-12-22T08:07:30.000Z',
      removedAt: null,
      blockedAt: null,
      lastSeenAt: null,
      mediaAccess: null,
    },
    {
      participantId: 'p-6',
      displayName: 'Unknown device',
      admissionState: 'BLOCKED',
      connectionState: 'DISCONNECTED',
      requestedAt: '2026-12-22T08:12:44.000Z',
      admittedAt: '2026-12-22T08:12:50.000Z',
      rejectedAt: null,
      removedAt: null,
      blockedAt: '2026-12-22T08:14:00.000Z',
      lastSeenAt: '2026-12-22T08:14:00.000Z',
      mediaAccess: 'ENDED',
    },
  ];
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function renderTeacherApp(initialEntry: string) {
  return render(
    <MemoryRouter initialEntries={[initialEntry]}>
      <AuthProvider>
        <AppRouter />
      </AuthProvider>
    </MemoryRouter>,
  );
}

describe('Participant management UI (UI08 — T16.09–T16.13)', () => {
  const fetchMock = vi.fn<typeof fetch>();

  beforeEach(() => {
    fetchMock.mockReset();
    vi.mocked(connectRealtime).mockReset();
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('renders participant directory from GET /api/sessions/:id/participants with distinct status indicators and working filters', async () => {
    const user = userEvent.setup();
    const classroom = makeClassroom();
    const directory = makeDirectoryParticipants();

    fetchMock.mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith('/auth/me')) {
        return jsonResponse({ ...TEACHER_USER, ...staffAuthMetadata() });
      }
      if (url.endsWith('/sessions')) return jsonResponse([classroom]);
      if (url.endsWith('/scopes') || url.endsWith('/policy-profiles')) {
        return jsonResponse([]);
      }
      if (url.endsWith(`/sessions/${classroom.id}`)) {
        return jsonResponse(classroom);
      }
      if (url.endsWith(`/sessions/${classroom.id}/participants`)) {
        return jsonResponse({ participants: directory });
      }
      return jsonResponse({ message: 'Not Found' }, 404);
    });

    renderTeacherApp(`/teacher/classes/${classroom.id}/participants`);

    expect(
      await screen.findByRole('heading', { name: 'Participants' }),
    ).toBeInTheDocument();
    expect(await screen.findByText('Bopha Heng')).toBeInTheDocument();
    expect(screen.getByText('6 shown')).toBeInTheDocument();

    // CR-01 attendance columns must stay omitted.
    expect(
      screen.queryByRole('columnheader', { name: /attendance/i }),
    ).not.toBeInTheDocument();

    // Separate admission, connection ("Reconnecting…"), and video access chips.
    const rithyRow = screen.getByText('Rithy Sok').closest('tr');
    expect(rithyRow).not.toBeNull();
    expect(within(rithyRow!).getByText('In class')).toBeInTheDocument();
    expect(within(rithyRow!).getByText('Reconnecting…')).toBeInTheDocument();
    expect(within(rithyRow!).getByText('Receiving')).toBeInTheDocument();

    const monyRow = screen.getByText('Mony Roth').closest('tr');
    expect(monyRow).not.toBeNull();
    expect(within(monyRow!).getByText('Removed')).toBeInTheDocument();
    expect(within(monyRow!).getByText('Disconnected')).toBeInTheDocument();
    expect(within(monyRow!).getByText('Ended — confirmed')).toBeInTheDocument();

    // Filter by search name.
    await user.type(screen.getByLabelText('Search by name'), 'Sok');
    expect(screen.getByText('1 shown')).toBeInTheDocument();
    expect(screen.getByText('Rithy Sok')).toBeInTheDocument();
    expect(screen.queryByText('Bopha Heng')).not.toBeInTheDocument();

    // Empty filter state + Clear filters button.
    await user.type(screen.getByLabelText('Search by name'), 'zzzz');
    expect(
      screen.getByText('No one matches these filters.'),
    ).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Clear filters' }));
    expect(screen.getByText('6 shown')).toBeInTheDocument();

    // Filter by admission dropdown.
    await user.selectOptions(screen.getByLabelText('Admission'), 'PENDING');
    expect(screen.getByText('1 shown')).toBeInTheDocument();
    expect(screen.getByText('Dara Kim')).toBeInTheDocument();

    // Filter by connection dropdown ("Reconnecting…").
    await user.selectOptions(screen.getByLabelText('Admission'), 'ALL');
    await user.selectOptions(
      screen.getByLabelText('Connection'),
      'RECONNECTING',
    );
    expect(screen.getByText('1 shown')).toBeInTheDocument();
    expect(screen.getByText('Rithy Sok')).toBeInTheDocument();
  });

  it('opens participant detail dialog and fetches fresh status from GET /api/sessions/:id/participants/:pid', async () => {
    const user = userEvent.setup();
    const classroom = makeClassroom();
    const directory = makeDirectoryParticipants();
    let detailRequested = false;

    fetchMock.mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith('/auth/me')) {
        return jsonResponse({ ...TEACHER_USER, ...staffAuthMetadata() });
      }
      if (url.endsWith('/sessions')) return jsonResponse([classroom]);
      if (url.endsWith('/scopes') || url.endsWith('/policy-profiles')) {
        return jsonResponse([]);
      }
      if (url.endsWith(`/sessions/${classroom.id}`)) {
        return jsonResponse(classroom);
      }
      if (url.endsWith(`/sessions/${classroom.id}/participants`)) {
        return jsonResponse({ participants: directory });
      }
      if (url.endsWith(`/sessions/${classroom.id}/participants/p-1`)) {
        detailRequested = true;
        return jsonResponse({
          ...directory[0],
          lastSeenAt: '2026-12-22T08:19:00.000Z',
        });
      }
      return jsonResponse({ message: 'Not Found' }, 404);
    });

    renderTeacherApp(`/teacher/classes/${classroom.id}/participants`);
    await screen.findByText('Bopha Heng');

    await user.click(
      screen.getByRole('button', { name: /view details for bopha heng/i }),
    );

    const dialog = await screen.findByRole('dialog');
    expect(
      within(dialog).getByRole('heading', { name: 'Bopha Heng' }),
    ).toBeInTheDocument();
    await waitFor(() => {
      expect(detailRequested).toBe(true);
    });
    expect(within(dialog).getByText('First valid request')).toBeInTheDocument();
    expect(within(dialog).getByText('Let in at')).toBeInTheDocument();
    expect(within(dialog).getByText('Last seen')).toBeInTheDocument();

    await user.click(
      within(dialog).getByRole('button', { name: 'Close details' }),
    );
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });
  });

  it('asks for confirmation before removing a participant and sends operationId to POST .../actions', async () => {
    const user = userEvent.setup();
    const classroom = makeClassroom({ admissionMode: 'AUTO' });
    const directory = makeDirectoryParticipants();
    const capturedActionBodies: Array<{
      action?: string;
      operationId?: string;
    }> = [];

    fetchMock.mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.endsWith('/auth/me')) {
        return jsonResponse({ ...TEACHER_USER, ...staffAuthMetadata() });
      }
      if (url.endsWith('/sessions')) return jsonResponse([classroom]);
      if (url.endsWith('/scopes') || url.endsWith('/policy-profiles')) {
        return jsonResponse([]);
      }
      if (url.endsWith(`/sessions/${classroom.id}`)) {
        return jsonResponse(classroom);
      }
      if (url.endsWith(`/sessions/${classroom.id}/participants`)) {
        return jsonResponse({ participants: directory });
      }
      if (
        url.endsWith(`/sessions/${classroom.id}/participants/p-1/actions`) &&
        init?.method === 'POST'
      ) {
        const parsedBody = JSON.parse(String(init.body)) as {
          action?: string;
          operationId?: string;
        };
        capturedActionBodies.push(parsedBody);
        return jsonResponse({
          participantId: 'p-1',
          admissionState: 'REMOVED',
          removedAt: '2026-12-22T08:20:00.000Z',
          mediaAccess: 'ENDED',
          operationId: parsedBody.operationId ?? 'op-1',
        });
      }
      return jsonResponse({ message: 'Not Found' }, 404);
    });

    renderTeacherApp(`/teacher/classes/${classroom.id}/participants`);
    await screen.findByText('Bopha Heng');

    const bophaRow = screen.getByText('Bopha Heng').closest('tr')!;
    await user.click(within(bophaRow).getByRole('button', { name: 'Remove' }));

    const dialog = await screen.findByRole('dialog');
    expect(
      within(dialog).getByRole('heading', { name: 'Remove Bopha Heng?' }),
    ).toBeInTheDocument();
    // Auto-admit classes warn that removed guests can rejoin immediately.
    expect(
      within(dialog).getByText(/lets students straight in with the code/i),
    ).toBeInTheDocument();

    // Cancelling keeps the student in class without calling the API.
    await user.click(
      within(dialog).getByRole('button', { name: 'Keep in class' }),
    );
    expect(capturedActionBodies).toHaveLength(0);

    // Reopen and confirm removal.
    await user.click(within(bophaRow).getByRole('button', { name: 'Remove' }));
    const reopenDialog = await screen.findByRole('dialog');
    await user.click(
      within(reopenDialog).getByRole('button', { name: 'Remove' }),
    );

    expect(
      await screen.findByText(
        /Bopha Heng removed\. Video access ended — confirmed\./i,
      ),
    ).toBeInTheDocument();
    expect(capturedActionBodies).toHaveLength(1);
    expect(capturedActionBodies[0]).toMatchObject({ action: 'REMOVE' });
    expect(capturedActionBodies[0]?.operationId).toBeTruthy();

    const updatedRow = screen.getByText('Bopha Heng').closest('tr')!;
    expect(within(updatedRow).getByText('Removed')).toBeInTheDocument();
    expect(within(updatedRow).getByText('Disconnected')).toBeInTheDocument();
    expect(
      within(updatedRow).getByText('Ended — confirmed'),
    ).toBeInTheDocument();
  });

  it('handles unresolved media cleanup on Block honestly and recovers via POST .../media/revoke across refreshes', async () => {
    const user = userEvent.setup();
    const classroom = makeClassroom();
    const directory = makeDirectoryParticipants();
    let revokeCalls = 0;

    fetchMock.mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.endsWith('/auth/me')) {
        return jsonResponse({ ...TEACHER_USER, ...staffAuthMetadata() });
      }
      if (url.endsWith('/sessions')) return jsonResponse([classroom]);
      if (url.endsWith('/scopes') || url.endsWith('/policy-profiles')) {
        return jsonResponse([]);
      }
      if (url.endsWith(`/sessions/${classroom.id}`)) {
        return jsonResponse(classroom);
      }
      if (url.endsWith(`/sessions/${classroom.id}/participants`)) {
        return jsonResponse({ participants: directory });
      }
      if (
        url.endsWith(`/sessions/${classroom.id}/participants/p-1/actions`) &&
        init?.method === 'POST'
      ) {
        const body = JSON.parse(String(init.body)) as { operationId?: string };
        // Simulate server storing BLOCKED with UNRESOLVED mediaAccess.
        directory[0] = {
          ...directory[0],
          admissionState: 'BLOCKED',
          blockedAt: '2026-12-22T08:25:00.000Z',
          mediaAccess: 'UNRESOLVED',
        };
        return jsonResponse({
          participantId: 'p-1',
          admissionState: 'BLOCKED',
          blockedAt: '2026-12-22T08:25:00.000Z',
          mediaAccess: 'UNRESOLVED',
          operationId: body.operationId ?? 'op-block',
        });
      }
      if (
        url.endsWith(
          `/sessions/${classroom.id}/participants/p-1/media/revoke`,
        ) &&
        init?.method === 'POST'
      ) {
        revokeCalls += 1;
        const body = JSON.parse(String(init.body)) as { operationId: string };
        const response: RevokeParticipantMediaResponse = {
          classroomSessionId: classroom.id,
          participantId: 'p-1',
          admissionState: 'BLOCKED',
          connectionState: 'DISCONNECTED',
          revokedGrantCount: 1,
          revocationStatus: 'CONFIRMED',
          rooms: [
            {
              roomName: `classroom-${classroom.id}`,
              participantIdentity: 'student:p-1',
              status: 'terminated',
            },
          ],
          operation: {
            id: 'op-row-1',
            operationId: body.operationId,
            action: 'REVOKE_PARTICIPANT_MEDIA',
            progressState: 'COMPLETED',
            resultState: 'CONFIRMED',
            requestedVersion: null,
            completedAt: '2026-12-22T08:26:00.000Z',
          },
          idempotentReplay: false,
        };
        return jsonResponse(response);
      }
      return jsonResponse({ message: 'Not Found' }, 404);
    });

    renderTeacherApp(`/teacher/classes/${classroom.id}/participants`);
    await screen.findByText('Bopha Heng');

    const bophaRow = screen.getByText('Bopha Heng').closest('tr')!;
    await user.click(within(bophaRow).getByRole('button', { name: 'Block' }));

    const dialog = await screen.findByRole('dialog');
    expect(
      within(dialog).getByRole('heading', { name: 'Block Bopha Heng?' }),
    ).toBeInTheDocument();
    expect(
      within(dialog).getByText(/this browser can’t ask to join/i),
    ).toBeInTheDocument();

    await user.click(within(dialog).getByRole('button', { name: 'Block' }));

    // Unresolved outcome stays visible and keeps connection honest (still Connected).
    expect(
      await screen.findByText(
        /ending their video access hasn’t been confirmed/i,
      ),
    ).toBeInTheDocument();
    const unresolvedRow = screen.getByText('Bopha Heng').closest('tr')!;
    expect(within(unresolvedRow).getByText('Blocked')).toBeInTheDocument();
    expect(within(unresolvedRow).getByText('Connected')).toBeInTheDocument();
    expect(
      within(unresolvedRow).getByText('Cleanup unresolved'),
    ).toBeInTheDocument();

    const retryButton = within(unresolvedRow).getByRole('button', {
      name: 'Retry cleanup',
    });
    await user.click(retryButton);

    await waitFor(() => {
      expect(revokeCalls).toBe(1);
    });
    expect(
      await screen.findByText(
        /Bopha Heng blocked from this class\. Video access ended — confirmed\./i,
      ),
    ).toBeInTheDocument();

    const confirmedRow = screen.getByText('Bopha Heng').closest('tr')!;
    expect(
      within(confirmedRow).getByText('Ended — confirmed'),
    ).toBeInTheDocument();
    expect(within(confirmedRow).getByText('Disconnected')).toBeInTheDocument();

    // Refreshing the list preserves the confirmed retry state for that block timestamp.
    await user.click(screen.getByRole('button', { name: 'Refresh list' }));
    await waitFor(() => {
      const refreshedRow = screen.getByText('Bopha Heng').closest('tr')!;
      expect(
        within(refreshedRow).getByText('Ended — confirmed'),
      ).toBeInTheDocument();
    });
  });

  it('shows conflict alerts on 409 NOT_ALLOWED and access-denied state on 403', async () => {
    const user = userEvent.setup();
    const classroom = makeClassroom();
    const directory = makeDirectoryParticipants();

    fetchMock.mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.endsWith('/auth/me')) {
        return jsonResponse({ ...TEACHER_USER, ...staffAuthMetadata() });
      }
      if (url.endsWith('/sessions')) return jsonResponse([classroom]);
      if (url.endsWith('/scopes') || url.endsWith('/policy-profiles')) {
        return jsonResponse([]);
      }
      if (url.endsWith(`/sessions/${classroom.id}`)) {
        return jsonResponse(classroom);
      }
      if (url.endsWith(`/sessions/${classroom.id}/participants`)) {
        return jsonResponse({ participants: directory });
      }
      if (
        url.endsWith(`/sessions/${classroom.id}/participants/p-4/actions`) &&
        init?.method === 'POST'
      ) {
        return jsonResponse({ code: 'NOT_ALLOWED' }, 409);
      }
      return jsonResponse({ message: 'Not Found' }, 404);
    });

    const view = renderTeacherApp(
      `/teacher/classes/${classroom.id}/participants`,
    );
    await screen.findByText('Mony Roth');

    const monyRow = screen.getByText('Mony Roth').closest('tr')!;
    await user.click(within(monyRow).getByRole('button', { name: 'Block' }));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: 'Block' }));

    expect(
      await screen.findByText(
        /that action isn’t available for this student’s current status/i,
      ),
    ).toBeInTheDocument();

    view.unmount();

    // Verify 403 forbidden view for another teacher's class.
    fetchMock.mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith('/auth/me')) {
        return jsonResponse({ ...TEACHER_USER, ...staffAuthMetadata() });
      }
      if (url.endsWith('/sessions')) return jsonResponse([]);
      if (url.endsWith('/scopes') || url.endsWith('/policy-profiles')) {
        return jsonResponse([]);
      }
      if (url.endsWith('/sessions/other-cls/participants')) {
        return jsonResponse({ code: 'ACCESS_DENIED' }, 403);
      }
      return jsonResponse({ message: 'Forbidden' }, 403);
    });

    renderTeacherApp('/teacher/classes/other-cls/participants');
    expect(
      await screen.findByText(
        /you don’t have permission to view participants for this class/i,
      ),
    ).toBeInTheDocument();
  });

  it('supports quick Remove from the live class page and class chooser when no open class is active', async () => {
    const user = userEvent.setup();
    const classroom = makeClassroom();
    let actionCalled = false;

    fetchMock.mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.endsWith('/auth/me')) {
        return jsonResponse({ ...TEACHER_USER, ...staffAuthMetadata() });
      }
      if (url.endsWith('/sessions')) return jsonResponse([classroom]);
      if (url.endsWith('/scopes') || url.endsWith('/policy-profiles')) {
        return jsonResponse([]);
      }
      if (url.endsWith(`/sessions/${classroom.id}`)) {
        return jsonResponse(classroom);
      }
      if (
        url.endsWith(`/sessions/${classroom.id}/participants/p-1/actions`) &&
        init?.method === 'POST'
      ) {
        actionCalled = true;
        return jsonResponse({
          participantId: 'p-1',
          admissionState: 'REMOVED',
          removedAt: '2026-12-22T08:30:00.000Z',
          mediaAccess: 'ENDED',
          operationId: 'op-live-remove',
        });
      }
      return jsonResponse({ message: 'Not Found' }, 404);
    });

    const view = renderTeacherApp(`/teacher/classes/${classroom.id}/live`);
    await screen.findByText('Bopha Heng');

    expect(
      screen.getByRole('link', { name: 'Manage participants' }),
    ).toHaveAttribute('href', `/teacher/classes/${classroom.id}/participants`);

    const bophaRow = screen.getByText('Bopha Heng').closest('tr')!;
    await user.click(within(bophaRow).getByRole('button', { name: 'Remove' }));

    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: 'Remove' }));

    await waitFor(() => {
      expect(actionCalled).toBe(true);
    });
    expect(
      await screen.findByText(
        /Bopha Heng removed\. Video access ended — confirmed\./i,
      ),
    ).toBeInTheDocument();

    view.unmount();

    // Visiting /teacher/participants with only a CREATED class shows the class picker.
    const createdClass = makeClassroom({
      id: 'cls-created',
      title: 'Database Systems',
      classroomState: 'CREATED',
      openedAt: null,
    });
    fetchMock.mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith('/auth/me')) {
        return jsonResponse({ ...TEACHER_USER, ...staffAuthMetadata() });
      }
      if (url.endsWith('/sessions')) return jsonResponse([createdClass]);
      if (url.endsWith('/scopes') || url.endsWith('/policy-profiles')) {
        return jsonResponse([]);
      }
      return jsonResponse({ message: 'Not Found' }, 404);
    });

    renderTeacherApp('/teacher/participants');
    expect(
      await screen.findByRole('heading', { name: 'Choose a class' }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('link', { name: 'Open participants' }),
    ).toHaveAttribute('href', '/teacher/classes/cls-created/participants');
  });
});
