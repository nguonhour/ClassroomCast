import type {
  ClassroomRecord,
  EnforcementHealthResponse,
  EnforcementScopeOption,
  PolicyOperationStatusResponse,
  PolicyProfileDetailResponse,
  PolicyProfileRecord,
  ScopePolicyStatusResponse,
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

const SYS_USER: StaffUser = {
  id: 'u-sys',
  username: 'sysadmin',
  fullName: 'Vannak Lim',
  roles: ['SYS', 'NET'],
};

const TEACHER_USER: StaffUser = {
  id: 'u-tch',
  username: 'teacher',
  fullName: 'Sokha Chea',
  roles: ['TCH'],
};

function authMetadata() {
  const now = Date.now();
  return {
    accessExpiresAt: new Date(now + 15 * 60_000).toISOString(),
    sessionExpiresAt: new Date(now + 8 * 60 * 60_000).toISOString(),
    serverTime: new Date(now).toISOString(),
  };
}

const ACTIVE_PROFILE: PolicyProfileRecord = {
  id: '11111111-1111-4111-8111-111111111111',
  name: 'Programming Lab',
  description: 'Blocks distracting sites during lab exercises',
  summary: 'Blocks distracting sites during lab exercises',
  status: 'ACTIVE',
  archived: false,
  versionNumber: 3,
  latestVersion: {
    id: 'v-3',
    versionNumber: 3,
    content: {
      defaultMode: 'ALLOW_ALL',
      blockedDomains: ['youtube.com', 'facebook.com'],
      allowedDomains: ['developer.mozilla.org'],
    },
    createdAt: '2026-12-20T08:00:00.000Z',
  },
  createdAt: '2026-12-01T08:00:00.000Z',
  updatedAt: '2026-12-20T08:00:00.000Z',
};

const ARCHIVED_PROFILE: PolicyProfileRecord = {
  id: '22222222-2222-4222-8222-222222222222',
  name: 'Legacy Exam Profile',
  description: 'Retired exam template',
  summary: 'Retired exam template',
  status: 'INACTIVE',
  archived: true,
  versionNumber: 1,
  latestVersion: {
    id: 'v-old-1',
    versionNumber: 1,
    content: {
      defaultMode: 'BLOCK_ALL',
      blockedDomains: [],
      allowedDomains: ['docs.python.org'],
    },
    createdAt: '2026-11-10T08:00:00.000Z',
  },
  createdAt: '2026-11-10T08:00:00.000Z',
  updatedAt: '2026-11-25T08:00:00.000Z',
};

const ACTIVE_PROFILE_DETAIL: PolicyProfileDetailResponse = {
  ...ACTIVE_PROFILE,
  versions: [
    ACTIVE_PROFILE.latestVersion,
    {
      id: 'v-2',
      versionNumber: 2,
      content: {
        defaultMode: 'ALLOW_ALL',
        blockedDomains: ['youtube.com'],
        allowedDomains: ['developer.mozilla.org'],
      },
      createdAt: '2026-12-10T08:00:00.000Z',
    },
  ],
};

const SAMPLE_SCOPES: EnforcementScopeOption[] = [
  {
    id: 'scope-kit-a',
    name: 'Portable Kit A',
    networkSelector: '10.42.10.0/24',
    wifiSsid: 'KitA-Class',
  },
];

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
    policyProfileId: ACTIVE_PROFILE.id,
    policyProfileName: ACTIVE_PROFILE.name,
    admissionMode: 'MANUAL',
    classroomState: 'OPEN',
    sharingState: 'LIVE',
    networkState: 'VERIFIED',
    joinCode: 'K7Q-42M',
    joinCodeExpiresAt: '2026-12-25T10:00:00.000Z',
    createdAt: '2026-12-25T08:00:00.000Z',
    openedAt: '2026-12-25T08:02:00.000Z',
    endedAt: null,
    participants: [],
    ...overrides,
  };
}

