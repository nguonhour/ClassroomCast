import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { parseEnv } from 'node:util';
import { PrismaClient } from '@prisma/client';
import { hash } from '@node-rs/argon2';

export async function classroomFixture() {
  const datasourceUrl =
    process.env.DATABASE_URL ??
    parseEnv(readFileSync(new URL('../../.env', import.meta.url), 'utf8'))
      .DATABASE_URL;
  const db = new PrismaClient({ datasourceUrl });
  const password = randomUUID();
  const owner = {
    id: randomUUID(),
    username: 'pw-owner-' + randomUUID(),
    password,
  };
  const other = {
    id: randomUUID(),
    username: 'pw-other-' + randomUUID(),
    password,
  };
  const scopeId = randomUUID();
  const profileId = randomUUID();
  const versionlessId = randomUUID();
  const profileName = 'QA profile ' + profileId;
  const userId = { in: [owner.id, other.id] };
  try {
    const passwordHash = await hash(password);
    await db.$transaction(async (tx) => {
      const role = await tx.role.findUniqueOrThrow({
        where: { code: 'TCH', status: 'ACTIVE' },
      });
      for (const { id, username } of [owner, other]) {
        await tx.user.create({
          data: {
            id,
            username,
            fullName: 'QA Teacher',
            passwordHash,
            accountStatus: 'ACTIVE',
          },
        });
        await tx.userRole.create({
          data: { userId: id, roleId: role.id, assignedBy: id },
        });
      }
      await tx.enforcementScope.create({
        data: {
          id: scopeId,
          name: 'QA scope',
          status: 'ACTIVE',
          adapterType: 'TEST',
          networkSelector: '192.0.2.0/24',
          grants: { create: { userId: owner.id, grantedBy: owner.id } },
        },
      });
      await tx.policyProfile.create({
        data: {
          id: profileId,
          name: profileName,
          status: 'ACTIVE',
          versions: {
            create: {
              versionNumber: 1,
              content: {
                defaultMode: 'ALLOW_ALL',
                blockedDomains: [],
                allowedDomains: [],
              },
            },
          },
        },
      });
      await tx.policyProfile.create({
        data: { id: versionlessId, name: 'QA unversioned', status: 'ACTIVE' },
      });
    });
  } catch (error) {
    await db.$disconnect();
    throw error;
  }
  async function cleanup() {
    const profiles = { in: [profileId, versionlessId] };
    try {
      await db.$transaction([
        db.auditEvent.deleteMany({
          where: { classroomSession: { teacherId: userId } },
        }),
        db.participant.deleteMany({
          where: { classroomSession: { teacherId: userId } },
        }),
        db.classroomSession.deleteMany({ where: { teacherId: userId } }),
        db.policyVersion.deleteMany({ where: { profileId: profiles } }),
        db.policyProfile.deleteMany({ where: { id: profiles } }),
        db.userScopeGrant.deleteMany({ where: { scopeId } }),
        db.enforcementScope.delete({ where: { id: scopeId } }),
        db.authSessionToken.deleteMany({ where: { authSession: { userId } } }),
        db.authSession.deleteMany({ where: { userId } }),
        db.userRole.deleteMany({ where: { userId } }),
        db.user.deleteMany({ where: { id: userId } }),
      ]);
    } finally {
      await db.$disconnect();
    }
  }
  return {
    db,
    owner,
    other,
    scopeId,
    profileId,
    versionlessId,
    profileName,
    cleanup,
  };
}
