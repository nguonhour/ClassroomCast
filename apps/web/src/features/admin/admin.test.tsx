import type {
  AppSettingsResponse,
  AuditLogResponse,
  HealthResponse,
  StaffAccountRecord,
  StaffUser,
} from '@classroomcast/shared';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AppRouter } from '@/app/router';
import { AuthProvider } from '@/features/auth/auth-context';
import { completeLogoutPending } from '@/features/auth/auth-coordination';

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

const SYS_USER: StaffUser = {
  id: '11111111-1111-4111-8111-111111111111',
  username: 'sysadmin',
  fullName: 'Dev System Admin',
  roles: ['SYS'],
};

const STAFF_LIST: StaffAccountRecord[] = [
  {
    id: SYS_USER.id,
    username: 'sysadmin',
    fullName: 'Dev System Admin',
    email: 'sysadmin@school.local',
    accountStatus: 'ACTIVE',
    roles: ['SYS'],
  },
  {
    id: '22222222-2222-4222-8222-222222222222',
    username: 'sokha.chan',
    fullName: 'Sokha Chan',
    email: 'sokha@school.local',
    accountStatus: 'ACTIVE',
    roles: ['TCH'],
  },
  {
    id: '33333333-3333-4333-8333-333333333333',
    username: 'vannak.lim',
    fullName: 'Vannak Lim',
    email: null,
    accountStatus: 'DISABLED',
    roles: ['NET'],
  },
];

const DEFAULT_SETTINGS: AppSettingsResponse = {
  defaultCapacity: 45,
  defaultAdmissionMode: 'MANUAL',
  askStudentReference: false,
  updatedAt: '2026-12-28T06:10:00.000Z',
  updatedBy: { id: SYS_USER.id, fullName: 'Dev System Admin' },
};

const HEALTH_OK: HealthResponse = {
  status: 'ok',
  checks: { database: 'up', redis: 'up', livekit: 'up' },
};

const AUDIT_PAGE_1: AuditLogResponse = {
  entries: [
    {
      id: 'aaaa1111-1111-4111-8111-111111111111',
      occurredAt: '2026-12-28T06:15:42.000Z',
      action: 'STAFF_CREATED',
      outcome: 'SUCCEEDED',
      actor: { kind: 'USER', userId: SYS_USER.id, name: 'Dev System Admin' },
      classroom: null,
      scope: null,
      operationId: null,
      correctionDetails: null,
    },
    {
      id: 'aaaa2222-2222-4222-8222-222222222222',
      occurredAt: '2026-12-28T06:05:09.000Z',
      action: 'POLICY_APPLIED',
      outcome: 'VERIFIED',
      actor: {
        kind: 'USER',
        userId: '33333333-3333-4333-8333-333333333333',
        name: 'Vannak Lim',
      },
      classroom: { id: 'c-1', title: 'Web Programming — Group A' },
      scope: { id: 's-1', name: 'Lab 3 portable kit' },
      operationId: 'deadbeef-1111-4111-8111-111111111111',
      correctionDetails: null,
    },
  ],
  nextCursor: 'aaaa2222-2222-4222-8222-222222222222',
};

const AUDIT_PAGE_2: AuditLogResponse = {
  entries: [
    {
      id: 'aaaa3333-3333-4333-8333-333333333333',
      occurredAt: '2026-12-28T05:30:01.000Z',
      action: 'ATTENDANCE_CORRECTED',
      outcome: 'SUCCEEDED',
      actor: {
        kind: 'USER',
        userId: '22222222-2222-4222-8222-222222222222',
        name: 'Sokha Chan',
      },
      classroom: { id: 'c-1', title: 'Web Programming — Group A' },
      scope: null,
      operationId: null,
      correctionDetails: {
        rosterEntryId: 'r-1',
        oldStatus: 'ABSENT',
        newStatus: 'PRESENT',
        reason: 'Joined from shared desk computer.',
      },
    },
  ],
  nextCursor: null,
};

function renderSysAt(initialEntry: string) {
  return render(
    <MemoryRouter initialEntries={[initialEntry]}>
      <AuthProvider>
        <AppRouter />
      </AuthProvider>
    </MemoryRouter>,
  );
}

