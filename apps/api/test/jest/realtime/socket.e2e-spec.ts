import type { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { hash } from '@node-rs/argon2';
import { randomUUID } from 'node:crypto';
import { io, type Socket } from 'socket.io-client';
import request from 'supertest';
import type { App } from 'supertest/types';
import { AppModule } from '../../../src/app.module';
import { PrismaService } from '../../../src/prisma.service';
import { JoinCodeService } from '../../../src/modules/classroom/join-code.service';
import {
  newCredential,
  participantReference,
} from '../../../src/modules/classroom/participant-credential';
import {
  ParticipantSessionService,
  SESSION_SECONDS,
} from '../../../src/modules/classroom/participant-session.service';
import { ClassroomFixtures } from '../classroom/classroom-fixtures';

describe('Authenticated Socket.IO (T13.67–T13.69)', () => {
  let app: INestApplication<App>;
  let db: PrismaService;
  let fixtures: ClassroomFixtures;
  let teacherId: string;
  let url: string;
  let origin: string;
  const clients: Socket[] = [];

  beforeAll(async () => {
    const mod = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = mod.createNestApplication();
    app.setGlobalPrefix('api');
    await app.listen(0, '127.0.0.1');
    url = await app.getUrl();
    origin = app.get(ConfigService).getOrThrow<string>('WEB_ORIGIN');
    db = app.get(PrismaService);
    fixtures = new ClassroomFixtures(db, app.get(JoinCodeService));
    teacherId = await fixtures.createTeacher();
  });
  afterEach(() => {
    for (const client of clients.splice(0)) client.disconnect();
  });
  afterAll(async () => {
    try {
      if (teacherId) {
        await db.authSessionToken.deleteMany({
          where: { authSession: { userId: teacherId } },
        });
        await db.authSession.deleteMany({ where: { userId: teacherId } });
      }
      await fixtures?.cleanup();
    } finally {
      await app?.close();
    }
  });

  function connect(auth: object, cookie = '', source = origin) {
    const client = io(url, {
      path: '/api/sessions/socket.io',
      transports: ['websocket'],
      forceNew: true,
      reconnection: false,
      auth,
      extraHeaders: { Origin: source, Cookie: cookie },
    });
    clients.push(client);
    return new Promise<unknown>((resolve, reject) => {
      client.once('session:ready', resolve);
      client.once('connect_error', reject);
    });
  }

  it('uses the actual staff login cookie, refuses forged identities, bad origins and revoked sessions', async () => {
    const password = randomUUID();
    const user = await db.user.update({
      where: { id: teacherId },
      data: { passwordHash: await hash(password) },
    });
    const http = request(app.getHttpServer());
    const login = await http
      .post('/api/auth/login')
      .set('Origin', origin)
      .send({ username: user.username, password })
      .expect(200);
    const cookies = login
      .get('Set-Cookie')!
      .map((line) => line.split(';')[0])
      .join('; ');
    const staff = { kind: 'staff' };
    await expect(connect({ ...staff, userId: teacherId })).rejects.toThrow(
      'UNAUTHORIZED',
    );
    await expect(
      connect(staff, cookies, 'https://untrusted.invalid'),
    ).rejects.toThrow();
    await expect(connect(staff, cookies)).resolves.toEqual(staff);
    await http
      .post('/api/auth/logout')
      .set('Origin', origin)
      .set('Cookie', cookies)
      .expect(204);
    await expect(connect(staff, cookies)).rejects.toThrow('UNAUTHORIZED');
  });

  it('expires an already connected guest when its signed session ends', async () => {
    const { id: classroomId } = await fixtures.createClassroom({
      teacherId,
      issuedAt: new Date(),
    });
    const participantId = await fixtures.createParticipant({
      classroomSessionId: classroomId,
      identityReference: participantReference(newCredential(), classroomId),
      admissionState: 'ADMITTED',
      requestedAt: new Date(),
    });
    const session = app
      .get(ParticipantSessionService)
      .issue(
        { participantId, classroomSessionId: classroomId },
        new Date(Date.now() - (SESSION_SECONDS - 2) * 1000),
      );
    const guest = { kind: 'guest', classroomId };
    await expect(
      connect(guest, 'student_session=' + session.token),
    ).resolves.toEqual(guest);
    const client = clients[0];
    const expired = jest.fn();
    client.once('session:expired', expired);
    await new Promise<void>((resolve) =>
      client.once('disconnect', () => resolve()),
    );
    expect(expired).toHaveBeenCalledTimes(1);
    expect(client.connected).toBe(false);
  });

  it('separates pending and admitted guests and checks classroom scope and current membership', async () => {
    const create = () =>
      fixtures.createClassroom({ teacherId, issuedAt: new Date() });
    const { id: classroomId } = await create();
    const other = await create();
    const credential = newCredential();
    const participantId = await fixtures.createParticipant({
      classroomSessionId: classroomId,
      identityReference: participantReference(credential, classroomId),
      admissionState: 'PENDING',
      requestedAt: new Date(),
    });
    const pending = { kind: 'pending', classroomId };
    const guest = { kind: 'guest', classroomId };
    const cookie = 'student_pending=' + credential;
    const sessions = app.get(ParticipantSessionService);
    const claims = { participantId, classroomSessionId: classroomId };
    const session = 'student_session=' + sessions.issue(claims).token;
    await expect(connect(pending, cookie)).resolves.toEqual(pending);
    await expect(
      connect({ ...pending, classroomId: other.id }, cookie),
    ).rejects.toThrow('UNAUTHORIZED');
    await expect(connect(guest, session)).rejects.toThrow('UNAUTHORIZED');
    await db.participant.update({
      where: { id: participantId },
      data: { admissionState: 'ADMITTED' },
    });
    await expect(connect(guest, cookie)).rejects.toThrow('UNAUTHORIZED');
    await expect(
      connect({ ...guest, classroomId: other.id }, session),
    ).rejects.toThrow('UNAUTHORIZED');
    await expect(connect(guest, session)).resolves.toEqual(guest);
    const expired = sessions.issue(
      claims,
      new Date(Date.now() - SESSION_SECONDS * 1000),
    );
    await expect(
      connect(guest, 'student_session=' + expired.token),
    ).rejects.toThrow('UNAUTHORIZED');
    await db.classroomSession.update({
      where: { id: classroomId },
      data: { classroomState: 'ENDING' },
    });
    await expect(connect(guest, session)).rejects.toThrow('UNAUTHORIZED');
  });
});
