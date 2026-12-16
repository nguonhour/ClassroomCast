import { Injectable } from '@nestjs/common';
import { verify } from '@node-rs/argon2';
import { PrismaService } from '../../common/database/prisma.service';

// Keep the password verification cost for unknown and passwordless accounts.
const DUMMY_HASH =
  '$argon2id$v=19$m=19456,t=2,p=1$PVaVj13U+gOUlOnRixLmxw$X3p4Vg51MRd9a3PFFOy6McM4s2VB9ARoY97rltk2ziw';

@Injectable()
export class StaffCredentialsService {
  constructor(private readonly prisma: PrismaService) {}

  async validate(username: string, password: string): Promise<string | null> {
    if (!username || !password) return null;

    // TODO(D27): use exact stored usernames until normalization is agreed.
    const user = await this.prisma.user.findUnique({
      where: { username },
      select: { id: true, accountStatus: true, passwordHash: true },
    });
    const matches = await verify(user?.passwordHash ?? DUMMY_HASH, password);
    if (!matches || !user?.passwordHash || user.accountStatus !== 'ACTIVE') {
      return null;
    }
    return user.id;
  }
}