describe('System administrator UI (UI15, UI24–UI29)', () => {
  const fetchMock = vi.fn<typeof fetch>();

  beforeEach(() => {
    completeLogoutPending();
    window.localStorage.clear();
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
  });

  it('renders the UI15 system dashboard with live staff counts, defaults, recent audit entries, and service health', async () => {
    fetchMock.mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith('/auth/me')) {
        return jsonResponse({ ...SYS_USER, ...authMetadata() });
      }
      if (url.endsWith('/admin/staff')) {
        return jsonResponse(STAFF_LIST);
      }
      if (url.includes('/audit-logs')) {
        return jsonResponse(AUDIT_PAGE_1);
      }
      if (url.endsWith('/settings')) {
        return jsonResponse(DEFAULT_SETTINGS);
      }
      if (url.endsWith('/health')) {
        return jsonResponse(HEALTH_OK);
      }
      return jsonResponse({ message: 'Not found' }, 404);
    });

    renderSysAt('/sys');

    expect(
      await screen.findByRole('heading', { name: 'System dashboard' }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('link', { name: 'Add staff account' }),
    ).toHaveAttribute('href', '/sys/users/new');
    expect(await screen.findByText('45 seats')).toBeInTheDocument();
    expect(screen.getByText('Staff account created')).toBeInTheDocument();
    expect(
      screen.getByText('Website restrictions applied'),
    ).toBeInTheDocument();
    expect(screen.getAllByText('Running').length).toBeGreaterThanOrEqual(4);
  });

  it('lists staff accounts on UI24 and supports searching and role/status filters', async () => {
    const user = userEvent.setup();
    fetchMock.mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith('/auth/me')) {
        return jsonResponse({ ...SYS_USER, ...authMetadata() });
      }
      if (url.endsWith('/admin/staff')) {
        return jsonResponse(STAFF_LIST);
      }
      return jsonResponse({}, 404);
    });

    renderSysAt('/sys/users');

    expect(
      await screen.findByRole('heading', { name: 'Staff accounts' }),
    ).toBeInTheDocument();
    expect(await screen.findByText('Sokha Chan')).toBeInTheDocument();
    expect(screen.getByText('Vannak Lim')).toBeInTheDocument();
    expect(screen.getByText('You')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /^Disabled/i }));
    expect(screen.getByText('Vannak Lim')).toBeInTheDocument();
    expect(screen.queryByText('Sokha Chan')).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /^All/i }));
    await user.type(screen.getByLabelText('Search staff'), 'sokha');
    expect(screen.getByText('Sokha Chan')).toBeInTheDocument();
    expect(screen.queryByText('Vannak Lim')).not.toBeInTheDocument();
  });

  it('validates and creates a staff account on UI25 and handles duplicate identity 409', async () => {
    const user = userEvent.setup();
    let createCalls = 0;
    let lastPayload: Record<string, unknown> | null = null;

    fetchMock.mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.endsWith('/auth/me')) {
        return jsonResponse({ ...SYS_USER, ...authMetadata() });
      }
      if (url.endsWith('/admin/staff') && init?.method === 'POST') {
        createCalls += 1;
        lastPayload = JSON.parse(String(init.body)) as Record<string, unknown>;
        if (createCalls === 1) {
          return jsonResponse({ code: 'STAFF_IDENTITY_EXISTS' }, 409);
        }
        return jsonResponse(
          {
            id: '44444444-4444-4444-8444-444444444444',
            username: lastPayload.username,
            fullName: lastPayload.fullName,
            email: null,
            accountStatus: 'ACTIVE',
            roles: lastPayload.roles,
          },
          201,
        );
      }
      return jsonResponse({}, 404);
    });

    renderSysAt('/sys/users/new');

    expect(
      await screen.findByRole('heading', { name: 'Add staff account' }),
    ).toBeInTheDocument();

    // Empty submit validates without calling POST
    await user.click(screen.getByRole('button', { name: 'Create account' }));
    expect(
      screen.getByText('Enter the staff member’s full name.'),
    ).toBeInTheDocument();
    expect(
      screen.getByText('Enter a username for signing in.'),
    ).toBeInTheDocument();
    expect(createCalls).toBe(0);

    await user.type(screen.getByLabelText('Full name'), 'Dara Kem');
    await user.type(screen.getByLabelText('Username'), 'dara.kem');
    await user.type(screen.getByLabelText('Initial password'), 'short');
    await user.click(screen.getByRole('button', { name: 'Create account' }));
    expect(
      screen.getByText('Password must be between 12 and 128 characters long.'),
    ).toBeInTheDocument();
    expect(createCalls).toBe(0);

    await user.clear(screen.getByLabelText('Initial password'));
    await user.type(
      screen.getByLabelText('Initial password'),
      'strong-local-password-123',
    );
    await user.click(screen.getByRole('button', { name: 'Create account' }));

    expect(await screen.findByText(/already in use/i)).toBeInTheDocument();
    expect(lastPayload).not.toHaveProperty('email');

    await user.click(screen.getByRole('button', { name: 'Create account' }));
    expect(
      await screen.findByText('Staff account created'),
    ).toBeInTheDocument();
    expect(screen.getByText('Dara Kem')).toBeInTheDocument();
  });

  it('edits details, updates TCH/NET roles, and disables another account on UI26/27', async () => {
    const user = userEvent.setup();
    let currentList = STAFF_LIST.map((item) => ({ ...item }));
    let patchBody: unknown = null;
    let rolesBody: unknown = null;

    fetchMock.mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.endsWith('/auth/me')) {
        return jsonResponse({ ...SYS_USER, ...authMetadata() });
      }
      if (
        url.endsWith('/admin/staff') &&
        (!init?.method || init.method === 'GET')
      ) {
        return jsonResponse(currentList);
      }
      if (
        url.endsWith('/admin/staff/22222222-2222-4222-8222-222222222222') &&
        init?.method === 'PATCH'
      ) {
        patchBody = JSON.parse(String(init.body));
        const updated: StaffAccountRecord = {
          ...currentList[1],
          fullName: 'Sokha Chan Updated',
          email: null,
        };
        currentList = [currentList[0], updated, currentList[2]];
        return jsonResponse(updated);
      }
      if (
        url.endsWith(
          '/admin/staff/22222222-2222-4222-8222-222222222222/roles',
        ) &&
        init?.method === 'PUT'
      ) {
        rolesBody = JSON.parse(String(init.body));
        const updated: StaffAccountRecord = {
          ...currentList[1],
          roles: ['TCH', 'NET'],
        };
        currentList = [currentList[0], updated, currentList[2]];
        return jsonResponse(updated);
      }
      if (
        url.endsWith(
          '/admin/staff/22222222-2222-4222-8222-222222222222/disable',
        ) &&
        init?.method === 'POST'
      ) {
        const updated: StaffAccountRecord = {
          ...currentList[1],
          accountStatus: 'DISABLED',
        };
        currentList = [currentList[0], updated, currentList[2]];
        return jsonResponse(updated);
      }
      return jsonResponse({}, 404);
    });

    renderSysAt('/sys/users/22222222-2222-4222-8222-222222222222');

    expect(
      await screen.findByRole('heading', { name: 'Sokha Chan' }),
    ).toBeInTheDocument();

    // Update name & clear email
    const nameInput = screen.getByLabelText('Full name');
    await user.clear(nameInput);
    await user.type(nameInput, 'Sokha Chan Updated');
    await user.clear(screen.getByLabelText('Email'));
    await user.click(screen.getByRole('button', { name: 'Save details' }));

    expect(
      await screen.findByText('Account details saved.'),
    ).toBeInTheDocument();
    expect(patchBody).toEqual({
      fullName: 'Sokha Chan Updated',
      email: null,
    });

    // Add NET role while SYS remains locked/read-only
    await user.click(screen.getByLabelText(/Network administrator/i));
    await user.click(screen.getByRole('button', { name: 'Save roles' }));
    expect(
      await screen.findByText('Assigned roles updated.'),
    ).toBeInTheDocument();
    expect(rolesBody).toEqual({ roles: ['TCH', 'NET'] });

    // Disable via confirmation dialog
    await user.click(screen.getByRole('button', { name: 'Disable account…' }));
    const dialog = await screen.findByRole('dialog');
    expect(
      within(dialog).getByRole('heading', {
        name: 'Disable Sokha Chan Updated?',
      }),
    ).toBeInTheDocument();
    await user.click(
      within(dialog).getByRole('button', { name: 'Disable account' }),
    );
    expect(
      await screen.findByText(
        'Account disabled. Active sessions have been signed out.',
      ),
    ).toBeInTheDocument();
  });

  it('prevents self-disable on UI26 when viewing the signed-in SYS account', async () => {
    fetchMock.mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith('/auth/me')) {
        return jsonResponse({ ...SYS_USER, ...authMetadata() });
      }
      if (url.endsWith('/admin/staff')) {
        return jsonResponse(STAFF_LIST);
      }
      return jsonResponse({}, 404);
    });

    renderSysAt(`/sys/users/${SYS_USER.id}`);

    expect(
      await screen.findByRole('heading', { name: 'Dev System Admin' }),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        /you can’t disable the account you are currently signed in with/i,
      ),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Disable account…' }),
    ).not.toBeInTheDocument();
  });

  it('loads, validates, and saves application settings on UI28', async () => {
    const user = userEvent.setup();
    let patchBody: unknown = null;

    fetchMock.mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.endsWith('/auth/me')) {
        return jsonResponse({ ...SYS_USER, ...authMetadata() });
      }
      if (
        url.endsWith('/settings') &&
        (!init?.method || init.method === 'GET')
      ) {
        return jsonResponse(DEFAULT_SETTINGS);
      }
      if (url.endsWith('/settings') && init?.method === 'PATCH') {
        patchBody = JSON.parse(String(init.body));
        return jsonResponse({
          ...DEFAULT_SETTINGS,
          ...(patchBody as Record<string, unknown>),
          updatedAt: '2026-12-28T06:45:00.000Z',
        });
      }
      return jsonResponse({}, 404);
    });

    renderSysAt('/sys/settings');

    expect(
      await screen.findByRole('heading', { name: 'Application settings' }),
    ).toBeInTheDocument();

    const capacityInput = await screen.findByLabelText(
      'Default seats per class',
    );
    await user.clear(capacityInput);
    await user.type(capacityInput, '200');
    await user.click(screen.getByRole('button', { name: 'Save settings' }));
    expect(
      screen.getByText('Enter a whole number from 1 to 150.'),
    ).toBeInTheDocument();
    expect(patchBody).toBeNull();

    await user.clear(capacityInput);
    await user.type(capacityInput, '60');
    await user.click(screen.getByLabelText(/Code only — automatic/i));
    await user.click(
      screen.getByLabelText(/Ask for a student reference on the join form/i),
    );
    await user.click(screen.getByRole('button', { name: 'Save settings' }));

    expect(
      await screen.findByText('Application settings saved.'),
    ).toBeInTheDocument();
    expect(patchBody).toEqual({
      defaultCapacity: 60,
      defaultAdmissionMode: 'AUTO',
      askStudentReference: true,
    });
  });

  it('loads audit logs with seconds, short operation references, filtering, and cursor pagination on UI29', async () => {
    const user = userEvent.setup();

    fetchMock.mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith('/auth/me')) {
        return jsonResponse({ ...SYS_USER, ...authMetadata() });
      }
      if (url.includes('/audit-logs') && url.includes('cursor=')) {
        return jsonResponse(AUDIT_PAGE_2);
      }
      if (url.includes('/audit-logs')) {
        return jsonResponse(AUDIT_PAGE_1);
      }
      return jsonResponse({}, 404);
    });

    renderSysAt('/sys/audit');

    expect(
      await screen.findByRole('heading', { name: 'Audit log' }),
    ).toBeInTheDocument();
    expect(
      await screen.findByText('Staff account created'),
    ).toBeInTheDocument();
    expect(
      screen.getByText('Website restrictions applied'),
    ).toBeInTheDocument();
    // Short operation reference instead of raw UUID
    expect(screen.getByText('OP-DEADBE')).toBeInTheDocument();
    expect(
      screen.queryByText('deadbeef-1111-4111-8111-111111111111'),
    ).not.toBeInTheDocument();

    // Load older entries via nextCursor
    await user.click(
      screen.getByRole('button', { name: 'Load older entries' }),
    );
    expect(await screen.findByText('Attendance corrected')).toBeInTheDocument();
    expect(
      screen.getByText(/Joined from shared desk computer\./i),
    ).toBeInTheDocument();
    expect(
      screen.getByText('You’ve reached the oldest recorded entry.'),
    ).toBeInTheDocument();

    // Area filter
    await user.click(
      screen.getByRole('button', { name: /^Network enforcement/i }),
    );
    expect(
      screen.getByText('Website restrictions applied'),
    ).toBeInTheDocument();
    expect(screen.queryByText('Staff account created')).not.toBeInTheDocument();
  });
});
