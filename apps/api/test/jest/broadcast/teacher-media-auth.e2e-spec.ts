import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { hash } from '@node-rs/argon2';
import type {
  JoinResponse,
  PublishMediaTokenResponse,
  SubscribeMediaTokenResponse,
} from '@classroomcast/shared';
import { TokenVerifier } from 'livekit-server-sdk';
import request from 'supertest';
import type { App } from 'supertest/types';
import { ConfigService } from '@nestjs/config';
import { AppModule } from '../../../src/app.module';
import { JoinCodeService } from '../../../src/modules/classroom/join-code.service';
import { PrismaService } from '../../../src/common/database/prisma.service';
import { ClassroomFixtures } from '../../fixtures/classroom-fixtures';

describe('T13.78 media authorization (HTTP and PostgreSQL)', () => {
  let app: INestApplication<App>;
  let db: PrismaService;
  let fixtures: ClassroomFixtures;
  const staffIds: string[] = [];
  const classroomIds: string[] = [];
  let webOrigin: string;
  let verifier: TokenVerifier;
  let teacher: { id: string; cookie: string };
  let otherTeacher: { id: string; cookie: string };
  let networkAdmin: { id: string; cookie: string };

  async function signIn(code: 'TCH' | 'NET') {
    const username = `e2e-media-auth-${randomUUID()}`;
    const password = randomUUID();
    const user = await db.user.create({
      data: {
        username,
        fullName: 'Media auth test staff',
        accountStatus: 'ACTIVE',
        passwordHash: await hash(password),
      },
    });
    staffIds.push(user.id);
    const role = await db.role.upsert({
      where: { code },
      update: {},
      create: {
        code,
        name: code === 'TCH' ? 'Teacher' : 'IT / Network Administrator',
        status: 'ACTIVE',
      },
    });
    await db.userRole.create({
      data: { userId: user.id, roleId: role.id, assignedBy: user.id },
    });

    const response = await request(app.getHttpServer())
      .post('/api/auth/login')
      .set('Origin', webOrigin)
      .send({ username, password })
      .expect(200);
    return { id: user.id, cookie: cookieFrom(response, 'staff_access') };
  }

  function cookieFrom(response: request.Response, name: string) {
    const cookie = response
      .get('Set-Cookie')
      ?.find((value) => value.startsWith(name + '='));
    if (!cookie) throw new Error('Missing cookie ' + name);
    return cookie.split(';')[0];
  }

  async function createClassroom(teacherId: string) {
    const classroom = await fixtures.createClassroom({
      teacherId,
      issuedAt: new Date(),
      state: 'OPEN',
    });
    classroomIds.push(classroom.id);
    return classroom;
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
    verifier = new TokenVerifier(
      config.getOrThrow<string>('LIVEKIT_API_KEY'),
      config.getOrThrow<string>('LIVEKIT_API_SECRET'),
    );
    fixtures = new ClassroomFixtures(db, app.get(JoinCodeService));
    teacher = await signIn('TCH');
    otherTeacher = await signIn('TCH');
    networkAdmin = await signIn('NET');
  });

  afterAll(async () => {
    try {
      if (db) {
        const whereClassroom = { classroomSessionId: { in: classroomIds } };
        await db.auditEvent.deleteMany({ where: whereClassroom });
        await db.mediaGrant.deleteMany({ where: whereClassroom });
        await db.classOperation.deleteMany({ where: whereClassroom });
        await db.broadcastSession.deleteMany({ where: whereClassroom });
        await db.participant.deleteMany({ where: whereClassroom });
        await db.classroomSession.deleteMany({
          where: { id: { in: classroomIds } },
        });
        await fixtures?.cleanup();
        await db.userRole.deleteMany({ where: { userId: { in: staffIds } } });
        await db.authSessionToken.deleteMany({
          where: { authSession: { userId: { in: staffIds } } },
        });
        await db.authSession.deleteMany({
          where: { userId: { in: staffIds } },
        });
        await db.user.deleteMany({ where: { id: { in: staffIds } } });
      }
    } finally {
      await app?.close();
    }
  });

  const issuePublishToken = (classroomSessionId: string, cookie?: string) => {
    const call = request(app.getHttpServer())
      .post(`/api/sessions/${classroomSessionId}/media-token`)
      .set('Origin', webOrigin);
    return cookie ? call.set('Cookie', cookie) : call;
  };

  it('lets the owning signed-in teacher publish to an eligible classroom', async () => {
    const { id: classroomSessionId } = await createClassroom(teacher.id);

    const response = await issuePublishToken(
      classroomSessionId,
      teacher.cookie,
    ).expect(200);

    expect(response.body).toMatchObject({
      livekitUrl: expect.any(String) as unknown,
      roomName: `classroom-${classroomSessionId}`,
      participantIdentity: `teacher:${teacher.id}`,
      role: 'publisher',
      token: expect.any(String) as unknown,
      expiresAt: expect.any(String) as unknown,
    });
    const claims = await verifier.verify(
      (response.body as PublishMediaTokenResponse).token,
    );
    expect(claims.sub).toBe('teacher:' + teacher.id);
    expect(claims.video).toMatchObject({
      room: 'classroom-' + classroomSessionId,
      roomJoin: true,
      canPublish: true,
      canPublishData: false,
      canPublishSources: ['screen_share', 'screen_share_audio', 'microphone'],
    });
  });

  it('rejects callers without a staff login cookie', async () => {
    const { id: classroomSessionId } = await createClassroom(teacher.id);
    await issuePublishToken(classroomSessionId).expect(401);
  });

  it('denies a signed-in network administrator', async () => {
    const { id: classroomSessionId } = await createClassroom(networkAdmin.id);
    await issuePublishToken(classroomSessionId, networkAdmin.cookie).expect(
      403,
    );
  });

  it('denies a signed-in teacher who does not own the classroom', async () => {
    const { id: classroomSessionId } = await createClassroom(teacher.id);
    await issuePublishToken(classroomSessionId, otherTeacher.cookie).expect(
      403,
    );
  });

  function post(path: string, cookie: string) {
    return request(app.getHttpServer())
      .post('/api/sessions/' + path)
      .set('Origin', webOrigin)
      .set('Cookie', cookie);
  }

  async function join(code: string) {
    const response = await request(app.getHttpServer())
      .post('/api/sessions/join')
      .set('Origin', webOrigin)
      .send({ code, displayName: 'Media guest', requestKey: randomUUID() })
      .expect(200);
    return {
      pending: cookieFrom(response, 'student_pending'),
      participantId: (response.body as JoinResponse).participantId,
    };
  }

  function broadcast(id: string) {
    return db.broadcastSession.create({
      data: {
        classroomSessionId: id,
        sfuRoomReference: 'classroom-' + id,
        broadcastState: 'BROADCASTING',
        publicationVersion: 1,
        startedAt: new Date(),
      },
    });
  }

  it('withholds viewing credentials before approval and after rejection during a broadcast', async () => {
    const { id, code } = await createClassroom(teacher.id);
    await broadcast(id);
    const { pending, participantId } = await join(code);
    async function expectDenied() {
      await post(id + '/participant-session', pending).expect(409, {
        code: 'NOT_ADMITTED',
      });
      const denied = await post(id + '/media-token/subscribe', pending).expect(
        401,
      );
      expect(denied.body).not.toHaveProperty('token');
    }
    await expectDenied();
    await post(
      id + '/participants/' + participantId + '/actions',
      teacher.cookie,
    )
      .send({ action: 'REJECT' })
      .expect(200);
    await expectDenied();
  });

  it('limits an approved guest to viewing their own active broadcast and rechecks admission', async () => {
    const { id, code } = await createClassroom(teacher.id);
    const other = await createClassroom(otherTeacher.id);
    await broadcast(other.id);
    const { pending, participantId } = await join(code);
    await post(
      id + '/participants/' + participantId + '/actions',
      teacher.cookie,
    )
      .send({ action: 'APPROVE' })
      .expect(200);
    const exchange = await post(id + '/participant-session', pending).expect(
      200,
    );
    const session = cookieFrom(exchange, 'student_session');
    const subscribe = (room: string) =>
      post(room + '/media-token/subscribe', session);
    await subscribe(id).expect(409);
    await broadcast(id);
    await subscribe(other.id).expect(403);
    await issuePublishToken(id, session).expect(401);
    await post(id + '/media-token/subscribe', teacher.cookie).expect(401);
    const response = await subscribe(id).expect(200);
    const grant = response.body as SubscribeMediaTokenResponse;
    expect(grant.role).toBe('subscriber');
    const claims = await verifier.verify(grant.token);
    expect(claims.sub).toBe('student:' + participantId);
    expect(claims.video).toMatchObject({
      room: 'classroom-' + id,
      roomJoin: true,
      canSubscribe: true,
      canPublish: false,
      canPublishData: false,
    });

    await db.participant.update({
      where: { id: participantId },
      data: { admissionState: 'REMOVED', removedAt: new Date() },
    });
    await subscribe(id).expect(403);
  });
});
