import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type {
  BroadcastOperationSummary,
  ParticipantRoomRevocationOutcome,
  RevokeParticipantMediaResponse,
} from '@classroomcast/shared';
import { PrismaService } from '../../common/database/prisma.service';
import { LiveKitRoomService } from '../../adapters/livekit/livekit-room.service';
import type { AuthenticatedTeacher } from '../auth/teacher-session.guard';
import { withClassroomLock } from './with-classroom-lock';
import { recordAudit } from '../audit/audit.service';

export const REVOKE_ACTION = 'REVOKE_PARTICIPANT_MEDIA';
const MAX_OPERATION_ID_LENGTH = 128;

// TODO(D27): participant admission state vocabulary is not finalized; update
// this list if state names change.
const REVOCABLE_ADMISSION_STATES: readonly string[] = ['REMOVED', 'BLOCKED'];

interface OperationRow {
  id: string;
  operationId: string;
  action: string;
  progressState: string;
  resultState: string;
  requestedVersion: number | null;
  completedAt: Date | null;
}

function toOperationSummary(row: OperationRow): BroadcastOperationSummary {
  return {
    id: row.id,
    operationId: row.operationId,
    action: row.action,
    progressState: row.progressState,
    resultState: row.resultState,
    requestedVersion: row.requestedVersion,
    completedAt: row.completedAt ? row.completedAt.toISOString() : null,
  };
}

/**
 * Executes F08 / D23 participant media revocation (T16.06–T16.08):
 *
 * 1. Revokes viewing grants (T16.06): under the classroom lock, confirms the
 *    participant is `REMOVED` or `BLOCKED` and marks all active `SUBSCRIBE`
 *    `MediaGrant` rows revoked so no fresh subscribe token can be minted.
 * 2. Terminates participant media (T16.07): outside the database transaction,
 *    disconnects the participant from every active LiveKit room for the class
 *    via `removeParticipant` without disturbing the classroom or broadcast.
 * 3. Verifies termination (T16.08): confirms with LiveKit (`getParticipant`
 *    returning `not_found`) that the participant is absent from every targeted
 *    room. Marks `Participant.connectionState = 'DISCONNECTED'` and records
 *    `CONFIRMED` only after verification succeeds; otherwise records
 *    `UNRESOLVED` in `ClassOperation` and `AuditEvent` for safe retry.
 */
