import { BadRequestException, Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { PrismaService } from '../../common/database/prisma.service';
@Injectable()
export class RestrictionProfilesService {
  constructor(private readonly db: PrismaService) {}
  async profiles() {
    const rows = await this.db.policyProfile.findMany({
      where: { status: 'ACTIVE' },
      orderBy: { name: 'asc' },
      select: {
        id: true,
        name: true,
        description: true,
        versions: {
          orderBy: { versionNumber: 'desc' },
          take: 1,
          select: { versionNumber: true },
        },
      },
    });
    return rows.flatMap((row) =>
      row.versions.length
        ? [
            {
              id: row.id,
              name: row.name,
              summary: row.description ?? '',
              versionNumber: row.versions[0].versionNumber,
            },
          ]
        : [],
    );
  }

  async checkProfile(tx: Prisma.TransactionClient, id?: string | null) {
    if (
      id &&
      !(await tx.policyProfile.count({
        where: { id, status: 'ACTIVE', versions: { some: {} } },
      }))
    )
      throw new BadRequestException(
        'Select an active restriction profile with a version',
      );
  }
}
