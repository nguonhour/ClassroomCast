import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { parseEnv } from 'node:util';
import { PrismaClient } from '@prisma/client';
import { hash } from '@node-rs/argon2';

export async function withBrowserStaff(
  run: (
    account: { username: string; password: string },
    db: PrismaClient,
  ) => Promise<void>,
) {
  const datasourceUrl =
    process.env.DATABASE_URL ??
    parseEnv(readFileSync(new URL('../../.env', import.meta.url), 'utf8'))
      .DATABASE_URL;
  const db = new PrismaClient({ datasourceUrl });
  const username = `browser-staff-${randomUUID()}`;
  const password = randomUUID();
  try {
    const account = await db.user.create({
      data: {
        username,
        fullName: 'Browser Test Staff',
        passwordHash: await hash(password),
        accountStatus: 'ACTIVE',
      },
    });
    try {
      await run({ username, password }, db);
    } finally {
      const userId = account.id;
      await db.$transaction([
        db.authSessionToken.deleteMany({ where: { authSession: { userId } } }),
        db.authSession.deleteMany({ where: { userId } }),
        db.userRole.deleteMany({ where: { userId } }),
        db.user.delete({ where: { id: userId } }),
      ]);
    }
  } finally {
    await db.$disconnect();
  }
}
