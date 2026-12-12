import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { hash } from '@node-rs/argon2';
import request from 'supertest';
import type { App } from 'supertest/types';
import type { ClassroomRecord } from '@classroomcast/shared';
import { AppModule } from '../../../src/app.module';
import { PrismaService } from '../../../src/prisma.service';
import { JoinCodeService } from '../../../src/modules/classroom/join-code.service';
import { ClassroomCodeService } from '../../../src/modules/classroom/classroom-code.service';
import { ClassroomFixtures } from './classroom-fixtures';

describe('Teacher classroom management (T13.04–T13.08)', () => {
  let app: INestApplication<App>;
  let db: PrismaService;
  let fixtures: ClassroomFixtures;
  let owner: string, other: string, admin: string;
  const ids: string[] = [];
  const http = () => request(app.getHttpServer());

  async function login(code: 'TCH' | 'NET') {
    const id = await fixtures.createTeacher();
    ids.push(id);
    const password = randomUUID();
    const user = await db.user.update({
      where: { id },
      data: { passwordHash: await hash(password) },
    });
    const role = await db.role.upsert({
      where: { code },
      update: {},
      create: { code, name: code, status: 'ACTIVE' },
    });
    await db.userRole.create({
      data: { userId: id, roleId: role.id, assignedBy: id },
    });
    const res = await http()
      .post('/api/auth/login')
      .send({ username: user.username, password })
      .expect(200);
    return res
      .get('Set-Cookie')!
      .find((c) => c.startsWith('staff_access='))!
      .split(';')[0];
  }
  beforeAll(async () => {
    const mod = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = mod.createNestApplication();
    app.setGlobalPrefix('api');
    await app.init();
    db = app.get(PrismaService);
    fixtures = new ClassroomFixtures(db, app.get(JoinCodeService));
    owner = await login('TCH');
    other = await login('TCH');
    admin = await login('NET');
  });
  afterAll(async () => {
    try {
      if (db) {
        await db.authSessionToken.deleteMany({
          where: { authSession: { userId: { in: ids } } },
        });
        await db.authSession.deleteMany({ where: { userId: { in: ids } } });
        await db.userRole.deleteMany({ where: { userId: { in: ids } } });
        await db.userScopeGrant.deleteMany({ where: { userId: { in: ids } } });
        await fixtures.cleanup();
      }
    } finally {
      await app?.close();
    }
  });
  const input = async () => {
    const scopeId = await fixtures.createScope();
    await db.userScopeGrant.create({
      data: { scopeId, userId: ids[0], grantedBy: ids[2] },
    });
    return {
      title: 'Physics',
      description: 'Room 2',
      capacity: 20,
      admissionMode: 'MANUAL',
      scopeId,
      policyProfileId: null,
    };
  };
  const post = (body: object) =>
    http().post('/api/sessions').set('Cookie', owner).send(body);
  it('creates, lists, reads, edits and cancels an owned class, and releases its scope', async () => {
    const data = await input();
    const options = await http()
      .get('/api/scopes')
      .set('Cookie', owner)
      .expect(200);
    expect(options.body).toContainEqual(
      expect.objectContaining({ id: data.scopeId }),
    );
    await http().get('/api/policy-profiles').set('Cookie', owner).expect(200);
    const res = await post(data).expect(201);
    const created = res.body as ClassroomRecord & { joinUrl: string };
    expect(created).toMatchObject({
      ...data,
      classroomState: 'CREATED',
      participants: [],
    });
    expect(new URL(created.joinUrl).searchParams.get('code')).toBe(
      created.joinCode,
    );
    const codes = app.get(ClassroomCodeService);
    expect(await codes.findByCode(created.joinCode)).toMatchObject({
      status: 'found',
      classroomSessionId: created.id,
    });
    const path = '/api/sessions/' + created.id;
    const occupied = await http()
      .get('/api/scopes')
      .set('Cookie', owner)
      .expect(200);
    expect(occupied.body).not.toContainEqual(
      expect.objectContaining({ id: data.scopeId }),
    );
    await post(data).expect(409);
    const list = await http()
      .get('/api/sessions')
      .set('Cookie', owner)
      .expect(200);
    expect(list.body).toContainEqual(
      expect.objectContaining({ id: created.id, joinCode: '' }),
    );
    const detail = await http().get(path).set('Cookie', owner).expect(200);
    expect(detail.body).not.toHaveProperty('joinCodeHash');
    const changed = await http()
      .patch(path)
      .set('Cookie', owner)
      .send({ title: 'Physics lab', capacity: 12 })
      .expect(200);
    expect(changed.body).toMatchObject({ title: 'Physics lab', capacity: 12 });
    await http().delete(path).set('Cookie', owner).expect(204);
    expect(await codes.findByCode(created.joinCode)).toEqual({
      status: 'closed',
    });
    await http()
      .patch(path)
      .set('Cookie', owner)
      .send({ capacity: 5 })
      .expect(409);
    await post(data).expect(201);
  });
  it('requires an active scope and a current grant for listing and creation', async () => {
    const data = await input();
    const unavailable = async (cookie: string) => {
      const result = await http()
        .get('/api/scopes')
        .set('Cookie', cookie)
        .expect(200);
      expect(result.body).not.toContainEqual(
        expect.objectContaining({ id: data.scopeId }),
      );
      await http()
        .post('/api/sessions')
        .set('Cookie', cookie)
        .send(data)
        .expect(400);
    };
    await unavailable(other);
    await db.enforcementScope.update({
      where: { id: data.scopeId },
      data: { status: 'INACTIVE' },
    });
    await unavailable(owner);
    await db.enforcementScope.update({
      where: { id: data.scopeId },
      data: { status: 'ACTIVE' },
    });
    await db.userScopeGrant.updateMany({
      where: { scopeId: data.scopeId, userId: ids[0] },
      data: { revokedAt: new Date(), revokedBy: ids[2] },
    });
    await unavailable(owner);
  });
  it('protects ownership, rejects forged fields and invalid input, and enforces role and origin', async () => {
    const data = await input();
    await http().post('/api/sessions').send(data).expect(401);
    await http()
      .post('/api/sessions')
      .set('Cookie', admin)
      .send(data)
      .expect(403);
    await http()
      .post('/api/sessions')
      .set('Cookie', owner)
      .set('Origin', 'https://other.invalid')
      .send(data)
      .expect(403);
    await post({ ...data, teacherId: ids[1] }).expect(400);
    await post({ ...data, capacity: 151 }).expect(400);
    await post({ ...data, title: ' ' }).expect(400);
    await post({ ...data, scopeId: randomUUID() }).expect(400);
    const res = await post(data).expect(201);
    const { id } = res.body as ClassroomRecord;
    const path = '/api/sessions/' + id;
    await http().get('/api/sessions').set('Cookie', other).expect(200, []);
    await http().get(path).set('Cookie', other).expect(404);
    await http()
      .patch(path)
      .set('Cookie', other)
      .send({ capacity: 2 })
      .expect(404);
    await http().delete(path).set('Cookie', other).expect(404);
    await http()
      .patch(path)
      .set('Cookie', owner)
      .send({ classroomState: 'OPEN' })
      .expect(400);
    await http().patch(path).set('Cookie', owner).send({}).expect(400);
  });
  it('keeps admitted seats and prevents profile changes and cancellation after start', async () => {
    const res = await post(await input()).expect(201);
    const { id } = res.body as ClassroomRecord;
    await db.classroomSession.update({
      where: { id },
      data: { classroomState: 'OPEN', openedAt: new Date() },
    });
    for (let i = 0; i < 2; i++)
      await fixtures.createParticipant({
        classroomSessionId: id,
        identityReference: randomUUID(),
        admissionState: 'ADMITTED',
        requestedAt: new Date(),
      });
    const path = '/api/sessions/' + id;
    await http()
      .patch(path)
      .set('Cookie', owner)
      .send({ capacity: 1 })
      .expect(409);
    await http()
      .patch(path)
      .set('Cookie', owner)
      .send({ capacity: 2, policyProfileId: null })
      .expect(200);
    await http()
      .patch(path)
      .set('Cookie', owner)
      .send({ policyProfileId: randomUUID() })
      .expect(409);
    await http().delete(path).set('Cookie', owner).expect(409);
  });
  it('requires an active broadcast to stop before cancelling a created class', async () => {
    const res = await post(await input()).expect(201);
    const { id } = res.body as ClassroomRecord;
    const media = await db.broadcastSession.create({
      data: {
        classroomSessionId: id,
        sfuRoomReference: id,
        broadcastState: 'BROADCASTING',
        publicationVersion: 1,
      },
    });
    try {
      await http()
        .delete('/api/sessions/' + id)
        .set('Cookie', owner)
        .expect(409);
    } finally {
      await db.broadcastSession.delete({ where: { id: media.id } });
    }
  });
});
