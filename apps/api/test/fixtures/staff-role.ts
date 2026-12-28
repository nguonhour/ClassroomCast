import type { PrismaClient } from '@prisma/client';

/**
 * Gives a test user an active NET role assignment, the database record that
 * recovery transactions recheck at commit (the role catalog has no seed).
 * Returns the assignment ID so a test can revoke it.
 */
export async function assignNetRole(
  db: PrismaClient,
  userId: string,
): Promise<string> {
  const role = await db.role.upsert({
    where: { code: 'NET' },
    update: {},
    create: { code: 'NET', name: 'Network administrator', status: 'ACTIVE' },
  });
  const assignment = await db.userRole.create({
    data: { userId, roleId: role.id, assignedBy: userId },
    select: { id: true },
  });
  return assignment.id;
}
