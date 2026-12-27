import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { PrismaService } from '../../common/database/prisma.service';
import { RestrictionProfilesService } from './restriction-profiles.service';

const NOW = new Date('2026-12-21T10:00:00.000Z');
const PROFILE_ID = '11111111-1111-4111-8111-111111111111';
const ACTOR_ID = '22222222-2222-4222-8222-222222222222';
const VERSION_1_ID = '33333333-3333-4333-8333-333333333333';
const VERSION_2_ID = '44444444-4444-4444-8444-444444444444';

function makeConfig(values: Record<string, string | undefined> = {}) {
  return {
    get: jest.fn((key: string) => values[key]),
  } as unknown as ConfigService;
}

function makeDbMock() {
  const tx = {
    $queryRaw: jest.fn(),
    enforcementScope: { count: jest.fn().mockResolvedValue(1) },
    policyProfile: {
      create: jest.fn(),
      update: jest.fn(),
      count: jest.fn().mockResolvedValue(1),
    },
    policyVersion: {
      create: jest.fn(),
      findFirst: jest.fn(),
    },
    auditEvent: {
      create: jest.fn(),
    },
  };

  const db = {
    policyProfile: {
      findMany: jest.fn(),
      findFirst: jest.fn(),
    },
    $transaction: jest.fn((fn: (client: typeof tx) => unknown) =>
      Promise.resolve(fn(tx)),
    ),
  };

  return { db, tx };
}

