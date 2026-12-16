import { auditClassroom } from '../audit/classroom-audit';
import type { Prisma } from '@prisma/client';
import { Injectable } from '@nestjs/common';
import { IssuedJoinCode, JoinCodeService } from './join-code.service';
import { PrismaService } from '../../common/database/prisma.service';

// Classroom states in which the join code works and can be replaced.
// TODO(D27): the classroom state vocabulary (candidate CREATED/OPEN/ENDING/
// ENDED) is not finalized; update this list if it changes.
const ACTIVE_STATES = ['CREATED', 'OPEN'];

// Attempts to draw a code no other active classroom is using. A repeat is
// very unlikely (31^6 codes), so running out means something is wrong.
const MAX_ISSUE_ATTEMPTS = 5;

export type FindByCodeResult =
  | {
      status: 'found';
      classroomSessionId: string;
      classroomState: string;
      admissionMode: string;
    }
  /** Not a code, or no classroom uses it (including a replaced code). */
  | { status: 'invalid' }
  /** The classroom is active but its code's validity period has passed. */
  | { status: 'expired' }
  /** The classroom is ending or has ended. */
  | { status: 'closed' };

export type RotateResult =
  | { status: 'rotated'; code: string; expiresAt: Date }
  /** No classroom with this id is owned by this teacher. */
  | { status: 'not_found' }
  /** The classroom is ending or has ended, so its code cannot change. */
  | { status: 'closed' };

/**
 * Join-code expiry (T88) and rotation (T89) for `ClassroomSession`.
 *
 * A code works while its classroom is active and `joinCodeExpiresAt` is
 * still ahead. Rotation replaces `joinCodeHash` and restarts the validity
 * period, so the previous code stops working at once (D02, approved
 * 2026-12-08). A valid code only locates a classroom: it is not admission
 * and grants no media access.
 */
@Injectable()
export class ClassroomCodeService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly joinCodes: JoinCodeService,
  ) {}

  /** Find the classroom a student's typed code belongs to. */
  async findByCode(input: string, now = new Date()): Promise<FindByCodeResult> {
    const hash = this.joinCodes.hash(input);
    if (hash === null) {
      return { status: 'invalid' };
    }

    const matches = await this.prisma.classroomSession.findMany({
      where: { joinCodeHash: hash },
      select: {
        id: true,
        classroomState: true,
        admissionMode: true,
        joinCodeExpiresAt: true,
      },
      orderBy: { createdAt: 'desc' },
    });

    // Codes are drawn so no two active classrooms share one (see
    // issueUnused), but ended classrooms may still hold an old match.
    const active = matches.filter((m) =>
      ACTIVE_STATES.includes(m.classroomState),
    );
    const usable = active.find((m) => m.joinCodeExpiresAt > now);
    if (usable) {
      return {
        status: 'found',
        classroomSessionId: usable.id,
        classroomState: usable.classroomState,
        admissionMode: usable.admissionMode,
      };
    }
    if (active.length > 0) {
      return { status: 'expired' };
    }
    return matches.length > 0 ? { status: 'closed' } : { status: 'invalid' };
  }

  /**
   * Replace a classroom's join code with a new one. Only the owning teacher
   * may do this, and only while the classroom is active. `validityMinutes`
   * is the period the teacher chose; without it the configured default
   * (120 minutes) applies. Throws RangeError for an out-of-range period.
   *
   * TODO(auth): `teacherId` must come from the authenticated staff session,
   * never from the request body.
   */
  async rotate(params: {
    classroomSessionId: string;
    teacherId: string;
    validityMinutes?: number;
    now?: Date;
  }): Promise<RotateResult> {
    const now = params.now ?? new Date();
    return this.prisma.$transaction(async (tx): Promise<RotateResult> => {
      const issued = await this.issueUnused(tx, now, params.validityMinutes);

      // One conditional update, so a class that ends at the same moment
      // cannot get a new code.
      const { count } = await tx.classroomSession.updateMany({
        where: {
          id: params.classroomSessionId,
          teacherId: params.teacherId,
          classroomState: { in: ACTIVE_STATES },
        },
        data: {
          joinCodeHash: issued.hash,
          joinCodeExpiresAt: issued.expiresAt,
        },
      });
      if (count === 1) {
        await auditClassroom(
          tx,
          params.teacherId,
          params.classroomSessionId,
          'ROTATE_JOIN_CODE',
        );
        return {
          status: 'rotated',
          code: issued.code,
          expiresAt: issued.expiresAt,
        };
      }

      const owned = await tx.classroomSession.findFirst({
        where: { id: params.classroomSessionId, teacherId: params.teacherId },
        select: { id: true },
      });
      return owned ? { status: 'closed' } : { status: 'not_found' };
    });
  }

  /**
   * Issue a code that no active, unexpired classroom is using, so a code
   * always finds one classroom.
   *
   * Hold the candidate lock until the caller commits the new verifier.
   */
  async issueUnused(
    tx: Prisma.TransactionClient,
    now: Date,
    validityMinutes?: number,
  ): Promise<IssuedJoinCode> {
    for (let attempt = 0; attempt < MAX_ISSUE_ATTEMPTS; attempt++) {
      const issued = this.joinCodes.issue(now, validityMinutes);
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${issued.hash}, 0))`;
      const inUse = await tx.classroomSession.count({
        where: {
          joinCodeHash: issued.hash,
          classroomState: { in: ACTIVE_STATES },
          joinCodeExpiresAt: { gt: now },
        },
      });
      if (inUse === 0) {
        return issued;
      }
    }
    throw new Error(
      `Could not draw an unused join code in ${MAX_ISSUE_ATTEMPTS} attempts`,
    );
  }
}