function makeScopeStatus(
  overrides: Partial<ScopePolicyStatusResponse> = {},
): ScopePolicyStatusResponse {
  return {
    scopeId: 'scope-kit-a',
    scopeName: 'Portable Kit A',
    adapterType: 'ADGUARD_HOME',
    networkSelector: '10.42.10.0/24',
    uiStatus: 'VERIFIED',
    statusFlags: {
      desired: true,
      applying: false,
      verified: true,
      degraded: false,
      failed: false,
      restoring: false,
      restored: false,
      unresolved: false,
    },
    desired: {
      classroomSessionId: 'cls-1',
      policyProfileId: ACTIVE_PROFILE.id,
      policyProfileName: ACTIVE_PROFILE.name,
      policyVersionId: 'v-3',
      versionNumber: 3,
      originalConfiguration: null,
      ownedChanges: null,
    },
    lease: {
      id: 'lease-1',
      classroomSessionId: 'cls-1',
      scopeId: 'scope-kit-a',
      policyVersionId: 'v-3',
      leaseState: 'VERIFIED',
      expiresAt: '2026-12-25T11:00:00.000Z',
      createdAt: '2026-12-25T08:02:00.000Z',
      updatedAt: '2026-12-25T08:02:05.000Z',
    },
    latestOperation: {
      id: 'op-row-1',
      policyLeaseId: 'lease-1',
      operationId: 'op-apply-01',
      action: 'APPLY',
      requestedState: 'VERIFIED',
      acceptedState: 'APPLYING',
      observedState: 'VERIFIED',
      verifiedState: 'VERIFIED',
      resultState: 'COMPLETED',
      retryCount: 0,
      requestedAt: '2026-12-25T08:02:00.000Z',
      completedAt: '2026-12-25T08:02:05.000Z',
      verifiedAt: '2026-12-25T08:02:05.000Z',
      externalOperationReference: null,
    },
    verification: {
      readBack: {
        passed: true,
        protectionEnabled: true,
        filteringEnabled: true,
        missingOwnedChanges: [],
        remainingOwnedChanges: [],
        missingBaselineRules: [],
        missingBaselineServices: [],
        externalAdditions: [],
        checkedAt: '2026-12-25T08:02:05.000Z',
      },
      blockedDomainCheck: {
        domain: 'youtube.com',
        expected: 'BLOCKED',
        observed: 'BLOCKED',
        passed: true,
        answers: ['0.0.0.0'],
        checkedAt: '2026-12-25T08:02:05.000Z',
      },
      allowedExceptionCheck: {
        domain: 'developer.mozilla.org',
        expected: 'ALLOWED',
        observed: 'ALLOWED',
        passed: true,
        answers: ['104.16.0.1'],
        checkedAt: '2026-12-25T08:02:05.000Z',
      },
      restoreBaselineMatched: null,
      checkedAt: '2026-12-25T08:02:05.000Z',
    },
    ...overrides,
  };
}

const HEALTH_UP: EnforcementHealthResponse = {
  status: 'up',
  adapterType: 'ADGUARD_HOME',
  reachable: true,
  protectionEnabled: true,
  filteringEnabled: true,
  version: 'v0.107.55',
  checkedAt: '2026-12-25T08:02:05.000Z',
};

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function renderApp(initialEntry: string) {
  return render(
    <MemoryRouter initialEntries={[initialEntry]}>
      <AuthProvider>
        <AppRouter />
      </AuthProvider>
    </MemoryRouter>,
  );
}

