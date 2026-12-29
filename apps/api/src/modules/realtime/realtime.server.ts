import {
  Injectable,
  Logger,
  type OnApplicationBootstrap,
  type OnModuleDestroy,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { HttpAdapterHost } from '@nestjs/core';
import type { Server as HttpServer } from 'node:http';
import { Server, type Socket } from 'socket.io';
import type {
  AdmissionNotice,
  BroadcastStateNotice,
  PolicyProbeRequestNotice,
  RealtimeEvents,
  RealtimeHandshake,
} from '@classroomcast/shared';
import { StaffAuthGuard } from '../auth/staff-auth.guard';
import { ParticipantSessionService } from '../participants/participant-session.service';
import {
  pendingCredentialFrom,
  readCookie,
  SESSION_COOKIE,
} from '../participants/participant-credential';
import { StudentAdmissionService } from '../admission/student-admission.service';
import { PrismaService } from '../../common/database/prisma.service';

const teacherRoom = (id: string) => 'teacher:' + id.toLowerCase();
const classroomRoom = (id: string) => 'classroom:' + id.toLowerCase();
const pendingRoom = (id: string, participant: string) =>
  `pending:${id.toLowerCase()}:${participant.toLowerCase()}`;

type Identity = {
  scope: RealtimeHandshake;
  subjectId: string;
  sessionId?: string;
  expiresAt?: number;
};
type Peer = Socket<object, RealtimeEvents, object, Identity>;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

@Injectable()
export class RealtimeServer implements OnApplicationBootstrap, OnModuleDestroy {
  private io?: Server<object, RealtimeEvents, object, Identity>;

  constructor(
    private readonly adapter: HttpAdapterHost,
    private readonly config: ConfigService,
    private readonly staff: StaffAuthGuard,
    private readonly admission: StudentAdmissionService,
    private readonly participants: ParticipantSessionService,
    private readonly db: PrismaService,
  ) {}

  onApplicationBootstrap() {
    const origin = this.config.getOrThrow<string>('WEB_ORIGIN');
    const http = this.adapter.httpAdapter.getHttpServer() as HttpServer;
    const io = new Server<object, RealtimeEvents, object, Identity>(http, {
      path: '/api/sessions/socket.io',
      serveClient: false,
      transports: ['websocket'],
      allowRequest: (req, done) => done(null, req.headers.origin === origin),
      maxHttpBufferSize: 16384,
      connectTimeout: 10000,
    });
    this.io = io;
    io.use((socket, next) => {
      void this.authenticate(socket).then(
        (identity) => {
          if (!identity) return next(new Error('UNAUTHORIZED'));
          socket.data = identity;
          next();
        },
        () => next(new Error('UNAUTHORIZED')),
      );
    });
    io.on('connection', (socket) => {
      void this.initializeRooms(socket).catch(() => socket.disconnect(true));
    });
  }

  onModuleDestroy() {
    this.io?.disconnectSockets(true);
    this.io?.engine.close();
  }

  private async authenticate(socket: Peer): Promise<Identity | null> {
    const { kind, classroomId }: Record<string, unknown> =
      socket.handshake.auth;
    const cookies = socket.handshake.headers.cookie;
    if (kind === 'staff') {
      const { user, sessionId, authMetadata } =
        await this.staff.authenticate(cookies);
      return {
        scope: { kind },
        subjectId: user.id,
        sessionId,
        expiresAt: Math.min(
          Date.parse(authMetadata.accessExpiresAt),
          Date.parse(authMetadata.sessionExpiresAt),
        ),
      };
    }
    if (typeof classroomId !== 'string' || !uuid.test(classroomId)) return null;
    if (kind === 'pending') {
      const credential = pendingCredentialFrom(cookies);
      if (!credential) return null;
      const row = await this.admission.status({
        credential,
        classroomSessionId: classroomId,
      });
      if (
        row.status !== 'found' ||
        row.admissionState !== 'PENDING' ||
        row.classState === 'ENDED'
      )
        return null;
      return { scope: { kind, classroomId }, subjectId: row.participantId };
    }
    if (kind !== 'guest') return null;
    const token = readCookie(cookies, SESSION_COOKIE);
    const claims = token && this.participants.verifyWithExpiry(token);
    if (!claims || claims.classroomSessionId !== classroomId) return null;
    const row = await this.db.participant.findFirst({
      where: {
        id: claims.participantId,
        classroomSessionId: classroomId,
        admissionState: 'ADMITTED',
        classroomSession: { classroomState: 'OPEN' },
      },
      select: { id: true },
    });
    return (
      row && {
        scope: { kind, classroomId },
        subjectId: row.id,
        expiresAt: claims.expiresAt,
      }
    );
  }

  /** Attendance remains editable after a class ends, outside its live room. */
  async notifyAttendance(classroomSessionId: string) {
    if (!this.io) return;
    const peers = [...this.io.sockets.sockets.values()].filter(
      (peer) => peer.data.scope.kind === 'staff' && peer.data.sessionId,
    );
    if (!peers.length) return;
    try {
      const sessions = await this.db.authSession.findMany({
        where: {
          id: { in: peers.map((peer) => peer.data.sessionId!) },
          revokedAt: null,
          expiresAt: { gt: new Date() },
          user: {
            accountStatus: 'ACTIVE',
            classroomSessions: { some: { id: classroomSessionId } },
            roleAssignments: {
              some: {
                revokedAt: null,
                role: { code: 'TCH', status: 'ACTIVE' },
              },
            },
          },
        },
        select: { id: true },
      });
      const allowed = new Set(sessions.map(({ id }) => id));
      for (const peer of peers) {
        if (
          peer.connected &&
          allowed.has(peer.data.sessionId!) &&
          (peer.data.expiresAt ?? 0) > Date.now()
        )
          peer.emit('attendance:changed', { classroomSessionId });
      }
    } catch {
      Logger.warn(
        'Attendance notification could not verify staff sessions',
        'RealtimeServer',
      );
    }
  }

  async notifyAdmission(
    event:
      | 'admission:requested'
      | 'admission:approved'
      | 'admission:rejected'
      | 'participant:joined'
      | 'participant:disconnected'
      | 'participant:removed'
      | 'participant:blocked',
    { classroomSessionId, participantId }: AdmissionNotice,
  ) {
    const io = this.io;
    if (!io) return;
    if (event === 'admission:approved')
      await this.notifyAttendance(classroomSessionId);
    // Build an allowlisted payload. Join results also contain private credentials.
    const notice = { classroomSessionId, participantId };
    if (event.startsWith('participant:')) {
      // Guest sockets join this room only after admission and server-side
      // verification. Pending guests never join it.
      io.to(`classroom:${classroomSessionId}`).emit(event, notice);
    }
    if (event === 'admission:approved' || event === 'admission:rejected') {
      io.to(pendingRoom(classroomSessionId, participantId)).emit(event, notice);
    }

    // A session or teacher role may have been revoked since the last timer check.
    const room = teacherRoom(classroomSessionId);
    const members = io.sockets.adapter.rooms.get(room);
    if (!members) return;
    await Promise.all(
      [...members].map(async (id) => {
        const peer = io.sockets.sockets.get(id);
        if (!peer || peer.data.scope.kind !== 'staff') return;
        await this.syncTeacherRooms(peer);
        if (peer.connected && peer.rooms.has(room)) peer.emit(event, notice);
      }),
    );
  }

  /** Broadcast allowlisted participant lifecycle notices to the owner's rooms. */
  async notifyParticipant(
    event:
      | 'participant:joined'
      | 'participant:disconnected'
      | 'participant:removed'
      | 'participant:blocked',
    notice: AdmissionNotice,
  ) {
    return this.notifyAdmission(event, notice);
  }

  /**
   * Participant ids of guests with a live socket in the classroom room. Only
   * server-verified admitted guests join that room; callers still re-check
   * admission in the database (T16.82).
   */
  connectedAdmittedParticipants(classroomSessionId: string): string[] {
    const io = this.io;
    if (!io) return [];
    const members = io.sockets.adapter.rooms.get(
      classroomRoom(classroomSessionId),
    );
    if (!members) return [];
    const ids = new Set<string>();
    for (const socketId of members) {
      const peer = io.sockets.sockets.get(socketId);
      if (peer?.connected && peer.data.scope.kind === 'guest') {
        ids.add(peer.data.subjectId);
      }
    }
    return [...ids];
  }

  /** Ask only the selected participants' sockets to run a probe (T16.82). */
  requestPolicyProbe(
    participantIds: readonly string[],
    notice: PolicyProbeRequestNotice,
  ): void {
    const io = this.io;
    if (!io) return;
    const selected = new Set(participantIds);
    const members = io.sockets.adapter.rooms.get(
      classroomRoom(notice.classroomSessionId),
    );
    if (!members) return;
    const payload: PolicyProbeRequestNotice = {
      classroomSessionId: notice.classroomSessionId,
      roundId: notice.roundId,
      expiresAt: notice.expiresAt,
    };
    for (const socketId of members) {
      const peer = io.sockets.sockets.get(socketId);
      if (
        peer?.connected &&
        peer.data.scope.kind === 'guest' &&
        selected.has(peer.data.subjectId)
      ) {
        peer.emit('policy:probe-requested', payload);
      }
    }
  }

  /**
   * Emits a backend-authoritative broadcast state update (T16.52) to the
   * classroom's admitted guests (`classroom:<id>`) and re-verified owning
   * teacher sockets (`teacher:<id>`). Never sends to pending guests or other
   * classrooms, and omits all credentials/tokens.
   */
  async notifyBroadcastState(payload: BroadcastStateNotice) {
    const io = this.io;
    if (!io) return;

    const notice: BroadcastStateNotice = {
      classroomSessionId: payload.classroomSessionId,
      broadcastId: payload.broadcastId,
      state: payload.state,
      publicationVersion: payload.publicationVersion,
      occurredAt: payload.occurredAt,
    };

    io.to(classroomRoom(payload.classroomSessionId)).emit(
      'broadcast:state',
      notice,
    );

    const room = teacherRoom(payload.classroomSessionId);
    const members = io.sockets.adapter.rooms.get(room);
    if (!members) return;
    await Promise.all(
      [...members].map(async (id) => {
        const peer = io.sockets.sockets.get(id);
        if (!peer || peer.data.scope.kind !== 'staff') return;
        await this.syncTeacherRooms(peer);
        if (peer.connected && peer.rooms.has(room)) {
          peer.emit('broadcast:state', notice);
        }
      }),
    );
  }

  private async initializeRooms(socket: Peer) {
    const { scope, subjectId } = socket.data;
    if (scope.kind === 'staff') {
      await this.syncTeacherRooms(socket);
    } else {
      // Only verified identities reach this point. Never accept a client room name.
      await socket.join(
        scope.kind === 'pending'
          ? pendingRoom(scope.classroomId, subjectId)
          : classroomRoom(scope.classroomId),
      );
    }
    if (!socket.connected) return;
    socket.emit('session:ready', scope);
    this.monitor(socket);
  }

  // Serialize lifecycle and timer checks so an older lookup cannot restore access.
  private readonly updates = new WeakMap<Peer, Promise<void>>();

  async refreshTeacherRooms(teacherId: string) {
    if (!this.io) return;
    const jobs: Promise<void>[] = [];
    for (const peer of this.io.sockets.sockets.values()) {
      if (peer.data.scope.kind === 'staff' && peer.data.subjectId === teacherId)
        jobs.push(this.syncTeacherRooms(peer));
    }
    await Promise.all(jobs);
  }

  private syncTeacherRooms(socket: Peer) {
    const update = (this.updates.get(socket) ?? Promise.resolve())
      .then(() => this.updateTeacherRooms(socket))
      .catch(() => {
        socket.disconnect(true);
      });
    this.updates.set(socket, update);
    return update;
  }

  private async updateTeacherRooms(socket: Peer) {
    const { sessionId, subjectId, expiresAt } = socket.data;
    if (!sessionId || !expiresAt || expiresAt <= Date.now())
      return void socket.disconnect(true);
    const ownedClassrooms = {
      where: {
        classroomState: { in: ['CREATED', 'OPEN'] },
        teacher: {
          roleAssignments: {
            some: { revokedAt: null, role: { code: 'TCH', status: 'ACTIVE' } },
          },
        },
      },
      select: { id: true },
    };
    // Background checks must not extend staff activity.
    const session = await this.db.authSession.findFirst({
      where: {
        id: sessionId,
        userId: subjectId,
        revokedAt: null,
        expiresAt: { gt: new Date() },
        user: { accountStatus: 'ACTIVE' },
      },
      select: { user: { select: { classroomSessions: ownedClassrooms } } },
    });
    if (!socket.connected) return;
    if (!session || expiresAt <= Date.now())
      return void socket.disconnect(true);
    const allowed = new Set(
      session.user.classroomSessions.map(({ id }) => teacherRoom(id)),
    );
    for (const room of socket.rooms) {
      if (room.startsWith('teacher:') && !allowed.has(room))
        await socket.leave(room);
    }
    if (allowed.size) await socket.join([...allowed]);
  }

  private monitor(socket: Peer) {
    const { expiresAt, subjectId } = socket.data;
    const expiry =
      expiresAt === undefined
        ? undefined
        : setTimeout(
            () => {
              socket.emit('session:expired');
              socket.disconnect(true);
            },
            Math.max(0, expiresAt - Date.now()),
          );
    // Recheck revocation even when an idle connection sends no packets.
    let timer: NodeJS.Timeout;
    const check = async () => {
      try {
        if (socket.data.scope.kind === 'staff') {
          await this.syncTeacherRooms(socket);
        } else if ((await this.authenticate(socket))?.subjectId !== subjectId) {
          socket.disconnect(true);
        }
        if (socket.connected) timer = setTimeout(() => void check(), 30000);
      } catch {
        socket.disconnect(true);
      }
    };
    timer = setTimeout(() => void check(), 30000);
    socket.once('disconnect', () => {
      clearTimeout(timer);
      clearTimeout(expiry);
    });
  }
}
