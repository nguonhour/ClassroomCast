import { Injectable } from '@nestjs/common';
import type {
  AdmissionState,
  ConnectionState,
  ParticipantListResponse,
  ParticipantSummary,
} from '@classroomcast/shared';
import type { Prisma } from '@prisma/client';
import { PrismaService } from '../../common/database/prisma.service';
import {
  containsText,
  pageArgs,
  toPage,
  type SearchQuery,
} from '../../common/pagination/page';
import {
  mediaAccessOf,
  MEDIA_ENDING_OPERATIONS,
} from './participant-removal.service';

export type ParticipantQuery = SearchQuery & {
  admissionState?: AdmissionState;
  connectionState?: ConnectionState;
};

type Access = { status: 'not_found' } | { status: 'not_owner' };

/** Never select `identityReference`: it is the browser's block key. */
const SUMMARY = {
  id: true,
  displayName: true,
  admissionState: true,
  connectionState: true,
  requestedAt: true,
  admittedAt: true,
  rejectedAt: true,
  removedAt: true,
  blockedAt: true,
  lastSeenAt: true,
} satisfies Prisma.ParticipantSelect;

type SummaryRow = Prisma.ParticipantGetPayload<{ select: typeof SUMMARY }>;

const iso = (value: Date | null) => (value ? value.toISOString() : null);

type MediaAccessById = Map<string, ParticipantSummary['mediaAccess']>;

function toSummary(
  row: SummaryRow,
  mediaAccess: MediaAccessById,
): ParticipantSummary {
  return {
    participantId: row.id,
    displayName: row.displayName,
    admissionState: row.admissionState as AdmissionState,
    connectionState: row.connectionState as ConnectionState,
    requestedAt: row.requestedAt.toISOString(),
    admittedAt: iso(row.admittedAt),
    rejectedAt: iso(row.rejectedAt),
    removedAt: iso(row.removedAt),
    blockedAt: iso(row.blockedAt),
    lastSeenAt: iso(row.lastSeenAt),
    mediaAccess: mediaAccess.get(row.id) ?? null,
  };
}

/**
 * The owning teacher reads the participants of a class (T16.01) or one of
 * them (T16.02). The staff role is checked by the controller guard first.
 */
@Injectable()
export class ParticipantDirectoryService {
  constructor(private readonly prisma: PrismaService) {}

  /** One page of the class (T21.02, T21.03). */
  async list(params: {
    teacherId: string;
    classroomSessionId: string;
    query: ParticipantQuery;
  }): Promise<({ status: 'ok' } & ParticipantListResponse) | Access> {
    const denied = await this.checkOwner(params);
    if (denied) return denied;

    const { classroomSessionId, query } = params;
    const where = {
      classroomSessionId,
      displayName: containsText(query.q),
      admissionState: query.admissionState,
      connectionState: query.connectionState,
    } satisfies Prisma.ParticipantWhereInput;
    const [found, total, media] = await Promise.all([
      this.prisma.participant.findMany({
        where,
        orderBy: [{ requestedAt: 'asc' }, { id: 'asc' }],
        select: SUMMARY,
        ...pageArgs(query),
      }),
      this.prisma.participant.count({ where }),
      this.latestMediaAccess(classroomSessionId),
    ]);
    const { rows, nextCursor } = toPage(found, query);
    return {
      status: 'ok',
      participants: rows.map((row) => toSummary(row, media)),
      total,
      nextCursor,
    };
  }

  async get(params: {
    teacherId: string;
    classroomSessionId: string;
    participantId: string;
  }): Promise<{ status: 'ok'; participant: ParticipantSummary } | Access> {
    const denied = await this.checkOwner(params);
    if (denied) return denied;

    const row = await this.prisma.participant.findFirst({
      where: {
        id: params.participantId,
        classroomSessionId: params.classroomSessionId,
      },
      select: SUMMARY,
    });
    if (!row) return { status: 'not_found' };
    const media = await this.latestMediaAccess(
      params.classroomSessionId,
      row.id,
    );
    return { status: 'ok', participant: toSummary(row, media) };
  }

  /** Latest remove, block or revoke outcome per participant (D23). */
  private async latestMediaAccess(
    classroomSessionId: string,
    participantId?: string,
  ): Promise<MediaAccessById> {
    const operations = await this.prisma.classOperation.findMany({
      where: {
        classroomSessionId,
        action: { in: [...MEDIA_ENDING_OPERATIONS] },
        ...(participantId
          ? { participantId }
          : { participantId: { not: null } }),
      },
      orderBy: { startedAt: 'desc' },
      distinct: ['participantId'],
      select: {
        participantId: true,
        resultState: true,
        externalOperationReference: true,
      },
    });
    return new Map(
      operations.map((operation) => [
        operation.participantId!,
        mediaAccessOf(operation),
      ]),
    );
  }

  private async checkOwner(params: {
    teacherId: string;
    classroomSessionId: string;
  }): Promise<Access | null> {
    const classroom = await this.prisma.classroomSession.findUnique({
      where: { id: params.classroomSessionId },
      select: { teacherId: true },
    });
    if (!classroom) return { status: 'not_found' };
    if (classroom.teacherId !== params.teacherId) {
      return { status: 'not_owner' };
    }
    return null;
  }
}