describe('Restriction profiles & policy enforcement status UI (T16.65–T16.70, T16.93–T16.95)', () => {
  const fetchMock = vi.fn<typeof fetch>();

  beforeEach(() => {
    fetchMock.mockReset();
    vi.mocked(connectRealtime).mockReset();
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('lists, filters, and archives restriction profiles on /sys/profiles (T16.65)', async () => {
    let profiles = [ACTIVE_PROFILE, ARCHIVED_PROFILE];
    fetchMock.mockImplementation(async (input, init) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      if (url.endsWith('/auth/me')) {
        return jsonResponse({ ...SYS_USER, ...authMetadata() });
      }
      if (url.endsWith('/policy-profiles') && method === 'GET') {
        return jsonResponse(profiles);
      }
      if (
        url.endsWith(`/policy-profiles/${ACTIVE_PROFILE.id}/archive`) &&
        method === 'POST'
      ) {
        const archived: PolicyProfileRecord = {
          ...ACTIVE_PROFILE,
          status: 'INACTIVE',
          archived: true,
        };
        profiles = [archived, ARCHIVED_PROFILE];
        return jsonResponse(archived);
      }
      return jsonResponse({ message: 'Not found' }, 404);
    });

    const user = userEvent.setup();
    renderApp('/sys/profiles');

    expect(
      await screen.findByRole('heading', { name: 'Restriction profiles' }),
    ).toBeInTheDocument();
    expect(await screen.findByText('Programming Lab')).toBeInTheDocument();
    expect(screen.getByText('Legacy Exam Profile')).toBeInTheDocument();
    expect(
      screen.getByText('2 sites blocked · 1 exception'),
    ).toBeInTheDocument();

    // Filter to Archived only
    await user.click(screen.getByRole('button', { name: /Archived/i }));
    expect(screen.queryByText('Programming Lab')).not.toBeInTheDocument();
    expect(screen.getByText('Legacy Exam Profile')).toBeInTheDocument();

    // Back to All and archive Programming Lab via confirmation dialog
    await user.click(screen.getByRole('button', { name: /All/i }));
    const labRow = screen.getByText('Programming Lab').closest('tr');
    expect(labRow).not.toBeNull();
    await user.click(within(labRow!).getByRole('button', { name: 'Archive' }));

    const dialog = await screen.findByRole('dialog');
    expect(
      within(dialog).getByText('Archive Programming Lab?'),
    ).toBeInTheDocument();
    await user.click(
      within(dialog).getByRole('button', { name: 'Archive profile' }),
    );

    await waitFor(() => {
      expect(screen.getByRole('status')).toHaveTextContent(
        /Programming Lab archived/i,
      );
    });
  });

  it('validates invalid domains, protected local paths, and conflicts inline, and creates version 1 (T16.66–T16.69)', async () => {
    let createdPayload: unknown = null;
    const createdRecord: PolicyProfileRecord = {
      id: '33333333-3333-4333-8333-333333333333',
      name: 'Quiz Focus',
      description: 'Focused quiz rules',
      summary: 'Focused quiz rules',
      status: 'ACTIVE',
      archived: false,
      versionNumber: 1,
      latestVersion: {
        id: 'v-new-1',
        versionNumber: 1,
        content: {
          defaultMode: 'ALLOW_ALL',
          blockedDomains: ['example.com'],
          allowedDomains: ['docs.example.com'],
        },
        createdAt: '2026-12-25T09:00:00.000Z',
      },
      createdAt: '2026-12-25T09:00:00.000Z',
      updatedAt: '2026-12-25T09:00:00.000Z',
    };

    fetchMock.mockImplementation(async (input, init) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      if (url.endsWith('/auth/me')) {
        return jsonResponse({ ...SYS_USER, ...authMetadata() });
      }
      if (url.endsWith('/policy-profiles') && method === 'POST') {
        createdPayload = JSON.parse(String(init?.body ?? '{}'));
        return jsonResponse(createdRecord, 201);
      }
      if (
        url.endsWith(`/policy-profiles/${createdRecord.id}`) &&
        method === 'GET'
      ) {
        return jsonResponse({
          ...createdRecord,
          versions: [createdRecord.latestVersion],
        });
      }
      return jsonResponse({ message: 'Not found' }, 404);
    });

    const user = userEvent.setup();
    renderApp('/sys/profiles/new');

    const nameInput = await screen.findByLabelText('Profile name');
    await user.type(nameInput, 'Quiz Focus');
    await user.type(
      screen.getByLabelText(/Description/i),
      'Focused quiz rules',
    );

    const blockInput = screen.getByLabelText('Site to block');
    const blockSection = blockInput.closest('div')?.parentElement;
    expect(blockSection).not.toBeNull();
    const addBlockBtn = within(blockSection!).getByRole('button', {
      name: 'Add',
    });

    // Reject URL with scheme (T16.67, T16.69)
    await user.type(blockInput, 'https://bad site');
    await user.click(addBlockBtn);
    expect(screen.getByRole('alert')).toHaveTextContent(
      /plain website name like example\.com/i,
    );

    // Reject protected local host (BR13, T16.64, T16.69)
    await user.clear(blockInput);
    await user.type(blockInput, 'cast.lab3.local');
    await user.click(addBlockBtn);
    expect(screen.getByRole('alert')).toHaveTextContent(/cannot be blocked/i);

    // Add valid blocked parent domain
    await user.clear(blockInput);
    await user.type(blockInput, 'EXAMPLE.COM.');
    await user.click(addBlockBtn);
    expect(screen.getByText('example.com')).toBeInTheDocument();

    // Reject exact conflict in allowed list (T16.68, T16.69)
    const allowInput = screen.getByLabelText('Site to allow');
    const allowSection = allowInput.closest('div')?.parentElement;
    expect(allowSection).not.toBeNull();
    const addAllowBtn = within(allowSection!).getByRole('button', {
      name: 'Add',
    });

    await user.type(allowInput, 'example.com');
    await user.click(addAllowBtn);
    expect(screen.getByRole('alert')).toHaveTextContent(/other list/i);

    // Add narrower allowed subdomain exception (permitted under D07)
    await user.clear(allowInput);
    await user.type(allowInput, 'docs.example.com');
    await user.click(addAllowBtn);
    expect(screen.getByText('docs.example.com')).toBeInTheDocument();

    // Save as version 1
    await user.click(screen.getByRole('button', { name: 'Save as version 1' }));

    await waitFor(() => {
      expect(createdPayload).toEqual({
        name: 'Quiz Focus',
        description: 'Focused quiz rules',
        defaultMode: 'ALLOW_ALL',
        blockedDomains: ['example.com'],
        allowedDomains: ['docs.example.com'],
      });
    });

    expect(await screen.findByRole('status')).toHaveTextContent(
      /Saved as version 1\. Nothing changed on any network\./i,
    );
  });

  it('displays server INVALID_POLICY_RULES issues next to the affected rule on edit (T16.69)', async () => {
    fetchMock.mockImplementation(async (input, init) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      if (url.endsWith('/auth/me')) {
        return jsonResponse({ ...SYS_USER, ...authMetadata() });
      }
      if (
        url.endsWith(`/policy-profiles/${ACTIVE_PROFILE.id}`) &&
        method === 'GET'
      ) {
        return jsonResponse(ACTIVE_PROFILE_DETAIL);
      }
      if (
        url.endsWith(`/policy-profiles/${ACTIVE_PROFILE.id}`) &&
        method === 'PATCH'
      ) {
        return jsonResponse(
          {
            code: 'INVALID_POLICY_RULES',
            message:
              'Domain "youtube.com" conflicts with protected local service host',
            issues: [
              {
                code: 'PROTECTED_LOCAL_PATH',
                field: 'blockedDomains',
                value: 'youtube.com',
                normalizedValue: 'youtube.com',
                message:
                  'Domain "youtube.com" conflicts with configured protected host',
              },
            ],
          },
          400,
        );
      }
      return jsonResponse({ message: 'Not found' }, 404);
    });

    const user = userEvent.setup();
    renderApp(`/sys/profiles/${ACTIVE_PROFILE.id}`);

    const nameInput = await screen.findByLabelText('Profile name');
    expect(nameInput).toHaveValue('Programming Lab');
    expect(screen.getByText('v3')).toBeInTheDocument();
    expect(screen.getByText('v2')).toBeInTheDocument();

    await user.type(nameInput, ' Updated');
    await user.click(screen.getByRole('button', { name: 'Save as version 4' }));

    expect(
      await screen.findByText(
        'Domain "youtube.com" conflicts with configured protected host',
      ),
    ).toBeInTheDocument();
  });

  it('shows profile version and rule preview in CreateClassroomPage selector (T16.70)', async () => {
    fetchMock.mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith('/auth/me')) {
        return jsonResponse({ ...TEACHER_USER, ...authMetadata() });
      }
      if (url.endsWith('/sessions')) return jsonResponse([]);
      if (url.endsWith('/scopes')) return jsonResponse(SAMPLE_SCOPES);
      if (url.endsWith('/policy-profiles')) {
        return jsonResponse([ACTIVE_PROFILE]);
      }
      return jsonResponse({ message: 'Not found' }, 404);
    });

    const user = userEvent.setup();
    renderApp('/teacher/classes/new');

    const profileSelect = await screen.findByLabelText('Restriction profile');
    await screen.findByRole('option', { name: /Programming Lab/i });
    await user.selectOptions(profileSelect, ACTIVE_PROFILE.id);

    expect(screen.getByText('Allows unlisted sites')).toBeInTheDocument();
    expect(
      screen.getByText(/2 blocked: youtube\.com, facebook\.com/i),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/1 allowed: developer\.mozilla\.org/i),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('link', { name: 'See all restriction profiles' }),
    ).toHaveAttribute('href', '/teacher/restrictions');
  });

  it('shows verified status, failure warning, and safe retry reconciliation on /teacher/restrictions (T16.93, T16.94)', async () => {
    const classroom = makeClassroom();
    let currentStatus = makeScopeStatus({
      uiStatus: 'DEGRADED',
      statusFlags: {
        desired: true,
        applying: false,
        verified: false,
        degraded: true,
        failed: false,
        restoring: false,
        restored: false,
        unresolved: false,
      },
      verification: {
        readBack: {
          passed: true,
          protectionEnabled: true,
          filteringEnabled: true,
          missingOwnedChanges: [],
          remainingOwnedChanges: [],
          missingBaselineRules: [],
          missingBaselineServices: [],
          externalAdditions: [],
          checkedAt: '2026-12-25T08:21:00.000Z',
        },
        blockedDomainCheck: {
          domain: 'youtube.com',
          expected: 'BLOCKED',
          observed: 'ALLOWED',
          passed: false,
          answers: ['142.250.1.1'],
          checkedAt: '2026-12-25T08:21:00.000Z',
        },
        allowedExceptionCheck: {
          domain: 'developer.mozilla.org',
          expected: 'ALLOWED',
          observed: 'ALLOWED',
          passed: true,
          answers: ['104.16.0.1'],
          checkedAt: '2026-12-25T08:21:00.000Z',
        },
        restoreBaselineMatched: null,
        checkedAt: '2026-12-25T08:21:00.000Z',
      },
    });

    const reconciledOp: PolicyOperationStatusResponse = {
      scopeId: 'scope-kit-a',
      uiStatus: 'VERIFIED',
      statusFlags: makeScopeStatus().statusFlags,
      desired: makeScopeStatus().desired!,
      lease: makeScopeStatus().lease!,
      operation: {
        ...makeScopeStatus().latestOperation!,
        action: 'RECONCILE_APPLY',
        operationId: 'op-reconcile-01',
      },
      verification: makeScopeStatus().verification,
    };

    fetchMock.mockImplementation(async (input, init) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      if (url.endsWith('/auth/me')) {
        return jsonResponse({ ...TEACHER_USER, ...authMetadata() });
      }
      if (url.endsWith('/sessions')) return jsonResponse([classroom]);
      if (url.endsWith('/scopes')) return jsonResponse(SAMPLE_SCOPES);
      if (url.endsWith('/policy-profiles')) {
        return jsonResponse([ACTIVE_PROFILE]);
      }
      if (url.endsWith('/enforcement/health')) return jsonResponse(HEALTH_UP);
      if (url.endsWith('/scopes/scope-kit-a/status')) {
        return jsonResponse(currentStatus);
      }
      if (url.endsWith('/scopes/scope-kit-a/reconcile') && method === 'POST') {
        currentStatus = makeScopeStatus();
        return jsonResponse(reconciledOp);
      }
      return jsonResponse({ message: 'Not found' }, 404);
    });

    const user = userEvent.setup();
    renderApp('/teacher/restrictions');

    // Separate Class, Sharing, and Network chips + T16.94 failure warning
    expect(await screen.findByText('Check failed')).toBeInTheDocument();
    expect(screen.getByText('Class open')).toBeInTheDocument();
    expect(screen.getByText('Live')).toBeInTheDocument();
    expect(
      screen.getByText(
        'Restriction check failed — treat network as unrestricted',
      ),
    ).toBeInTheDocument();
    expect(screen.getByText('Opened')).toBeInTheDocument();
    expect(
      screen.getByText(/Retrying is safe and never applies rules twice/i),
    ).toBeInTheDocument();

    // Teacher read-only profiles card visible (T16.65)
    expect(
      screen.getByText('Profiles available for your classes'),
    ).toBeInTheDocument();
    expect(screen.getByText('Selected for this class')).toBeInTheDocument();

    // Retry check reconciles cleanly to Restrictions verified
    await user.click(screen.getByRole('button', { name: 'Retry check' }));
    expect(
      await screen.findByText('Restrictions verified'),
    ).toBeInTheDocument();
    expect(screen.getByText('Blocked')).toBeInTheDocument();
  });

  it('shows unresolved network restoration on ended classroom and recovers via safe Retry restore (T16.95)', async () => {
    const endedClass = makeClassroom({
      classroomState: 'ENDED',
      sharingState: 'STOPPED',
      networkState: 'RESTORE_FAILED',
      endedAt: '2026-12-25T09:30:00.000Z',
    });

    const unresolvedStatus = makeScopeStatus({
      uiStatus: 'UNRESOLVED',
      statusFlags: {
        desired: true,
        applying: false,
        verified: false,
        degraded: false,
        failed: true,
        restoring: false,
        restored: false,
        unresolved: true,
      },
      latestOperation: {
        ...makeScopeStatus().latestOperation!,
        action: 'RESTORE',
        resultState: 'UNRESOLVED',
      },
      verification: {
        readBack: {
          passed: false,
          protectionEnabled: true,
          filteringEnabled: true,
          missingOwnedChanges: [],
          remainingOwnedChanges: [
            { kind: 'USER_RULE', value: '||youtube.com^', applied: true },
          ],
          missingBaselineRules: [],
          missingBaselineServices: [],
          externalAdditions: [],
          checkedAt: '2026-12-25T09:30:05.000Z',
        },
        blockedDomainCheck: null,
        allowedExceptionCheck: null,
        restoreBaselineMatched: false,
        checkedAt: '2026-12-25T09:30:05.000Z',
      },
    });

    const restoredOp: PolicyOperationStatusResponse = {
      scopeId: 'scope-kit-a',
      uiStatus: 'RESTORED',
      statusFlags: {
        desired: false,
        applying: false,
        verified: false,
        degraded: false,
        failed: false,
        restoring: false,
        restored: true,
        unresolved: false,
      },
      desired: makeScopeStatus().desired!,
      lease: { ...makeScopeStatus().lease!, leaseState: 'RESTORED' },
      operation: {
        ...makeScopeStatus().latestOperation!,
        action: 'RESTORE',
        resultState: 'COMPLETED',
      },
      verification: {
        readBack: {
          passed: true,
          protectionEnabled: true,
          filteringEnabled: true,
          missingOwnedChanges: [],
          remainingOwnedChanges: [],
          missingBaselineRules: [],
          missingBaselineServices: [],
          externalAdditions: [],
          checkedAt: '2026-12-25T09:31:00.000Z',
        },
        blockedDomainCheck: null,
        allowedExceptionCheck: null,
        restoreBaselineMatched: true,
        checkedAt: '2026-12-25T09:31:00.000Z',
      },
    };

    fetchMock.mockImplementation(async (input, init) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      if (url.endsWith('/auth/me')) {
        return jsonResponse({ ...TEACHER_USER, ...authMetadata() });
      }
      if (url.endsWith('/sessions')) return jsonResponse([endedClass]);
      if (url.endsWith('/scopes')) return jsonResponse(SAMPLE_SCOPES);
      if (url.endsWith('/policy-profiles')) {
        return jsonResponse([ACTIVE_PROFILE]);
      }
      if (url.endsWith('/scopes/scope-kit-a/status')) {
        return jsonResponse(unresolvedStatus);
      }
      if (url.endsWith('/scopes/scope-kit-a/restore') && method === 'POST') {
        return jsonResponse(restoredOp);
      }
      return jsonResponse({ message: 'Not found' }, 404);
    });

    const user = userEvent.setup();
    renderApp('/teacher/classes/cls-1');

    // Class ended & Restore failed shown separately (BR11, BR12)
    expect(await screen.findAllByText('Class ended')).not.toHaveLength(0);
    expect(
      screen.getAllByText('Restore failed (keeps retrying)').length,
    ).toBeGreaterThan(0);
    expect(await screen.findByText('Not confirmed')).toBeInTheDocument();

    // Retry restore succeeds and shows verified baseline restoration
    await user.click(screen.getByRole('button', { name: 'Retry restore' }));

    await waitFor(() => {
      expect(screen.getAllByText('Restored · verified').length).toBeGreaterThan(
        0,
      );
    });
    expect(screen.getByText('Matched')).toBeInTheDocument();
  });
});
