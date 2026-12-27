import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { hash } from '@node-rs/argon2';
import type { SystemSetting } from '@prisma/client';
import type { Express } from 'express';
import request from 'supertest';
import type { App } from 'supertest/types';
import { AppModule } from '../../../src/app.module';
import { PrismaService } from '../../../src/common/database/prisma.service';

describe('/api/settings (HTTP and PostgreSQL, T16.107)', () => {
  let app: INestApplication<App>;
  let db: PrismaService;
  let webOrigin: string;
  let original: SystemSetting;
  const staffIds: string[] = [];
  let sys: { id: string; cookie: string };
  let teacher: { id: string; cookie: string };

  async function signIn(code: string) {
    const username = `e2e-settings-${randomUUID()}`;
    const password = randomUUID();
    const user = await db.user.create({
      data: {
        username,
        fullName: `Settings ${code}`,
        accountStatus: 'ACTIVE',
        passwordHash: await hash(password),
      },
    });
    staffIds.push(user.id);
    const role = await db.role.upsert({
      where: { code },
      update: {},
      create: { code, name: code, status: 'ACTIVE' },
    });
    await db.userRole.create({
      data: { userId: user.id, roleId: role.id, assignedBy: user.id },
    });
    const response = await request(app.getHttpServer())
      .post('/api/auth/login')
      .set('Origin', webOrigin)
      // Its own client address, so other tests do not use up the login limit.
      .set('X-Forwarded-For', `fd00::${randomUUID().slice(0, 4)}`)
      .send({ username, password })
      .expect(200);
    const cookie = response
      .get('Set-Cookie')!
      .find((value) => value.startsWith('staff_access='))!
      .split(';')[0];
    return { id: user.id, cookie };
  }

  const read = (cookie: string) =>
    request(app.getHttpServer()).get('/api/settings').set('Cookie', cookie);
  const update = (cookie: string, body: object) =>
    request(app.getHttpServer())
      .patch('/api/settings')
      .set('Origin', webOrigin)
      .set('Cookie', cookie)
      .send(body);
  const audits = () =>
    db.auditEvent.count({
      where: { actorUserId: sys.id, action: 'UPDATE_SETTINGS' },
    });

  beforeAll(async () => {
    const mod = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = mod.createNestApplication();
    (app.getHttpAdapter().getInstance() as Express).set(
      'trust proxy',
      'loopback',
    );
    app.setGlobalPrefix('api');
    await app.init();
    db = app.get(PrismaService);
    webOrigin = app.get(ConfigService).getOrThrow<string>('WEB_ORIGIN');
    original = await db.systemSetting.findUniqueOrThrow({ where: { id: 1 } });
    sys = await signIn('SYS');
    teacher = await signIn('TCH');
  });

  afterAll(async () => {
    try {
      // This is the developer's own settings row: put it back as it was.
      if (original) {
        await db.systemSetting.update({ where: { id: 1 }, data: original });
      }
      const staff = { in: staffIds };
      await db.auditEvent.deleteMany({ where: { actorUserId: staff } });
      await db.userRole.deleteMany({ where: { userId: staff } });
      await db.authSessionToken.deleteMany({
        where: { authSession: { userId: staff } },
      });
      await db.authSession.deleteMany({ where: { userId: staff } });
      await db.user.deleteMany({ where: { id: staff } });
    } finally {
      await app?.close();
    }
  });

  it('lets SYS read and change the settings, auditing real changes only', async () => {
    const change = {
      defaultCapacity: original.defaultCapacity === 150 ? 149 : 150,
      defaultAdmissionMode:
        original.defaultAdmissionMode === 'AUTO' ? 'MANUAL' : 'AUTO',
      askStudentReference: !original.askStudentReference,
    };
    const updated = await update(sys.cookie, change).expect(200);
    expect(updated.body).toMatchObject({
      ...change,
      updatedBy: { id: sys.id, fullName: 'Settings SYS' },
    });
    await update(sys.cookie, change).expect(200);
    expect(await audits()).toBe(1);
    expect((await read(sys.cookie).expect(200)).body).toEqual(updated.body);

    await update(sys.cookie, { defaultCapacity: 1 }).expect(200);
    expect((await read(sys.cookie).expect(200)).body).toMatchObject({
      ...change,
      defaultCapacity: 1,
    });
  });

  it('rejects unsupported or invalid values and changes nothing', async () => {
    const before = (await read(sys.cookie).expect(200)).body as object;
    for (const body of [
      {},
      { defaultCapacity: 0 },
      { defaultCapacity: 151 },
      { defaultCapacity: 1.5 },
      { defaultCapacity: '60' },
      { defaultAdmissionMode: 'OPEN' },
      { askStudentReference: 'yes' },
      { minimumPasswordLength: 12 },
      { updatedBy: teacher.id },
    ]) {
      await update(sys.cookie, body).expect(400);
    }
    expect((await read(sys.cookie).expect(200)).body).toEqual(before);
  });

  it('refuses everyone but SYS', async () => {
    await request(app.getHttpServer()).get('/api/settings').expect(401);
    await read(teacher.cookie).expect(403);
    await update(teacher.cookie, { defaultCapacity: 10 }).expect(403);
    await request(app.getHttpServer())
      .patch('/api/settings')
      .set('Cookie', sys.cookie)
      .send({ defaultCapacity: 10 })
      .expect(403);
  });
});
