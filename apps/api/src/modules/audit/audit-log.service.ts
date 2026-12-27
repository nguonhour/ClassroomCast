import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import type { AuditLogEntry, AuditLogResponse } from '@classroomcast/shared';
import { PrismaService } from '../../common/database/prisma.service';

export interface AuditReader {
  id: string;
  roles: string[];
}

/**
 * What a reader may see, by role (roles-and-permissions, "View audit
 * records"): SYS everything, a teacher their own classes, NET the scopes
 * granted to them. A person with several roles sees all of those together.
 */
function visibleTo({ id, roles }: AuditReader): Prisma.AuditEventWhereInput {
  if (roles.includes('SYS')) return {};
  const allowed: Prisma.AuditEventWhereInput[] = [];
  if (roles.includes('TCH')) {
    allowed.push({ classroomSession: { teacherId: id } });
  }
  if (roles.includes('NET')) {
    allowed.push({
      scope: { grants: { some: { userId: id, revokedAt: null } } },
    });
  }
  // An empty OR matches nothing, so an unknown role sees nothing.
  return { OR: allowed };
}

@Injectable()
export class AuditLogService {
  constructor(private readonly db: PrismaService) {}

  async list(
    reader: AuditReader,
    { limit, cursor }: { limit: number; cursor?: string },
  ): Promise<AuditLogResponse> {
    const rows = await this.db.auditEvent.findMany({
      where: visibleTo(reader),
      orderBy: [{ occurredAt: 'desc' }, { id: 'desc' }],
      // One extra row shows whether there is an older page.
      take: limit + 1,
      ...(cursor && { cursor: { id: cursor }, skip: 1 }),
      select: {
        id: true,
        occurredAt: true,
        action: true,
        outcome: true,
        actorKind: true,
        actorUserId: true,
        actorReference: true,
        operationId: true,
        correctionDetails: true,
        actorUser: { select: { fullName: true } },
        classroomSession: {
          select: { id: true, title: true, teacherId: true },
        },
        scope: { select: { id: true, name: true } },
      },
    });
    const page = rows.slice(0, limit);
    return {
      entries: page.map((row) => {
        const room = row.classroomSession;
        return {
          id: row.id,
          occurredAt: row.occurredAt.toISOString(),
          action: row.action,
          outcome: row.outcome,
          actor: {
            kind: row.actorKind as AuditLogEntry['actor']['kind'],
            userId: row.actorUserId,
            name: row.actorUser?.fullName ?? row.actorReference,
          },
          classroom: room && { id: room.id, title: room.title },
          scope: row.scope,
          operationId: row.operationId,
          correctionDetails:
            room?.teacherId === reader.id && reader.roles.includes('TCH')
              ? (row.correctionDetails as AuditLogEntry['correctionDetails'])
              : null,
        };
      }),
      nextCursor: rows.length > limit ? page[page.length - 1].id : null,
    };
  }
}