describe('RestrictionProfilesService', () => {
  it('creates an ACTIVE profile with normalized version 1 and an audit event', async () => {
    const { db, tx } = makeDbMock();
    tx.policyProfile.create.mockResolvedValue({
      id: PROFILE_ID,
      name: 'Exam Mode',
      description: 'Block media and AI tools',
      status: 'ACTIVE',
      createdAt: NOW,
      updatedAt: NOW,
    });
    tx.policyVersion.create.mockResolvedValue({
      id: VERSION_1_ID,
      versionNumber: 1,
      content: {
        defaultMode: 'ALLOW_ALL',
        blockedDomains: ['chatgpt.com', 'youtube.com'],
        allowedDomains: ['docs.youtube.com'],
      },
      createdAt: NOW,
    });
    tx.auditEvent.create.mockResolvedValue({});

    const service = new RestrictionProfilesService(
      db as unknown as PrismaService,
      makeConfig({
        WEB_ORIGIN: 'http://cast.school.edu:5173',
        LIVEKIT_URL: 'ws://livekit.school.edu:7880',
      }),
    );

    const created = await service.create({
      actorUserId: ACTOR_ID,
      input: {
        scopeIds: [PROFILE_ID],
        name: '  Exam Mode  ',
        description: '  Block media and AI tools  ',
        blockedDomains: ['  YouTube.COM. ', 'chatgpt.com', 'youtube.com'],
        allowedDomains: ['DOCS.YOUTUBE.COM'],
      },
      now: NOW,
    });

    expect(created).toEqual({
      id: PROFILE_ID,
      name: 'Exam Mode',
      description: 'Block media and AI tools',
      summary: 'Block media and AI tools',
      status: 'ACTIVE',
      archived: false,
      versionNumber: 1,
      latestVersion: {
        id: VERSION_1_ID,
        versionNumber: 1,
        content: {
          defaultMode: 'ALLOW_ALL',
          blockedDomains: ['chatgpt.com', 'youtube.com'],
          allowedDomains: ['docs.youtube.com'],
        },
        createdAt: NOW.toISOString(),
      },
      createdAt: NOW.toISOString(),
      updatedAt: NOW.toISOString(),
    });
    expect(tx.policyVersion.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: {
          profileId: PROFILE_ID,
          versionNumber: 1,
          content: {
            defaultMode: 'ALLOW_ALL',
            blockedDomains: ['chatgpt.com', 'youtube.com'],
            allowedDomains: ['docs.youtube.com'],
          },
        },
      }),
    );
    expect(tx.auditEvent.create).toHaveBeenCalledWith({
      data: {
        actorKind: 'USER',
        actorUserId: ACTOR_ID,
        action: 'CREATE_POLICY_PROFILE',
        outcome: 'CONFIRMED',
        occurredAt: NOW,
      },
    });
  });

  it('rejects invalid, conflicting, or protected rules before opening a transaction', async () => {
    const { db } = makeDbMock();
    const service = new RestrictionProfilesService(
      db as unknown as PrismaService,
      makeConfig({
        WEB_ORIGIN: 'http://cast.school.edu:5173',
        LIVEKIT_URL: 'ws://livekit.school.edu:7880',
      }),
    );

    const thrown = await service
      .create({
        actorUserId: ACTOR_ID,
        input: {
          scopeIds: [PROFILE_ID],
          name: 'Broken Profile',
          blockedDomains: [
            'https://youtube.com/watch',
            'localhost',
            'cast.school.edu',
            'reddit.com',
          ],
          allowedDomains: ['reddit.com'],
        },
        now: NOW,
      })
      .catch((err: unknown) => err);

    expect(thrown).toBeInstanceOf(BadRequestException);
    const body = (thrown as BadRequestException).getResponse() as {
      code: string;
      issues: { code: string; normalizedValue?: string }[];
    };
    expect(body.code).toBe('INVALID_POLICY_RULES');
    expect(body.issues.map((i) => i.code)).toEqual(
      expect.arrayContaining([
        'INVALID_DOMAIN',
        'PROTECTED_LOCAL_PATH',
        'CONFLICTING_RULE',
      ]),
    );
    expect(
      body.issues.some(
        (i) =>
          i.code === 'PROTECTED_LOCAL_PATH' &&
          i.normalizedValue === 'cast.school.edu',
      ),
    ).toBe(true);
    expect(db.$transaction).not.toHaveBeenCalled();
  });

  it('lists only ACTIVE profiles for teachers even if statusFilter is INACTIVE', async () => {
    const { db } = makeDbMock();
    db.policyProfile.findMany.mockResolvedValue([
      {
        id: PROFILE_ID,
        name: 'Exam Mode',
        description: null,
        status: 'ACTIVE',
        createdAt: NOW,
        updatedAt: NOW,
        versions: [
          {
            id: VERSION_1_ID,
            versionNumber: 1,
            content: {
              defaultMode: 'ALLOW_ALL',
              blockedDomains: ['youtube.com'],
              allowedDomains: [],
            },
            createdAt: NOW,
          },
        ],
      },
    ]);

    const service = new RestrictionProfilesService(
      db as unknown as PrismaService,
      makeConfig(),
    );

    const rows = await service.listForStaff({
      userId: ACTOR_ID,
      roles: ['TCH'],
      statusFilter: 'INACTIVE',
    });

    expect(db.policyProfile.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          OR: [
            expect.objectContaining({
              status: 'ACTIVE',
              versions: {
                some: {
                  approvals: {
                    some: {
                      scopeId: undefined,
                      assignment: {
                        scope: {
                          status: 'ACTIVE',
                          grants: {
                            some: { userId: ACTOR_ID, revokedAt: null },
                          },
                        },
                      },
                    },
                  },
                },
              },
            }),
          ],
        },
      }),
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      id: PROFILE_ID,
      status: 'ACTIVE',
      archived: false,
      summary: '',
      versionNumber: 1,
    });
  });

  it('lists active and archived profiles for SYS/NET and honors statusFilter', async () => {
    const { db } = makeDbMock();
    db.policyProfile.findMany.mockResolvedValue([]);
    const service = new RestrictionProfilesService(
      db as unknown as PrismaService,
      makeConfig(),
    );

    await service.listForStaff({ userId: ACTOR_ID, roles: ['SYS'] });
    expect(db.policyProfile.findMany).toHaveBeenLastCalledWith(
      expect.objectContaining({
        where: {
          OR: [
            {
              scopes: {
                some: {},
                every: {
                  scope: {
                    status: 'ACTIVE',
                    grants: { some: { userId: ACTOR_ID, revokedAt: null } },
                  },
                },
              },
            },
          ],
        },
      }),
    );

    await service.listForStaff({
      userId: ACTOR_ID,
      roles: ['NET'],
      statusFilter: 'INACTIVE',
    });
    expect(db.policyProfile.findMany).toHaveBeenLastCalledWith(
      expect.objectContaining({
        where: {
          status: 'INACTIVE',
          OR: [
            {
              scopes: {
                some: {
                  scope: {
                    status: 'ACTIVE',
                    grants: { some: { userId: ACTOR_ID, revokedAt: null } },
                  },
                },
              },
            },
          ],
        },
      }),
    );
  });

  it('hides archived profiles from teachers on getById while returning history to SYS/NET', async () => {
    const { db } = makeDbMock();
    db.policyProfile.findFirst.mockResolvedValueOnce(null).mockResolvedValue({
      id: PROFILE_ID,
      name: 'Old Exam Profile',
      description: 'Archived',
      status: 'INACTIVE',
      createdAt: NOW,
      updatedAt: NOW,
      versions: [
        {
          id: VERSION_2_ID,
          versionNumber: 2,
          content: {
            defaultMode: 'ALLOW_ALL',
            blockedDomains: ['tiktok.com'],
            allowedDomains: [],
          },
          createdAt: NOW,
        },
        {
          id: VERSION_1_ID,
          versionNumber: 1,
          content: {
            defaultMode: 'ALLOW_ALL',
            blockedDomains: ['youtube.com'],
            allowedDomains: [],
          },
          createdAt: NOW,
        },
      ],
    });

    const service = new RestrictionProfilesService(
      db as unknown as PrismaService,
      makeConfig(),
    );

    await expect(
      service.getById({ id: PROFILE_ID, userId: ACTOR_ID, roles: ['TCH'] }),
    ).rejects.toBeInstanceOf(NotFoundException);

    const detail = await service.getById({
      id: PROFILE_ID,
      userId: ACTOR_ID,
      roles: ['SYS'],
    });
    expect(detail.archived).toBe(true);
    expect(detail.versionNumber).toBe(2);
    expect(detail.versions.map((v) => v.versionNumber)).toEqual([2, 1]);
  });

  it('edits an active profile by inserting a new immutable version without mutating previous versions', async () => {
    const { db, tx } = makeDbMock();
    tx.$queryRaw.mockResolvedValue([
      {
        id: PROFILE_ID,
        name: 'Exam Mode',
        description: 'v1',
        status: 'ACTIVE',
      },
    ]);
    tx.policyVersion.findFirst.mockResolvedValue({
      id: VERSION_1_ID,
      versionNumber: 1,
      content: {
        defaultMode: 'ALLOW_ALL',
        blockedDomains: ['youtube.com'],
        allowedDomains: ['edu.youtube.com'],
      },
      createdAt: NOW,
    });
    tx.policyProfile.update.mockResolvedValue({
      id: PROFILE_ID,
      name: 'Exam Mode',
      description: 'Updated description',
      status: 'ACTIVE',
      createdAt: NOW,
      updatedAt: NOW,
    });
    tx.policyVersion.create.mockResolvedValue({
      id: VERSION_2_ID,
      versionNumber: 2,
      content: {
        defaultMode: 'ALLOW_ALL',
        blockedDomains: ['tiktok.com', 'youtube.com'],
        allowedDomains: ['edu.youtube.com'],
      },
      createdAt: NOW,
    });
    tx.auditEvent.create.mockResolvedValue({});

    const service = new RestrictionProfilesService(
      db as unknown as PrismaService,
      makeConfig(),
    );

    const updated = await service.update({
      id: PROFILE_ID,
      actorUserId: ACTOR_ID,
      input: {
        description: 'Updated description',
        blockedDomains: ['youtube.com', 'TikTok.com'],
      },
      now: NOW,
    });

    expect(updated.versionNumber).toBe(2);
    expect(updated.latestVersion.id).toBe(VERSION_2_ID);
    expect(updated.latestVersion.content.allowedDomains).toEqual([
      'edu.youtube.com',
    ]);
    expect(tx.policyVersion.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: {
          profileId: PROFILE_ID,
          versionNumber: 2,
          content: {
            defaultMode: 'ALLOW_ALL',
            blockedDomains: ['tiktok.com', 'youtube.com'],
            allowedDomains: ['edu.youtube.com'],
          },
        },
      }),
    );
    expect(tx.auditEvent.create).toHaveBeenCalledWith({
      data: {
        actorKind: 'USER',
        actorUserId: ACTOR_ID,
        action: 'UPDATE_POLICY_PROFILE',
        outcome: 'CONFIRMED',
        occurredAt: NOW,
      },
    });
  });

  it('rejects editing a missing or archived profile and rejects invalid updated rules', async () => {
    const { db, tx } = makeDbMock();
    const service = new RestrictionProfilesService(
      db as unknown as PrismaService,
      makeConfig(),
    );

    tx.$queryRaw.mockResolvedValueOnce([]);
    await expect(
      service.update({
        id: PROFILE_ID,
        actorUserId: ACTOR_ID,
        input: { name: 'Renamed' },
      }),
    ).rejects.toBeInstanceOf(NotFoundException);

    tx.$queryRaw.mockResolvedValueOnce([
      { id: PROFILE_ID, name: 'Old', description: null, status: 'INACTIVE' },
    ]);
    await expect(
      service.update({
        id: PROFILE_ID,
        actorUserId: ACTOR_ID,
        input: { name: 'Renamed' },
      }),
    ).rejects.toBeInstanceOf(ConflictException);

    tx.$queryRaw.mockResolvedValueOnce([
      { id: PROFILE_ID, name: 'Exam', description: null, status: 'ACTIVE' },
    ]);
    tx.policyVersion.findFirst.mockResolvedValueOnce({
      id: VERSION_1_ID,
      versionNumber: 1,
      content: {
        defaultMode: 'ALLOW_ALL',
        blockedDomains: ['youtube.com'],
        allowedDomains: [],
      },
      createdAt: NOW,
    });
    await expect(
      service.update({
        id: PROFILE_ID,
        actorUserId: ACTOR_ID,
        input: { allowedDomains: ['youtube.com'] },
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(tx.policyVersion.create).not.toHaveBeenCalled();
  });

  it('archives an active profile by setting status INACTIVE and rejects double archive', async () => {
    const { db, tx } = makeDbMock();
    tx.$queryRaw.mockResolvedValueOnce([{ id: PROFILE_ID, status: 'ACTIVE' }]);
    tx.policyProfile.update.mockResolvedValueOnce({
      id: PROFILE_ID,
      name: 'Exam Mode',
      description: null,
      status: 'INACTIVE',
      createdAt: NOW,
      updatedAt: NOW,
      versions: [
        {
          id: VERSION_1_ID,
          versionNumber: 1,
          content: {
            defaultMode: 'ALLOW_ALL',
            blockedDomains: ['youtube.com'],
            allowedDomains: [],
          },
          createdAt: NOW,
        },
      ],
    });
    tx.auditEvent.create.mockResolvedValueOnce({});

    const service = new RestrictionProfilesService(
      db as unknown as PrismaService,
      makeConfig(),
    );

    const archived = await service.archive({
      id: PROFILE_ID,
      actorUserId: ACTOR_ID,
      now: NOW,
    });
    expect(archived.status).toBe('INACTIVE');
    expect(archived.archived).toBe(true);
    expect(tx.policyProfile.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: PROFILE_ID },
        data: { status: 'INACTIVE' },
      }),
    );
    expect(tx.auditEvent.create).toHaveBeenCalledWith({
      data: {
        actorKind: 'USER',
        actorUserId: ACTOR_ID,
        action: 'ARCHIVE_POLICY_PROFILE',
        outcome: 'CONFIRMED',
        occurredAt: NOW,
      },
    });

    tx.$queryRaw.mockResolvedValueOnce([
      { id: PROFILE_ID, status: 'INACTIVE' },
    ]);
    await expect(
      service.archive({ id: PROFILE_ID, actorUserId: ACTOR_ID, now: NOW }),
    ).rejects.toBeInstanceOf(ConflictException);
  });
});
