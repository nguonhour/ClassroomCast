import type { Prisma } from '@prisma/client';
import type { PrismaService } from '../../common/database/prisma.service';

// Concurrent viewers may read together. Closing must wait for in-flight
// credential issuance, and later issuers must see the committed state.
export function withClassroomLock<T>(
  db: PrismaService,
  id: string,
  work: (tx: Prisma.TransactionClient) => Promise<T>,
) {
  return db.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM classroom_sessions WHERE id = ${id}::uuid FOR SHARE`;
    return work(tx);
  });
}
