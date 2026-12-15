import {
  Injectable,
  type OnApplicationBootstrap,
  type OnModuleDestroy,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { HttpAdapterHost } from '@nestjs/core';
import type { Server as HttpServer } from 'node:http';
import { Server, type Socket } from 'socket.io';
import type { RealtimeEvents, RealtimeHandshake } from '@classroomcast/shared';
import { StaffAuthGuard } from '../auth/staff-auth.guard';
import { ParticipantSessionService } from '../classroom/participant-session.service';
import {
  pendingCredentialFrom,
  readCookie,
  SESSION_COOKIE,
} from '../classroom/participant-credential';
import { StudentAdmissionService } from '../classroom/student-admission.service';
import { PrismaService } from '../../prisma.service';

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
      socket.emit('session:ready', socket.data.scope);
      this.monitor(socket);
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
        const { sessionId } = socket.data;
        // A background check must not update staff lastUsedAt.
        const valid = sessionId
          ? await this.db.authSession.findFirst({
              where: {
                id: sessionId,
                userId: subjectId,
                revokedAt: null,
                expiresAt: { gt: new Date() },
                user: { accountStatus: 'ACTIVE' },
              },
              select: { id: true },
            })
          : (await this.authenticate(socket))?.subjectId === subjectId;
        if (valid && socket.connected) {
          timer = setTimeout(() => void check(), 30000);
          return;
        }
      } catch {
        // Deny access when current membership cannot be verified.
      }
      socket.disconnect(true);
    };
    timer = setTimeout(() => void check(), 30000);
    socket.once('disconnect', () => {
      clearTimeout(timer);
      clearTimeout(expiry);
    });
  }
}
