import {
  ExecutionContext,
  ForbiddenException,
  UnauthorizedException,
} from '@nestjs/common';
import type { PrismaService } from '../../common/database/prisma.service';
import {
  TeacherSessionGuard,
  type RequestWithTeacher,
} from './teacher-session.guard';

const TEACHER_ID = '11111111-1111-4111-8111-111111111111';

function createContext(request: Partial<RequestWithTeacher>): ExecutionContext {
  return {
    switchToHttp: () => ({
      getRequest: () => request,
    }),
  } as unknown as ExecutionContext;
}

describe('TeacherSessionGuard', () => {
  let prisma: { user: { findUnique: jest.Mock } };
  let guard: TeacherSessionGuard;

  beforeEach(() => {
    prisma = {
      user: {
        findUnique: jest.fn(),
      },
    };
    guard = new TeacherSessionGuard(prisma as unknown as PrismaService);
  });

  it('rejects requests without an authenticated user with 401', async () => {
    const context = createContext({});

    await expect(guard.canActivate(context)).rejects.toThrow(
      UnauthorizedException,
    );
    expect(prisma.user.findUnique).not.toHaveBeenCalled();
  });

  it('rejects requests with a non-UUID user id with 401', async () => {
    const context = createContext({ user: { userId: 'not-a-uuid' } });

    await expect(guard.canActivate(context)).rejects.toThrow(
      UnauthorizedException,
    );
    expect(prisma.user.findUnique).not.toHaveBeenCalled();
  });

  it('rejects disabled accounts with 401', async () => {
    prisma.user.findUnique.mockResolvedValue({
      id: TEACHER_ID,
      fullName: 'Disabled Teacher',
      accountStatus: 'DISABLED',
      roleAssignments: [{ id: 'role-assignment-1' }],
    });

    const context = createContext({ user: { userId: TEACHER_ID } });

    await expect(guard.canActivate(context)).rejects.toThrow(
      UnauthorizedException,
    );
  });

  it('rejects logged-in non-teacher accounts (e.g. SYS or NET without TCH) with 403', async () => {
    prisma.user.findUnique.mockResolvedValue({
      id: TEACHER_ID,
      fullName: 'Dev System Administrator',
      accountStatus: 'ACTIVE',
      roleAssignments: [],
    });

    const context = createContext({ user: { userId: TEACHER_ID } });

    await expect(guard.canActivate(context)).rejects.toThrow(
      ForbiddenException,
    );
  });

  it('allows an active logged-in teacher and attaches request.teacher', async () => {
    prisma.user.findUnique.mockResolvedValue({
      id: TEACHER_ID,
      fullName: 'Dev Teacher',
      accountStatus: 'ACTIVE',
      roleAssignments: [{ id: 'role-assignment-1' }],
    });

    const request: Partial<RequestWithTeacher> = {
      user: { userId: TEACHER_ID },
    };
    const context = createContext(request);

    await expect(guard.canActivate(context)).resolves.toBe(true);
    expect(request.teacher).toEqual({
      userId: TEACHER_ID,
      fullName: 'Dev Teacher',
    });
  });
});
