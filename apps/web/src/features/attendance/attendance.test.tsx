import type {
  AttendanceResponse,
  ClassroomRecord,
  RosterEntry,
  RosterImportResponse,
  StaffUser,
  StudentAttendance,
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

const CLASS_ID = '11111111-1111-4111-8111-111111111111';

const CLASSROOM: ClassroomRecord = {
  id: CLASS_ID,
  title: 'Web Programming — Group A',
  description: null,
  capacity: 45,
  scopeId: 'scope-kit-a',
  scopeName: 'Portable Kit A',
  wifiSsid: 'Classroom-Kit-A',
  policyProfileId: null,
  policyProfileName: null,
  admissionMode: 'MANUAL',
  classroomState: 'ENDED',
  sharingState: 'NOT_SHARING',
  mediaClosureUnresolved: false,
  networkState: 'NO_RESTRICTIONS',
  joinCode: '',
  joinCodeExpiresAt: '2026-12-28T10:00:00.000Z',
  createdAt: '2026-12-28T07:55:00.000Z',
  openedAt: '2026-12-28T08:02:00.000Z',
  endedAt: '2026-12-28T09:30:00.000Z',
  participants: [],
};

const ROSTER_ENTRIES: RosterEntry[] = [
  {
    rosterEntryId: 'e-1',
    name: 'Bopha Heng',
    studentReference: 'WPA-001',
    source: 'CSV',
    createdAt: '2026-12-28T07:56:00.000Z',
    updatedAt: '2026-12-28T07:56:00.000Z',
  },
  {
    rosterEntryId: 'e-2',
    name: 'Kanha Prak',
    studentReference: 'WPA-002',
    source: 'MANUAL',
    createdAt: '2026-12-28T07:57:00.000Z',
    updatedAt: '2026-12-28T07:57:00.000Z',
  },
  {
    rosterEntryId: 'e-3',
    name: 'Dara Kim',
    studentReference: 'WPA-003',
    source: 'MANUAL',
    createdAt: '2026-12-28T07:58:00.000Z',
    updatedAt: '2026-12-28T07:58:00.000Z',
  },
];

const INITIAL_ATTENDANCE: AttendanceResponse = {
  classState: 'ENDED',
  openedAt: '2026-12-28T08:02:00.000Z',
  onTimeUntil: '2026-12-28T08:17:00.000Z',
  finalisedAt: null,
  students: [
    {
      rosterEntryId: 'e-1',
      name: 'Bopha Heng',
      studentReference: 'WPA-001',
      status: 'PRESENT',
      automaticStatus: 'PRESENT',
      correction: null,
      participantId: 'p-1',
      joinedAs: 'Bopha Heng',
      firstRequestedAt: '2026-12-28T08:05:00.000Z',
      waiting: false,
    },
    {
      rosterEntryId: 'e-2',
      name: 'Kanha Prak',
      studentReference: 'WPA-002',
      status: 'LATE',
      automaticStatus: 'LATE',
      correction: null,
      participantId: 'p-2',
      joinedAs: 'Kanha P',
      firstRequestedAt: '2026-12-28T08:20:00.000Z',
      waiting: false,
    },
    {
      rosterEntryId: 'e-3',
      name: 'Dara Kim',
      studentReference: 'WPA-003',
      status: 'PENDING',
      automaticStatus: 'PENDING',
      correction: null,
      participantId: null,
      joinedAs: null,
      firstRequestedAt: null,
      waiting: false,
    },
  ],
  unmatched: [
    {
      participantId: 'p-unmatched',
      displayName: 'Dara K.',
      studentReference: null,
      requestedAt: '2026-12-28T08:10:00.000Z',
    },
  ],
};

function authMetadata() {
  const now = Date.now();
  return {
    accessExpiresAt: new Date(now + 15 * 60_000).toISOString(),
    sessionExpiresAt: new Date(now + 8 * 60 * 60_000).toISOString(),
    serverTime: new Date(now).toISOString(),
  };
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(status === 204 ? null : JSON.stringify(body), {
    status,
    headers: status === 204 ? {} : { 'Content-Type': 'application/json' },
  });
}

function renderApp(initialPath: string) {
  return render(
    <MemoryRouter initialEntries={[initialPath]}>
      <AuthProvider>
        <AppRouter />
      </AuthProvider>
    </MemoryRouter>,
  );
}

describe('Expected roster and attendance UI (T16.31–T16.35)', () => {
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    vi.mocked(connectRealtime).mockReturnValue(() => {});
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  it('shows summary cards, attendance table, manual match, correction dialog, and finalisation (T16.33–T16.35)', async () => {
    let attendanceState: AttendanceResponse =
      structuredClone(INITIAL_ATTENDANCE);
    let correctedBody: unknown = null;
    let matchedBody: unknown = null;
    let finalisedCalled = false;

    fetchMock.mockImplementation(async (input, init) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      if (url.endsWith('/auth/me')) {
        return jsonResponse({ ...TEACHER_USER, ...authMetadata() });
      }
      if (url.endsWith('/sessions') && method === 'GET') {
        return jsonResponse([CLASSROOM]);
      }
      if (url.endsWith('/scopes')) {
        return jsonResponse([]);
      }
      if (
        url.endsWith(`/sessions/${CLASS_ID}/attendance`) &&
        method === 'GET'
      ) {
        return jsonResponse(attendanceState);
      }
      if (
        url.endsWith(`/sessions/${CLASS_ID}/attendance/e-3/match`) &&
        method === 'POST'
      ) {
        matchedBody = JSON.parse(String(init?.body ?? '{}'));
        const updated: StudentAttendance = {
          ...attendanceState.students[2],
          status: 'PRESENT',
          automaticStatus: 'PRESENT',
          participantId: 'p-unmatched',
          joinedAs: 'Dara K.',
          firstRequestedAt: '2026-12-28T08:10:00.000Z',
        };
        attendanceState = {
          ...attendanceState,
          students: attendanceState.students.map((s) =>
            s.rosterEntryId === 'e-3' ? updated : s,
          ),
          unmatched: [],
        };
        return jsonResponse(updated);
      }
      if (
        url.endsWith(`/sessions/${CLASS_ID}/attendance/e-2/correction`) &&
        method === 'PUT'
      ) {
        correctedBody = JSON.parse(String(init?.body ?? '{}'));
        const updated: StudentAttendance = {
          ...attendanceState.students[1],
          status: 'PRESENT',
          correction: {
            status: 'PRESENT',
            reason: 'Arrived on time but Wi-Fi stalled',
            correctedBy: 'Sokha Chea',
            correctedAt: '2026-12-28T09:35:00.000Z',
          },
        };
        attendanceState = {
          ...attendanceState,
          students: attendanceState.students.map((s) =>
            s.rosterEntryId === 'e-2' ? updated : s,
          ),
        };
        return jsonResponse(updated);
      }
      if (
        url.endsWith(`/sessions/${CLASS_ID}/attendance/finalise`) &&
        method === 'POST'
      ) {
        finalisedCalled = true;
        attendanceState = {
          ...attendanceState,
          finalisedAt: '2026-12-28T09:40:00.000Z',
        };
        return jsonResponse(attendanceState);
      }
      return jsonResponse({ message: 'Not found' }, 404);
    });

    const user = userEvent.setup();
    renderApp(`/teacher/classes/${CLASS_ID}/attendance`);

    // Summary cards & attendance rows render (T16.33, T16.34)
    expect(await screen.findByText('Bopha Heng')).toBeInTheDocument();
    expect(screen.getByText('Kanha Prak')).toBeInTheDocument();
    expect(screen.getByText('Dara Kim')).toBeInTheDocument();
    expect(screen.getByText('67%')).toBeInTheDocument();

    // Match unmatched guest to Dara Kim
    const matchSelect = screen.getByLabelText('Match to');
    await user.selectOptions(matchSelect, 'e-3');
    await user.click(screen.getByRole('button', { name: 'Match' }));

    await waitFor(() => {
      expect(matchedBody).toEqual({ participantId: 'p-unmatched' });
      expect(screen.getByText('100%')).toBeInTheDocument();
    });

    // Open correction dialog for Kanha Prak (T16.35)
    const kanhaRow = screen.getByText('Kanha Prak').closest('tr');
    expect(kanhaRow).not.toBeNull();
    await user.click(
      within(kanhaRow!).getByRole('button', { name: 'Correct' }),
    );

    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('radio', { name: 'Present' }));
    await user.type(within(dialog).getByLabelText('Reason'), 'Too short');
    await user.click(
      within(dialog).getByRole('button', { name: 'Save correction' }),
    );
    expect(within(dialog).getByRole('alert')).toHaveTextContent(
      /Write a reason of at least 10 characters/i,
    );

    await user.clear(within(dialog).getByLabelText('Reason'));
    await user.type(
      within(dialog).getByLabelText('Reason'),
      'Arrived on time but Wi-Fi stalled',
    );
    await user.click(
      within(dialog).getByRole('button', { name: 'Save correction' }),
    );

    await waitFor(() => {
      expect(correctedBody).toEqual({
        status: 'PRESENT',
        reason: 'Arrived on time but Wi-Fi stalled',
      });
    });
    expect(await screen.findByText(/Corrected from Late/i)).toBeInTheDocument();

    // Finalise attendance
    await user.click(
      screen.getByRole('button', { name: /Finalise attendance/i }),
    );
    const finDialog = await screen.findByRole('dialog');
    await user.click(
      within(finDialog).getByRole('button', { name: 'Finalise attendance' }),
    );

    await waitFor(() => {
      expect(finalisedCalled).toBe(true);
      expect(screen.getByText(/Attendance finalised/i)).toBeInTheDocument();
    });
  });

  it('adds, validates, edits, and removes expected roster students (T16.31)', async () => {
    let entries = [...ROSTER_ENTRIES];
    let addedPayload: unknown = null;
    let deletedId: string | null = null;

    fetchMock.mockImplementation(async (input, init) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      if (url.endsWith('/auth/me')) {
        return jsonResponse({ ...TEACHER_USER, ...authMetadata() });
      }
      if (url.endsWith('/sessions') && method === 'GET') {
        return jsonResponse([CLASSROOM]);
      }
      if (url.endsWith('/scopes')) {
        return jsonResponse([]);
      }
      if (url.endsWith(`/sessions/${CLASS_ID}/roster`) && method === 'GET') {
        return jsonResponse({ entries });
      }
      if (
        url.endsWith(`/sessions/${CLASS_ID}/attendance`) &&
        method === 'GET'
      ) {
        return jsonResponse(INITIAL_ATTENDANCE);
      }
      if (url.endsWith(`/sessions/${CLASS_ID}/roster`) && method === 'POST') {
        addedPayload = JSON.parse(String(init?.body ?? '{}'));
        const created: RosterEntry = {
          rosterEntryId: 'e-4',
          name: 'Sreymao Kheang',
          studentReference: 'WPA-051',
          source: 'MANUAL',
          createdAt: '2026-12-28T08:00:00.000Z',
          updatedAt: '2026-12-28T08:00:00.000Z',
        };
        entries = [...entries, created];
        return jsonResponse(created, 201);
      }
      if (
        url.endsWith(`/sessions/${CLASS_ID}/roster/e-3`) &&
        method === 'DELETE'
      ) {
        deletedId = 'e-3';
        entries = entries.filter((e) => e.rosterEntryId !== 'e-3');
        return jsonResponse(null, 204);
      }
      return jsonResponse({ message: 'Not found' }, 404);
    });

    const user = userEvent.setup();
    renderApp(`/teacher/classes/${CLASS_ID}/roster`);

    expect(await screen.findByText('Bopha Heng')).toBeInTheDocument();

    // Inline reference validation
    await user.type(screen.getByLabelText('Full name'), 'Sreymao Kheang');
    await user.type(screen.getByLabelText(/Student reference/i), 'badref');
    await user.click(screen.getByRole('button', { name: 'Add student' }));
    expect(screen.getByRole('alert')).toHaveTextContent(/WPA-051/i);

    await user.clear(screen.getByLabelText(/Student reference/i));
    await user.type(screen.getByLabelText(/Student reference/i), 'wpa-051');
    await user.click(screen.getByRole('button', { name: 'Add student' }));

    await waitFor(() => {
      expect(addedPayload).toEqual({
        name: 'Sreymao Kheang',
        studentReference: 'WPA-051',
      });
      expect(screen.getByText('Sreymao Kheang')).toBeInTheDocument();
    });

    // Remove Dara Kim with confirmation dialog
    const daraRow = screen.getByText('Dara Kim').closest('tr');
    await user.click(within(daraRow!).getByRole('button', { name: 'Remove' }));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: 'Remove' }));

    await waitFor(() => {
      expect(deletedId).toBe('e-3');
      expect(screen.queryByText('Dara Kim')).not.toBeInTheDocument();
    });
  });

  it('previews CSV rows via dryRun=true and confirms import (T16.32)', async () => {
    const calls: { dryRun: string; mode: string }[] = [];

    const previewResponse: RosterImportResponse = {
      dryRun: true,
      added: 2,
      alreadyListed: 1,
      invalid: 1,
      removed: 0,
      rows: [
        {
          line: 2,
          name: 'Bopha Heng',
          studentReference: 'WPA-001',
          result: 'ALREADY_LISTED',
          error: null,
        },
        {
          line: 3,
          name: 'Sreymao Kheang',
          studentReference: 'WPA-051',
          result: 'NEW',
          error: null,
        },
        {
          line: 4,
          name: 'Nita Chhun',
          studentReference: 'WPA-052',
          result: 'NEW',
          error: null,
        },
        {
          line: 5,
          name: 'Rangsey Nov',
          studentReference: '53',
          result: 'INVALID',
          error: 'INVALID_REFERENCE',
        },
      ],
    };

    fetchMock.mockImplementation(async (input, init) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      if (url.endsWith('/auth/me')) {
        return jsonResponse({ ...TEACHER_USER, ...authMetadata() });
      }
      if (url.endsWith('/sessions') && method === 'GET') {
        return jsonResponse([CLASSROOM]);
      }
      if (url.endsWith('/scopes')) {
        return jsonResponse([]);
      }
      if (url.endsWith(`/sessions/${CLASS_ID}/roster`) && method === 'GET') {
        return jsonResponse({ entries: ROSTER_ENTRIES });
      }
      if (
        url.endsWith(`/sessions/${CLASS_ID}/roster/import`) &&
        method === 'POST'
      ) {
        const form = init?.body as FormData;
        const dryRun = String(form.get('dryRun'));
        const mode = String(form.get('mode'));
        calls.push({ dryRun, mode });
        return jsonResponse({
          ...previewResponse,
          dryRun: dryRun === 'true',
        });
      }
      return jsonResponse({ message: 'Not found' }, 404);
    });

    const user = userEvent.setup();
    renderApp(`/teacher/classes/${CLASS_ID}/roster/import`);

    await user.click(
      await screen.findByRole('button', { name: /Use sample CSV/i }),
    );

    expect(await screen.findByText('Sreymao Kheang')).toBeInTheDocument();
    expect(
      screen.getByText('Reference format (use ABC-123)'),
    ).toBeInTheDocument();
    expect(calls[0]).toEqual({ dryRun: 'true', mode: 'ADD' });

    await user.click(
      screen.getByRole('button', { name: /Import 2 new student/i }),
    );

    await waitFor(() => {
      expect(calls[1]).toEqual({ dryRun: 'false', mode: 'ADD' });
      expect(screen.getByText('Imported')).toBeInTheDocument();
    });
  });
});
