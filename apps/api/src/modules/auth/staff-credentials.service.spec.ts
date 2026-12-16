import { Test } from '@nestjs/testing';
import { hash } from '@node-rs/argon2';
import { PrismaService } from '../../common/database/prisma.service';
import { StaffCredentialsService } from './staff-credentials.service';

describe('StaffCredentialsService', () => {
  const findUnique = jest.fn();
  const password = 'test-password-only';
  let passwordHash: string;
  let service: StaffCredentialsService;

  beforeAll(async () => {
    passwordHash = await hash(password);
    const moduleRef = await Test.createTestingModule({
      providers: [
        StaffCredentialsService,
        { provide: PrismaService, useValue: { user: { findUnique } } },
      ],
    }).compile();
    service = moduleRef.get(StaffCredentialsService);
  });

  it('returns the active staff ID for a matching password', async () => {
    findUnique.mockResolvedValue({
      id: 'staff',
      accountStatus: 'ACTIVE',
      passwordHash,
    });
    await expect(service.validate('Teacher', password)).resolves.toBe('staff');
    expect(findUnique).toHaveBeenCalledWith(
      expect.objectContaining({ where: { username: 'Teacher' } }),
    );
  });

  it.each([
    ['wrong password', 'ACTIVE', 'wrong'],
    ['disabled account', 'DISABLED', password],
  ])('rejects %s', async (_reason, accountStatus, suppliedPassword) => {
    findUnique.mockResolvedValue({ id: 'staff', accountStatus, passwordHash });
    await expect(
      service.validate('teacher', suppliedPassword),
    ).resolves.toBeNull();
  });

  it.each([null, { id: 'staff', accountStatus: 'ACTIVE', passwordHash: null }])(
    'rejects a missing account or missing password hash',
    async (user) => {
      findUnique.mockResolvedValue(user);
      await expect(service.validate('teacher', password)).resolves.toBeNull();
    },
  );
});
