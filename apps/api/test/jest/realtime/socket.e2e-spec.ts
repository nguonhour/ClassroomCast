import type { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { hash } from '@node-rs/argon2';
import { randomUUID } from 'node:crypto';
import { io, type Socket } from 'socket.io-client';
import request from 'supertest';
import type { App } from 'supertest/types';
import { RealtimeServer } from '../../../src/modules/realtime/realtime.server';
import { AppModule } from '../../../src/app.module';
import { PrismaService } from '../../../src/common/database/prisma.service';
import { JoinCodeService } from '../../../src/modules/classroom/join-code.service';
import {
  newCredential,
  participantReference,
} from '../../../src/modules/participants/participant-credential';
import {
  ParticipantSessionService,
  SESSION_SECONDS,
} from '../../../src/modules/participants/participant-session.service';
import { ClassroomFixtures } from '../../fixtures/classroom-fixtures';

describe('Authenticated Socket.IO (T13.67–T13.71)', () => {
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
      if (teacherId) {
        await db.userScopeGrant.deleteMany({ where: { userId: teacherId } });
        await db.userRole.deleteMany({ where: { userId: teacherId } });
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

  function rooms(client: Socket) {
    const server = app.get(RealtimeServer)['io']!;
    const peer = server.sockets.sockets.get(client.id!)!;
    return [...peer.rooms].filter((room) => room !== client.id).sort();
  }

  async function loginTeacher() {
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
    return login
      .get('Set-Cookie')!
      .map((line) => line.split(';')[0])
      .join('; ');
  }

  it('uses the actual staff login cookie, refuses forged identities, bad origins and revoked sessions', async () => {
    const cookies = await loginTeacher();
    const http = request(app.getHttpServer());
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

  it('limits staff to owned active classrooms and updates existing connections on create, cancel and role loss', async () => {
    const owner = { teacherId, issuedAt: new Date() };
    const own = await fixtures.createClassroom(owner);
    await fixtures.createClassroom({ ...owner, state: 'ENDED' });
    const other = await fixtures.createClassroom({
      ...owner,
      teacherId: await fixtures.createTeacher(),
    });
    const cookies = await loginTeacher();
    const forged = {
      kind: 'staff',
      classroomId: other.id,
      room: 'teacher:' + other.id,
      roles: ['TCH'],
    };
    await connect(forged, cookies);
    expect(rooms(clients[0])).toEqual([]);

    const role = await db.role.upsert({
      where: { code: 'TCH' },
      update: {},
      create: { code: 'TCH', name: 'TCH', status: 'ACTIVE' },
    });
    const grant = await db.userRole.create({
      data: { userId: teacherId, roleId: role.id, assignedBy: teacherId },
    });
    await connect(forged, cookies);
    const client = clients[1];
    const owned = 'teacher:' + own.id;
    expect(rooms(client)).toEqual([owned]);
    const scopeId = await fixtures.createScope();
    await db.userScopeGrant.create({
      data: { userId: teacherId, scopeId, grantedBy: teacherId },
    });
    const http = request(app.getHttpServer());
    const created = await http
      .post('/api/sessions')
      .set('Origin', origin)
      .set('Cookie', cookies)
      .send({
        title: 'Room test',
        capacity: 10,
        admissionMode: 'MANUAL',
        scopeId,
      })
      .expect(201);
    const { id } = created.body as { id: string };
    expect(rooms(client)).toEqual([owned, 'teacher:' + id].sort());
    await http
      .delete('/api/sessions/' + id)
      .set('Origin', origin)
      .set('Cookie', cookies)
      .expect(204);
    expect(rooms(client)).toEqual([owned]);
    await db.userRole.update({
      where: { id: grant.id },
      data: { revokedBy: teacherId, revokedAt: new Date() },
    });
    await app.get(RealtimeServer).refreshTeacherRooms(teacherId);
    expect(rooms(client)).toEqual([]);
  });

  it('delivers committed changes once to the owner and only the affected waiting guest', async () => {
    const role = await db.role.upsert({
      where: { code: 'TCH' },
      update: {},
      create: { code: 'TCH', name: 'TCH', status: 'ACTIVE' },
    });
    const assignment = await db.userRole.create({
      data: { userId: teacherId, roleId: role.id, assignedBy: teacherId },
    });
    const classroom = await fixtures.createClassroom({
      teacherId,
      issuedAt: new Date(),
    });
    const auto = await fixtures.createClassroom({
      teacherId,
      issuedAt: new Date(),
      admissionMode: 'AUTO',
    });
    const cookies = await loginTeacher();
    const http = request(app.getHttpServer());
    async function listen(auth: object, cookie: string) {
      await connect(auth, cookie);
      const events: unknown[] = [];
      clients[clients.length - 1].onAny((name: string, payload: unknown) => {
        if (name.startsWith('admission:')) events.push([name, payload]);
      });
      return events;
    }
    const teacher = await listen({ kind: 'staff' }, cookies);
    const join = (code: string, cookie = '') =>
      http
        .post('/api/sessions/join')
        .set('Origin', origin)
        .set('Cookie', cookie)
        .send({ code, displayName: 'Guest Test' })
        .expect(200);
    async function waitingGuest() {
      const response = await join(classroom.code);
      const cookie = response
        .get('Set-Cookie')!
        .find((line) => line.startsWith('student_pending='))!
        .split(';')[0];
      const { participantId } = response.body as { participantId: string };
      const events = await listen(
        { kind: 'pending', classroomId: classroom.id },
        cookie,
      );
      return {
        cookie,
        events,
        notice: { participantId, classroomSessionId: classroom.id },
      };
    }
    const alice = await waitingGuest();
    await join(classroom.code, alice.cookie);
    const bob = await waitingGuest();
    const decide = (id: string, action: string) =>
      http
        .post(`/api/sessions/${classroom.id}/participants/${id}/actions`)
        .set('Origin', origin)
        .set('Cookie', cookies)
        .send({ action });
    await decide(alice.notice.participantId, 'APPROVE').expect(200);
    await decide(alice.notice.participantId, 'REJECT').expect(409);
    await decide(bob.notice.participantId, 'REJECT').expect(200);
    const automatic = await join(auto.code);
    await db.userRole.update({
      where: { id: assignment.id },
      data: { revokedAt: new Date(), revokedBy: teacherId },
    });
    await join(classroom.code, bob.cookie);
    // Drain each ordered socket stream before asserting the absence of extra messages.
    await Promise.all(
      clients.map(
        (client) =>
          new Promise<void>((resolve) => {
            const peer = app
              .get(RealtimeServer)
              ['io']!.sockets.sockets.get(client.id!)!;
            client.once('session:ready', () => resolve());
            peer.emit('session:ready', peer.data.scope);
          }),
      ),
    );
    expect(teacher).toEqual([
      ['admission:requested', alice.notice],
      ['admission:requested', bob.notice],
      ['admission:approved', alice.notice],
      ['admission:rejected', bob.notice],
      [
        'admission:approved',
        {
          classroomSessionId: auto.id,
          participantId: (automatic.body as { participantId: string })
            .participantId,
        },
      ],
    ]);
    expect(alice.events).toEqual([['admission:approved', alice.notice]]);
    expect(bob.events).toEqual([['admission:rejected', bob.notice]]);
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
    const second = newCredential();
    const secondId = await fixtures.createParticipant({
      classroomSessionId: classroomId,
      identityReference: participantReference(second, classroomId),
      admissionState: 'PENDING',
      requestedAt: new Date(),
    });
    await expect(
      connect(
        {
          ...pending,
          participantId: secondId,
          room: 'classroom:' + classroomId,
        },
        cookie,
      ),
    ).resolves.toEqual(pending);
    await connect(pending, 'student_pending=' + second);
    expect(rooms(clients[0])).toEqual([
      `pending:${classroomId}:${participantId}`,
    ]);
    expect(rooms(clients[1])).toEqual([`pending:${classroomId}:${secondId}`]);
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
    expect(rooms(clients[clients.length - 1])).toEqual([
      'classroom:' + classroomId,
    ]);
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
