import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { hash } from '@node-rs/argon2';
import request from 'supertest';
import type { App } from 'supertest/types';
import { ConfigService } from '@nestjs/config';
import { AppModule } from '../../../src/app.module';
import { JoinCodeService } from '../../../src/modules/classroom/join-code.service';
import { PrismaService } from '../../../src/prisma.service';
import { ClassroomFixtures } from '../classroom/classroom-fixtures';

describe('teacher publish media token authentication (HTTP and PostgreSQL)', () => {
  let app: INestApplication<App>;
  let db: PrismaService;
  let fixtures: ClassroomFixtures;
  const staffIds: string[] = [];
  const classroomIds: string[] = [];
  let webOrigin: string;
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
    const cookie = response
      .get('Set-Cookie')!
      .find((value) => value.startsWith('staff_access='))!
      .split(';')[0];
    return { id: user.id, cookie };
  }

  async function createClassroom(teacherId: string): Promise<string> {
    const classroom = await fixtures.createClassroom({
      teacherId,
      issuedAt: new Date(),
      state: 'OPEN',
    });
    classroomIds.push(classroom.id);
    return classroom.id;
  }

  beforeAll(async () => {
    const mod = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = mod.createNestApplication();
    app.setGlobalPrefix('api');
    await app.init();
    db = app.get(PrismaService);
    webOrigin = app.get(ConfigService).getOrThrow<string>('WEB_ORIGIN');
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
    const call = request(app.getHttpServer()).post(
      `/api/sessions/${classroomSessionId}/media-token`,
    ).set('Origin', webOrigin);
    return cookie ? call.set('Cookie', cookie) : call;
  };

  it('lets the owning signed-in teacher publish to an eligible classroom', async () => {
    const classroomSessionId = await createClassroom(teacher.id);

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
  });

  it('rejects callers without a staff login cookie', async () => {
    const classroomSessionId = await createClassroom(teacher.id);
    await issuePublishToken(classroomSessionId).expect(401);
  });

  it('denies a signed-in network administrator', async () => {
    const classroomSessionId = await createClassroom(networkAdmin.id);
    await issuePublishToken(classroomSessionId, networkAdmin.cookie).expect(
      403,
    );
  });

  it('denies a signed-in teacher who does not own the classroom', async () => {
    const classroomSessionId = await createClassroom(teacher.id);
    await issuePublishToken(classroomSessionId, otherTeacher.cookie).expect(
      403,
    );
  });
});
