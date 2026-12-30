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

/**
 * T17.05 — Test profile validation end-to-end.
 *
 * Exercises profile CRUD (create, list, detail, edit with immutable versioning,
 * scope approval, classroom attachment, archive), invalid domains, rule
 * conflicts (on both create and partial PATCH edits), and protected local
 * paths (reserved hosts/suffixes + runtime WEB_ORIGIN / LIVEKIT_URL hosts).
 */
describe('T17.05: Profile CRUD, invalid domains, conflicts, and protected local paths (E2E)', () => {
  let app: INestApplication<App>;
  let db: PrismaService;
  let fixtures: ClassroomFixtures;
  let webOrigin: string;
  let livekitUrl: string;
  let sysCookie: string;
  let netCookie: string;
  let tchCookie: string;
  let scopeId: string;
  let otherScopeId: string;

  const userIds: string[] = [];
  const profileIds: string[] = [];
  const classroomIds: string[] = [];

  const http = () => request(app.getHttpServer());

  async function createSignedInStaff(roleCode: 'SYS' | 'NET' | 'TCH') {
    const id = await fixtures.createTeacher();
    userIds.push(id);
    const password = randomUUID();
    const user = await db.user.update({
      where: { id },
      data: { passwordHash: await hash(password) },
    });
    if (!user.username) {
      throw new Error('Fixture user missing username');
    }
    const role = await db.role.upsert({
      where: { code: roleCode },
      update: {},
      create: { code: roleCode, name: roleCode, status: 'ACTIVE' },
    });
    await db.userRole.create({
      data: { userId: id, roleId: role.id, assignedBy: id },
    });

    const loginRes = await http()
      .post('/api/auth/login')
      .set('Origin', webOrigin)
      .send({ username: user.username, password })
      .expect(200);
    const cookie = loginRes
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

    const sys = await createSignedInStaff('SYS');
    const net = await createSignedInStaff('NET');
    const tch = await createSignedInStaff('TCH');
    sysCookie = sys.cookie;
    netCookie = net.cookie;
    tchCookie = tch.cookie;

    scopeId = await fixtures.createScope();
    otherScopeId = await fixtures.createScope();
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
        if (classroomIds.length > 0) {
          await db.auditEvent.deleteMany({
            where: { classroomSessionId: { in: classroomIds } },
          });
          await db.classroomSession.deleteMany({
            where: { id: { in: classroomIds } },
          });
        }
        await db.auditEvent.deleteMany({
          where: { actorUserId: { in: userIds } },
        });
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
        const scopeIds = [scopeId, otherScopeId].filter(Boolean);
        await db.policyVersionApproval.deleteMany({
          where: {
            OR: [
              { profileId: { in: profileIds } },
              { scopeId: { in: scopeIds } },
            ],
          },
        });
        await db.policyProfileScope.deleteMany({
          where: {
            OR: [
              { profileId: { in: profileIds } },
              { scopeId: { in: scopeIds } },
            ],
          },
        });
        await fixtures?.cleanup();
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

  it('rejects every malformed domain category on create without persisting profiles', async () => {
    const invalidDomains: { label: string; value: string }[] = [
      { label: 'blank entry', value: '   ' },
      { label: 'full URL with scheme', value: 'https://social.example.com/a' },
      { label: 'wildcard prefix', value: '*.youtube.com' },
      { label: 'AdGuard filter syntax', value: '||youtube.com^' },
      { label: 'host with port', value: 'youtube.com:443' },
      { label: 'IPv4 literal', value: '192.168.10.25' },
      { label: 'IPv6 literal', value: '2001:db8::1' },
      { label: 'consecutive dots', value: 'bad..example.com' },
      { label: 'leading hyphen label', value: '-bad.example.com' },
      { label: 'trailing hyphen label', value: 'bad-.example.com' },
      { label: 'single-label non-TLD host', value: 'intranet' },
      { label: 'embedded whitespace', value: 'you tube.com' },
      {
        label: 'overlong domain (>253 chars)',
        value: `${'a'.repeat(60)}.${'b'.repeat(60)}.${'c'.repeat(60)}.${'d'.repeat(60)}.${'e'.repeat(12)}.com`,
      },
    ];

    const triedNames: string[] = [];

    for (const item of invalidDomains) {
      const name = `T17.05 Invalid ${item.label} ${randomUUID().slice(0, 6)}`;
      triedNames.push(name);

      const res = await http()
        .post('/api/policy-profiles')
        .set('Origin', webOrigin)
        .set('Cookie', sysCookie)
        .send({
          scopeIds: [scopeId],
          name,
          blockedDomains: [item.value],
          allowedDomains: [],
        })
        .expect(400);

      const body = res.body as PolicyProfileValidationErrorResponse;
      expect(body.code).toBe('INVALID_POLICY_RULES');
      expect(
        body.issues.some(
          (issue) =>
            issue.code === 'INVALID_DOMAIN' &&
            issue.field === 'blockedDomains' &&
            issue.value === item.value,
        ),
      ).toBe(true);
    }

    expect(
      await db.policyProfile.count({ where: { name: { in: triedNames } } }),
    ).toBe(0);
  });

  it('enforces conflict rules on create and partial PATCH edits while permitting subdomain exceptions under blocked parents', async () => {
    // 1. Exact conflict (case & trailing dot normalized) -> 400 CONFLICTING_RULE.
    const exactConflict = await http()
      .post('/api/policy-profiles')
      .set('Origin', webOrigin)
      .set('Cookie', sysCookie)
      .send({
        scopeIds: [scopeId],
        name: `T17.05 Exact Conflict ${randomUUID().slice(0, 6)}`,
        blockedDomains: ['YouTube.COM.'],
        allowedDomains: ['youtube.com'],
      })
      .expect(400);
    expect(
      (exactConflict.body as PolicyProfileValidationErrorResponse).issues.some(
        (i) => i.code === 'CONFLICTING_RULE',
      ),
    ).toBe(true);

    // 2. Blocking a subdomain of an allowed parent -> 400 CONFLICTING_RULE.
    const childUnderAllowedParent = await http()
      .post('/api/policy-profiles')
      .set('Origin', webOrigin)
      .set('Cookie', sysCookie)
      .send({
        scopeIds: [scopeId],
        name: `T17.05 Child Conflict ${randomUUID().slice(0, 6)}`,
        blockedDomains: ['videos.khanacademy.org'],
        allowedDomains: ['khanacademy.org'],
      })
      .expect(400);
    expect(
      (
        childUnderAllowedParent.body as PolicyProfileValidationErrorResponse
      ).issues.some((i) => i.code === 'CONFLICTING_RULE'),
    ).toBe(true);

    // 3. Valid profile: allowing a specific subdomain under a blocked parent succeeds
    //    and normalizes/deduplicates domains cleanly.
    const validRes = await http()
      .post('/api/policy-profiles')
      .set('Origin', webOrigin)
      .set('Cookie', sysCookie)
      .send({
        scopeIds: [scopeId],
        name: `T17.05 Valid Exception ${randomUUID().slice(0, 6)}`,
        description: 'Block social media but allow documentation subdomain',
        blockedDomains: ['  Example.COM. ', 'example.com', 'tiktok.com'],
        allowedDomains: ['docs.example.com', 'DOCS.EXAMPLE.COM.'],
      })
      .expect(201);
    const created = validRes.body as PolicyProfileRecord;
    profileIds.push(created.id);
    expect(created.versionNumber).toBe(1);
    expect(created.latestVersion.content).toEqual({
      defaultMode: 'ALLOW_ALL',
      blockedDomains: ['example.com', 'tiktok.com'],
      allowedDomains: ['docs.example.com'],
    });

    // 4. Partial PATCH adding a conflicting allowedDomain against existing blockedDomains -> 400 without creating v2.
    const patchConflict = await http()
      .patch(`/api/policy-profiles/${created.id}`)
      .set('Origin', webOrigin)
      .set('Cookie', sysCookie)
      .send({
        allowedDomains: ['tiktok.com'],
      })
      .expect(400);
    expect(
      (patchConflict.body as PolicyProfileValidationErrorResponse).issues.some(
        (i) => i.code === 'CONFLICTING_RULE',
      ),
    ).toBe(true);

    // Confirm profile stayed on v1 (no broken v2 persisted).
    const detailAfterConflict = (
      await http()
        .get(`/api/policy-profiles/${created.id}`)
        .set('Cookie', sysCookie)
        .expect(200)
    ).body as PolicyProfileDetailResponse;
    expect(detailAfterConflict.versionNumber).toBe(1);
    expect(detailAfterConflict.versions).toHaveLength(1);
  });

  it('refuses protected local paths on both create and edit so local joining and media remain reachable', async () => {
    const protectedDomains = new Set<string>([
      'localhost',
      'sub.localhost',
      'classroom.local',
      'kit-01.lan',
      'api.internal',
      'router.home.arpa',
    ]);

    for (const rawUrl of [webOrigin, livekitUrl]) {
      const host = new URL(rawUrl).hostname.toLowerCase().replace(/\.$/, '');
      if (host && !/^\d+\.\d+\.\d+\.\d+$/.test(host) && !host.includes(':')) {
        protectedDomains.add(host);
      }
    }

    // Create a clean baseline profile to also verify PATCH refuses protected paths.
    const baseRes = await http()
      .post('/api/policy-profiles')
      .set('Origin', webOrigin)
      .set('Cookie', sysCookie)
      .send({
        scopeIds: [scopeId],
        name: `T17.05 Protected Path Base ${randomUUID().slice(0, 6)}`,
        blockedDomains: ['distraction.example'],
        allowedDomains: [],
      })
      .expect(201);
    const baseProfile = baseRes.body as PolicyProfileRecord;
    profileIds.push(baseProfile.id);

    for (const domain of protectedDomains) {
      const createFail = await http()
        .post('/api/policy-profiles')
        .set('Origin', webOrigin)
        .set('Cookie', sysCookie)
        .send({
          scopeIds: [scopeId],
          name: `T17.05 Block ${domain} ${randomUUID().slice(0, 6)}`,
          blockedDomains: [domain],
        })
        .expect(400);
      expect(
        (createFail.body as PolicyProfileValidationErrorResponse).issues.some(
          (i) => i.code === 'PROTECTED_LOCAL_PATH',
        ),
      ).toBe(true);

      const patchFail = await http()
        .patch(`/api/policy-profiles/${baseProfile.id}`)
        .set('Origin', webOrigin)
        .set('Cookie', sysCookie)
        .send({
          blockedDomains: ['distraction.example', domain],
        })
        .expect(400);
      expect(
        (patchFail.body as PolicyProfileValidationErrorResponse).issues.some(
          (i) => i.code === 'PROTECTED_LOCAL_PATH',
        ),
      ).toBe(true);
    }

    // Baseline profile remained untouched at v1.
    const detail = (
      await http()
        .get(`/api/policy-profiles/${baseProfile.id}`)
        .set('Cookie', sysCookie)
        .expect(200)
    ).body as PolicyProfileDetailResponse;
    expect(detail.versionNumber).toBe(1);
    expect(detail.latestVersion.content.blockedDomains).toEqual([
      'distraction.example',
    ]);
  });

  it('completes full profile CRUD lifecycle: create -> approve -> select in class -> edit v2 -> archive -> block future selection while preserving history', async () => {
    const profileName = `T17.05 Lifecycle ${randomUUID().slice(0, 6)}`;
    const createRes = await http()
      .post('/api/policy-profiles')
      .set('Origin', webOrigin)
      .set('Cookie', sysCookie)
      .send({
        scopeIds: [scopeId],
        name: profileName,
        description: 'Midterm lab profile',
        blockedDomains: ['gaming.example', 'social.example'],
        allowedDomains: ['wikipedia.org'],
      })
      .expect(201);
    const profile = createRes.body as PolicyProfileRecord;
    profileIds.push(profile.id);

    // Before NET approval on scopeId, teacher does not see it.
    const listBeforeApproval = (
      await http()
        .get('/api/policy-profiles')
        .set('Cookie', tchCookie)
        .expect(200)
    ).body as PolicyProfileRecord[];
    expect(listBeforeApproval.some((p) => p.id === profile.id)).toBe(false);

    // NET approves v1 on granted scopeId (ungranted otherScopeId rejected 404).
    await http()
      .post(
        `/api/policy-profiles/${profile.id}/scopes/${otherScopeId}/versions/${profile.latestVersion.id}/approve`,
      )
      .set('Origin', webOrigin)
      .set('Cookie', netCookie)
      .expect(404);
    await http()
      .post(
        `/api/policy-profiles/${profile.id}/scopes/${scopeId}/versions/${profile.latestVersion.id}/approve`,
      )
      .set('Origin', webOrigin)
      .set('Cookie', netCookie)
      .expect(204);

    // Teacher sees approved v1 and can attach it when creating a classroom.
    const listAfterApproval = (
      await http()
        .get('/api/policy-profiles')
        .set('Cookie', tchCookie)
        .expect(200)
    ).body as PolicyProfileRecord[];
    expect(
      listAfterApproval.find((p) => p.id === profile.id)?.versionNumber,
    ).toBe(1);

    const classRes = await http()
      .post('/api/sessions')
      .set('Origin', webOrigin)
      .set('Cookie', tchCookie)
      .send({
        title: 'T17.05 Profile Selection Class',
        capacity: 40,
        admissionMode: 'MANUAL',
        scopeId,
        policyProfileId: profile.id,
      })
      .expect(201);
    const classroomId = (classRes.body as { id: string }).id;
    classroomIds.push(classroomId);

    // SYS edits profile -> produces immutable v2 while preserving v1.
    const editRes = await http()
      .patch(`/api/policy-profiles/${profile.id}`)
      .set('Origin', webOrigin)
      .set('Cookie', sysCookie)
      .send({
        blockedDomains: ['gaming.example', 'social.example', 'video.example'],
      })
      .expect(200);
    const edited = editRes.body as PolicyProfileRecord;
    expect(edited.versionNumber).toBe(2);

    // SYS archives profile -> teacher cannot see or select it for new classes,
    // but SYS/NET still retain full version history.
    const archiveRes = await http()
      .post(`/api/policy-profiles/${profile.id}/archive`)
      .set('Origin', webOrigin)
      .set('Cookie', sysCookie)
      .expect(200);
    expect((archiveRes.body as PolicyProfileRecord).archived).toBe(true);

    await http()
      .post('/api/sessions')
      .set('Origin', webOrigin)
      .set('Cookie', tchCookie)
      .send({
        title: 'T17.05 Archived Profile Rejected',
        capacity: 30,
        admissionMode: 'AUTO',
        scopeId,
        policyProfileId: profile.id,
      })
      .expect(400);

    const detail = (
      await http()
        .get(`/api/policy-profiles/${profile.id}`)
        .set('Cookie', netCookie)
        .expect(200)
    ).body as PolicyProfileDetailResponse;
    expect(detail.archived).toBe(true);
    expect(detail.versions.map((v) => v.versionNumber)).toEqual([2, 1]);
  });
});
