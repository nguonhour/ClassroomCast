import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { hash } from '@node-rs/argon2';
import request from 'supertest';
import type { App } from 'supertest/types';
import type {
  PolicyProfileDetailResponse,
  PolicyProfileRecord,
  PolicyProfileValidationErrorResponse,
} from '@classroomcast/shared';
import { AppModule } from '../../../src/app.module';
import { PrismaService } from '../../../src/common/database/prisma.service';
import { JoinCodeService } from '../../../src/modules/classroom/join-code.service';
import { ClassroomFixtures } from '../../fixtures/classroom-fixtures';

describe('Restriction profile APIs and rule validation (T16.57–T16.62, T16.64, T16.71)', () => {
  let app: INestApplication<App>;
  let db: PrismaService;
  let fixtures: ClassroomFixtures;
  let webOrigin: string;
  let livekitUrl: string;
  let sysCookie: string;
  let netCookie: string;
  let tchCookie: string;
  let scopeId: string;
  let tchUserId: string;

  const userIds: string[] = [];
  const profileIds: string[] = [];
  const leaseIds: string[] = [];
  const http = () => request(app.getHttpServer());

  async function createSignedInUser(roleCode: 'SYS' | 'NET' | 'TCH') {
    const id = await fixtures.createTeacher();
    userIds.push(id);
    const password = randomUUID();
    const user = await db.user.update({
      where: { id },
      data: { passwordHash: await hash(password) },
    });
    if (!user.username) throw new Error('Fixture user requires a username');
    const role = await db.role.upsert({
      where: { code: roleCode },
      update: {},
      create: { code: roleCode, name: roleCode, status: 'ACTIVE' },
    });
    await db.userRole.create({
      data: { userId: id, roleId: role.id, assignedBy: id },
    });
    const res = await http()
      .post('/api/auth/login')
      .set('Origin', webOrigin)
      .send({ username: user.username, password })
      .expect(200);
    const cookie = res
      .get('Set-Cookie')!
      .find((entry) => entry.startsWith('staff_access='))!
      .split(';')[0];
    return { id, cookie };
  }

  beforeAll(async () => {
    const mod = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = mod.createNestApplication();
    app.setGlobalPrefix('api');
    await app.init();

    db = app.get(PrismaService);
    const config = app.get(ConfigService);
    webOrigin = config.getOrThrow<string>('WEB_ORIGIN');
    livekitUrl = config.get<string>('LIVEKIT_URL') ?? 'http://localhost:7880';
    fixtures = new ClassroomFixtures(db, app.get(JoinCodeService));

    const sys = await createSignedInUser('SYS');
    const net = await createSignedInUser('NET');
    const tch = await createSignedInUser('TCH');
    sysCookie = sys.cookie;
    netCookie = net.cookie;
    tchUserId = tch.id;
    tchCookie = tch.cookie;
    scopeId = await fixtures.createScope();
    await db.userScopeGrant.createMany({
      data: [sys.id, net.id, tch.id].map((userId) => ({
        scopeId,
        userId,
        grantedBy: sys.id,
      })),
    });
  });

  afterAll(async () => {
    try {
      if (db) {
        await db.auditEvent.deleteMany({
          where: { actorUserId: { in: userIds } },
        });
        if (leaseIds.length > 0) {
          await db.policyOperation.deleteMany({
            where: { policyLeaseId: { in: leaseIds } },
          });
          await db.policyLease.deleteMany({
            where: { id: { in: leaseIds } },
          });
        }
        await db.userScopeGrant.deleteMany({
          where: { userId: { in: userIds } },
        });
        await db.authSessionToken.deleteMany({
          where: { authSession: { userId: { in: userIds } } },
        });
        await db.authSession.deleteMany({
          where: { userId: { in: userIds } },
        });
        await db.userRole.deleteMany({
          where: { userId: { in: userIds } },
        });
        await db.policyVersionApproval.deleteMany({
          where: { profileId: { in: profileIds } },
        });
        await db.policyProfileScope.deleteMany({
          where: { profileId: { in: profileIds } },
        });
        await fixtures.cleanup();
        if (profileIds.length > 0) {
          await db.policyVersion.deleteMany({
            where: { profileId: { in: profileIds } },
          });
          await db.policyProfile.deleteMany({
            where: { id: { in: profileIds } },
          });
        }
      }
    } finally {
      await app?.close();
    }
  });

  it('rejects unauthenticated, missing-origin, and teacher write attempts', async () => {
    await http().get('/api/policy-profiles').expect(401);

    await http()
      .post('/api/policy-profiles')
      .set('Cookie', sysCookie)
      .send({ name: 'Missing Origin', blockedDomains: ['youtube.com'] })
      .expect(403);

    await http()
      .post('/api/policy-profiles')
      .set('Origin', webOrigin)
      .set('Cookie', tchCookie)
      .send({ name: 'Teacher Attempt', blockedDomains: ['youtube.com'] })
      .expect(403);
  });

  it('rejects invalid domains, conflicting rules, and protected local paths without persisting rows (T16.61, T16.62, T16.64, T16.71)', async () => {
    const invalidCases: {
      name: string;
      blockedDomains: string[];
      allowedDomains?: string[];
      expectedCode:
        'INVALID_DOMAIN' | 'CONFLICTING_RULE' | 'PROTECTED_LOCAL_PATH';
    }[] = [
      {
        name: 'URL instead of hostname',
        blockedDomains: ['https://youtube.com/watch?v=1'],
        expectedCode: 'INVALID_DOMAIN',
      },
      {
        name: 'Wildcard syntax',
        blockedDomains: ['*.youtube.com'],
        expectedCode: 'INVALID_DOMAIN',
      },
      {
        name: 'IP address',
        blockedDomains: ['192.168.1.1'],
        expectedCode: 'INVALID_DOMAIN',
      },
      {
        name: 'Double dots',
        blockedDomains: ['bad..example.com'],
        expectedCode: 'INVALID_DOMAIN',
      },
      {
        name: 'Exact conflict',
        blockedDomains: ['YouTube.COM.'],
        allowedDomains: ['youtube.com'],
        expectedCode: 'CONFLICTING_RULE',
      },
      {
        name: 'Child blocked under allowed parent',
        blockedDomains: ['video.khanacademy.org'],
        allowedDomains: ['khanacademy.org'],
        expectedCode: 'CONFLICTING_RULE',
      },
      {
        name: 'Protected localhost',
        blockedDomains: ['localhost'],
        expectedCode: 'PROTECTED_LOCAL_PATH',
      },
      {
        name: 'Protected .local suffix',
        blockedDomains: ['cast.kit-a.local'],
        expectedCode: 'PROTECTED_LOCAL_PATH',
      },
      {
        name: 'Protected .lan suffix',
        blockedDomains: ['router.lan'],
        expectedCode: 'PROTECTED_LOCAL_PATH',
      },
    ];

    const runtimeHost = new URL(webOrigin).hostname.toLowerCase();
    if (runtimeHost && !/^\d+\.\d+\.\d+\.\d+$/.test(runtimeHost)) {
      invalidCases.push({
        name: 'Protected runtime WEB_ORIGIN host',
        blockedDomains: [runtimeHost],
        expectedCode: 'PROTECTED_LOCAL_PATH',
      });
    }
    const livekitHost = new URL(livekitUrl).hostname.toLowerCase();
    if (
      livekitHost &&
      livekitHost !== runtimeHost &&
      !/^\d+\.\d+\.\d+\.\d+$/.test(livekitHost)
    ) {
      invalidCases.push({
        name: 'Protected runtime LIVEKIT_URL host',
        blockedDomains: [livekitHost],
        expectedCode: 'PROTECTED_LOCAL_PATH',
      });
    }

    for (const testCase of invalidCases) {
      const res = await http()
        .post('/api/policy-profiles')
        .set('Origin', webOrigin)
        .set('Cookie', sysCookie)
        .send({
          scopeIds: [scopeId],
          name: testCase.name,
          blockedDomains: testCase.blockedDomains,
          allowedDomains: testCase.allowedDomains ?? [],
        })
        .expect(400);

      const body = res.body as PolicyProfileValidationErrorResponse;
      expect(body.code).toBe('INVALID_POLICY_RULES');
      expect(body.issues.some((i) => i.code === testCase.expectedCode)).toBe(
        true,
      );
    }

    // Only the names tried here: other test files add profiles meanwhile.
    expect(
      await db.policyProfile.count({
        where: { name: { in: invalidCases.map((testCase) => testCase.name) } },
      }),
    ).toBe(0);
  });

  it('creates v1, edits to immutable v2 without mutating active PolicyLease v1, and archives while preserving history (T16.57–T16.60)', async () => {
    const createRes = await http()
      .post('/api/policy-profiles')
      .set('Origin', webOrigin)
      .set('Cookie', sysCookie)
      .send({
        scopeIds: [scopeId],
        name: `Exam Restriction ${randomUUID().slice(0, 8)}`,
        description: 'Block social media and AI sites',
        blockedDomains: ['  YouTube.COM. ', 'chatgpt.com', 'youtube.com'],
        allowedDomains: ['docs.youtube.com'],
      })
      .expect(201);

    const created = createRes.body as PolicyProfileRecord;
    profileIds.push(created.id);

    expect(created).toMatchObject({
      status: 'ACTIVE',
      archived: false,
      versionNumber: 1,
      summary: 'Block social media and AI sites',
      latestVersion: {
        versionNumber: 1,
        content: {
          defaultMode: 'ALLOW_ALL',
          blockedDomains: ['chatgpt.com', 'youtube.com'],
          allowedDomains: ['docs.youtube.com'],
        },
      },
    });

    // Attach an active PolicyLease pinned to version 1 so we verify edit does
    // not overwrite or mutate the active lease's applied PolicyVersion.
    await http()
      .get(`/api/policy-profiles/${created.id}`)
      .set('Cookie', tchCookie)
      .expect(404);
    const otherScopeId = await fixtures.createScope();
    await http()
      .post(
        `/api/policy-profiles/${created.id}/scopes/${otherScopeId}/versions/${created.latestVersion.id}/approve`,
      )
      .set('Origin', webOrigin)
      .set('Cookie', netCookie)
      .expect(404);
    const approveUrl = `/api/policy-profiles/${created.id}/scopes/${scopeId}/versions/${created.latestVersion.id}/approve`;
    await http()
      .post(approveUrl)
      .set('Origin', webOrigin)
      .set('Cookie', sysCookie)
      .expect(403);
    await http()
      .post(approveUrl)
      .set('Origin', webOrigin)
      .set('Cookie', netCookie)
      .expect(204);
    const session = await fixtures.createClassroom({
      teacherId: tchUserId,
      issuedAt: new Date(),
      scopeId,
      state: 'OPEN',
    });
    await db.classroomSession.update({
      where: { id: session.id },
      data: { policyProfileId: created.id },
    });
    const lease = await db.policyLease.create({
      data: {
        classroomSessionId: session.id,
        scopeId,
        policyVersionId: created.latestVersion.id,
        leaseState: 'APPLIED',
        expiresAt: new Date(Date.now() + 60 * 60 * 1000),
      },
    });
    leaseIds.push(lease.id);

    // Edit as SYS admin: creates immutable v2.
    const updateRes = await http()
      .patch(`/api/policy-profiles/${created.id}`)
      .set('Origin', webOrigin)
      .set('Cookie', sysCookie)
      .send({
        description: 'Updated for finals',
        blockedDomains: ['chatgpt.com', 'tiktok.com', 'youtube.com'],
      })
      .expect(200);

    const updated = updateRes.body as PolicyProfileRecord;
    expect(updated.versionNumber).toBe(2);
    expect(updated.latestVersion.id).not.toBe(created.latestVersion.id);
    expect(updated.latestVersion.content).toEqual({
      defaultMode: 'ALLOW_ALL',
      blockedDomains: ['chatgpt.com', 'tiktok.com', 'youtube.com'],
      allowedDomains: ['docs.youtube.com'],
    });

    // Active PolicyLease still references immutable v1 with unchanged content.
    const persistedLease = await db.policyLease.findUniqueOrThrow({
      where: { id: lease.id },
      include: { policyVersion: true },
    });
    expect(persistedLease.policyVersionId).toBe(created.latestVersion.id);
    expect(persistedLease.policyVersion.versionNumber).toBe(1);
    expect(persistedLease.policyVersion.content).toEqual({
      defaultMode: 'ALLOW_ALL',
      blockedDomains: ['chatgpt.com', 'youtube.com'],
      allowedDomains: ['docs.youtube.com'],
    });

    // Teacher cannot edit or archive.
    await http()
      .patch(`/api/policy-profiles/${created.id}`)
      .set('Origin', webOrigin)
      .set('Cookie', tchCookie)
      .send({ name: 'Hijack' })
      .expect(403);
    await http()
      .post(`/api/policy-profiles/${created.id}/archive`)
      .set('Origin', webOrigin)
      .set('Cookie', tchCookie)
      .expect(403);

    // Teacher sees the active profile in GET /api/policy-profiles.
    const teacherListBefore = (
      await http()
        .get('/api/policy-profiles')
        .set('Cookie', tchCookie)
        .expect(200)
    ).body as PolicyProfileRecord[];
    expect(
      teacherListBefore.find((p) => p.id === created.id)?.versionNumber,
    ).toBe(1);

    // Archive as SYS admin.
    const archiveRes = await http()
      .post(`/api/policy-profiles/${created.id}/archive`)
      .set('Origin', webOrigin)
      .set('Cookie', sysCookie)
      .expect(200);
    const archived = archiveRes.body as PolicyProfileRecord;
    expect(archived.status).toBe('INACTIVE');
    expect(archived.archived).toBe(true);

    // Archiving again or editing an archived profile returns 409.
    await http()
      .post(`/api/policy-profiles/${created.id}/archive`)
      .set('Origin', webOrigin)
      .set('Cookie', sysCookie)
      .expect(409);
    await http()
      .patch(`/api/policy-profiles/${created.id}`)
      .set('Origin', webOrigin)
      .set('Cookie', sysCookie)
      .send({ name: 'Cannot Edit Archived' })
      .expect(409);

    // Teacher no longer sees archived profile in list or detail and cannot
    // select it when creating a new classroom.
    const teacherListAfter = (
      await http()
        .get('/api/policy-profiles')
        .set('Cookie', tchCookie)
        .expect(200)
    ).body as PolicyProfileRecord[];
    expect(teacherListAfter.some((p) => p.id === created.id)).toBe(false);

    await http()
      .get(`/api/policy-profiles/${created.id}`)
      .set('Cookie', tchCookie)
      .expect(404);

    await http()
      .post('/api/sessions')
      .set('Origin', webOrigin)
      .set('Cookie', tchCookie)
      .send({
        title: 'New Class With Archived Profile',
        capacity: 30,
        admissionMode: 'AUTO',
        scopeId,
        policyProfileId: created.id,
      })
      .expect(400);

    // SYS/NET still see archived profile and its full immutable version history.
    const adminList = (
      await http()
        .get('/api/policy-profiles?status=INACTIVE')
        .set('Cookie', sysCookie)
        .expect(200)
    ).body as PolicyProfileRecord[];
    expect(adminList.some((p) => p.id === created.id && p.archived)).toBe(true);

    const detail = (
      await http()
        .get(`/api/policy-profiles/${created.id}`)
        .set('Cookie', netCookie)
        .expect(200)
    ).body as PolicyProfileDetailResponse;
    expect(detail.archived).toBe(true);
    expect(detail.versions.map((v) => v.versionNumber)).toEqual([2, 1]);

    // Historical lease & audit events remain intact (D24).
    const persistedLeaseAfterArchive = await db.policyLease.findUnique({
      where: { id: lease.id },
    });
    expect(persistedLeaseAfterArchive?.policyVersionId).toBe(
      created.latestVersion.id,
    );

    const audits = await db.auditEvent.findMany({
      where: {
        actorUserId: { in: userIds },
        action: {
          in: [
            'CREATE_POLICY_PROFILE',
            'UPDATE_POLICY_PROFILE',
            'ARCHIVE_POLICY_PROFILE',
          ],
        },
      },
    });
    expect(audits.map((a) => a.action).sort()).toEqual([
      'ARCHIVE_POLICY_PROFILE',
      'CREATE_POLICY_PROFILE',
      'UPDATE_POLICY_PROFILE',
    ]);
  });
});