@Injectable()
export class ParticipantMediaRevocationService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly livekitRooms: LiveKitRoomService,
  ) {}

  async revokeParticipantMedia(params: {
    classroomSessionId: string;
    participantId: string;
    teacher: AuthenticatedTeacher;
    operationId: string;
    now?: Date;
  }): Promise<RevokeParticipantMediaResponse> {
    const operationId = params.operationId.trim();
    if (!operationId || operationId.length > MAX_OPERATION_ID_LENGTH) {
      throw new BadRequestException(
        `operationId must be a non-empty string up to ${MAX_OPERATION_ID_LENGTH} characters`,
      );
    }

    const now = params.now ?? new Date();
    const classroom = await this.prisma.classroomSession.findUnique({
      where: { id: params.classroomSessionId },
      select: {
        id: true,
        teacherId: true,
        classroomState: true,
      },
    });

    if (!classroom) {
      throw new NotFoundException('Classroom session not found');
    }

    if (classroom.teacherId !== params.teacher.userId) {
      throw new ForbiddenException(
        'Only the owning teacher can revoke participant media in this classroom',
      );
    }

    const participant = await this.prisma.participant.findFirst({
      where: {
        id: params.participantId,
        classroomSessionId: classroom.id,
      },
      select: {
        id: true,
        admissionState: true,
        connectionState: true,
      },
    });

    if (!participant) {
      throw new NotFoundException('Participant not found in this classroom');
    }

    // Idempotency check (docs/architecture/05-api-design.md §3).
    const existingOperation = await this.prisma.classOperation.findUnique({
      where: {
        classroomSessionId_operationId: {
          classroomSessionId: classroom.id,
          operationId,
        },
      },
      select: {
        id: true,
        operationId: true,
        action: true,
        participantId: true,
        progressState: true,
        resultState: true,
        requestedVersion: true,
        completedAt: true,
      },
    });

    if (existingOperation) {
      if (
        existingOperation.action !== REVOKE_ACTION ||
        existingOperation.participantId !== participant.id
      ) {
        throw new ConflictException(
          'Operation ID was already used for a different action or participant',
        );
      }

      return {
        classroomSessionId: classroom.id,
        participantId: participant.id,
        admissionState: participant.admissionState,
        connectionState: participant.connectionState,
        revokedGrantCount: 0,
        revocationStatus:
          existingOperation.resultState === 'CONFIRMED'
            ? 'CONFIRMED'
            : 'UNRESOLVED',
        rooms: [],
        operation: toOperationSummary(existingOperation),
        idempotentReplay: true,
      };
    }

    // Step 1 (T16.06): under the classroom lock, confirm the participant is
    // REMOVED or BLOCKED and revoke all active viewing grants before calling
    // LiveKit so the participant cannot race to mint a fresh subscribe token.
    const prepared = await withClassroomLock(
      this.prisma,
      classroom.id,
      async (tx) => {
        const lockedParticipant = await tx.participant.findFirst({
          where: {
            id: participant.id,
            classroomSessionId: classroom.id,
          },
          select: {
            id: true,
            admissionState: true,
            connectionState: true,
          },
        });

        if (!lockedParticipant) {
          throw new NotFoundException(
            'Participant not found in this classroom',
          );
        }

        if (
          !REVOCABLE_ADMISSION_STATES.includes(lockedParticipant.admissionState)
        ) {
          throw new ConflictException(
            'Only a removed or blocked participant can have media revoked',
          );
        }

        // TODO(CR-02): media_grants persistence is provisional pending CR-02
        // approval; Participant.admissionState remains authoritative.
        const activeGrants = await tx.mediaGrant.findMany({
          where: {
            classroomSessionId: classroom.id,
            participantId: participant.id,
            permission: 'SUBSCRIBE',
            revokedAt: null,
          },
          select: {
            id: true,
            sfuIdentity: true,
            issuedAt: true,
            broadcastSession: {
              select: { sfuRoomReference: true },
            },
          },
        });

        let revokedGrantCount = 0;
        if (activeGrants.length > 0) {
          const revocationTimestamp = activeGrants.reduce(
            (latest, grant) =>
              grant.issuedAt > latest ? grant.issuedAt : latest,
            now,
          );
          const updatedGrants = await tx.mediaGrant.updateMany({
            where: {
              id: { in: activeGrants.map((grant) => grant.id) },
              revokedAt: null,
            },
            data: { revokedAt: revocationTimestamp },
          });
          revokedGrantCount = updatedGrants.count;
        }

        const activeBroadcasts = await tx.broadcastSession.findMany({
          where: {
            classroomSessionId: classroom.id,
            endedAt: null,
          },
          select: { sfuRoomReference: true },
        });

        const roomSet = new Set<string>();
        for (const broadcast of activeBroadcasts) {
          const ref = broadcast.sfuRoomReference.trim();
          if (ref) {
            roomSet.add(ref);
          }
        }
        for (const grant of activeGrants) {
          const ref = grant.broadcastSession?.sfuRoomReference?.trim();
          if (ref) {
            roomSet.add(ref);
          }
        }
        // Always include the deterministic classroom room so a participant who
        // joined the room before/around a broadcast change is still kicked.
        roomSet.add(`classroom-${classroom.id}`);

        const identitySet = new Set<string>([`student:${participant.id}`]);
        for (const grant of activeGrants) {
          const identity = grant.sfuIdentity.trim();
          if (identity) {
            identitySet.add(identity);
          }
        }

        return {
          admissionState: lockedParticipant.admissionState,
          connectionState: lockedParticipant.connectionState,
          revokedGrantCount,
          roomNames: [...roomSet],
          identities: [...identitySet],
        };
      },
    );

    // Step 2 (T16.07) & Step 3 (T16.08): disconnect the participant from each
    // target LiveKit room and verify absence outside the database transaction
    // so SFU latency never holds PostgreSQL locks.
    const rooms: ParticipantRoomRevocationOutcome[] = [];
    for (const roomName of prepared.roomNames) {
      for (const participantIdentity of prepared.identities) {
        const revocation = await this.livekitRooms.revokeParticipant({
          roomName,
          participantIdentity,
        });

        if (revocation.status !== 'revoked') {
          rooms.push({
            roomName,
            participantIdentity,
            status: 'unresolved',
            reason: revocation.reason,
          });
          continue;
        }

        const absence = await this.livekitRooms.verifyParticipantAbsent({
          roomName,
          participantIdentity,
        });

        if (absence.status === 'absent') {
          rooms.push({
            roomName,
            participantIdentity,
            status: 'terminated',
          });
        } else {
          rooms.push({
            roomName,
            participantIdentity,
            status: 'unresolved',
            reason: absence.reason,
          });
        }
      }
    }

    const confirmedTerminated = rooms.every(
      (room) => room.status === 'terminated',
    );
    const resultState = confirmedTerminated ? 'CONFIRMED' : 'UNRESOLVED';
    const progressState = confirmedTerminated ? 'COMPLETED' : 'FAILED';

    return this.prisma.$transaction(async (tx) => {
      let finalConnectionState = prepared.connectionState;

      if (confirmedTerminated) {
        // Mark participant DISCONNECTED only after LiveKit confirms absence,
        // without deleting the row or altering admissionState (D24).
        await tx.participant.updateMany({
          where: {
            id: participant.id,
            classroomSessionId: classroom.id,
            admissionState: { in: [...REVOCABLE_ADMISSION_STATES] },
          },
          data: {
            connectionState: 'DISCONNECTED',
            lastSeenAt: now,
          },
        });
        finalConnectionState = 'DISCONNECTED';
      }

      // Participant-targeted operation: participantId is set and
      // broadcastSessionId is null (matches class_operation_target_xor_ck).
      const operation = await tx.classOperation.create({
        data: {
          classroomSessionId: classroom.id,
          participantId: participant.id,
          broadcastSessionId: null,
          operationId,
          action: REVOKE_ACTION,
          progressState,
          resultState,
          requestedVersion: null,
          startedAt: now,
          completedAt: now,
          verifiedAt: confirmedTerminated ? now : null,
        },
        select: {
          id: true,
          operationId: true,
          action: true,
          progressState: true,
          resultState: true,
          requestedVersion: true,
          completedAt: true,
        },
      });

      await recordAudit(tx, {
        actorKind: 'USER',
        actorUserId: params.teacher.userId,
        action: REVOKE_ACTION,
        outcome: resultState,
        classroomSessionId: classroom.id,
        operationId,
        occurredAt: now,
      });

      return {
        classroomSessionId: classroom.id,
        participantId: participant.id,
        admissionState: prepared.admissionState,
        connectionState: finalConnectionState,
        revokedGrantCount: prepared.revokedGrantCount,
        revocationStatus: resultState,
        rooms,
        operation: toOperationSummary(operation),
        idempotentReplay: false,
      };
    });
  }
}
