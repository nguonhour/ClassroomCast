import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { PrismaService } from '../../common/database/prisma.service';
@Injectable()
export class NetworkScopesService {
  constructor(private readonly db: PrismaService) {}
  teacherScope(teacherId: string): Prisma.EnforcementScopeWhereInput {
    return {
      status: 'ACTIVE',
      grants: { some: { userId: teacherId, revokedAt: null } },
    };
  }

  scopes(teacherId: string) {
    return this.db.enforcementScope.findMany({
      where: {
        ...this.teacherScope(teacherId),
        classrooms: {
          none: { classroomState: { in: ['CREATED', 'OPEN', 'ENDING'] } },
        },
      },
      orderBy: { name: 'asc' },
      select: { id: true, name: true, networkSelector: true },
    });
  }
}
