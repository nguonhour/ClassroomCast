import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import type { Request } from 'express';
import { PrismaService } from '../../common/database/prisma.service';

const TEACHER_ROLE_CODE = 'TCH';

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface AuthenticatedTeacher {
  userId: string;
  fullName: string;
}

export interface RequestWithTeacher extends Request {
  user?: {
    id?: string;
    userId?: string;
  };
  /** Server-verified active teacher populated by `TeacherSessionGuard`. */
  teacher?: AuthenticatedTeacher;
}

@Injectable()
export class TeacherSessionGuard implements CanActivate {
  constructor(private readonly prisma: PrismaService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<RequestWithTeacher>();
    const userId = request.user?.userId ?? request.user?.id;

    if (!userId || !UUID_PATTERN.test(userId)) {
      throw new UnauthorizedException('Teacher login required');
    }

    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        fullName: true,
        accountStatus: true,
        roleAssignments: {
          where: {
            revokedAt: null,
            role: {
              code: TEACHER_ROLE_CODE,
              status: 'ACTIVE',
            },
          },
          select: { id: true },
          take: 1,
        },
      },
    });

    if (!user || user.accountStatus !== 'ACTIVE') {
      throw new UnauthorizedException('Active teacher session required');
    }

    if (user.roleAssignments.length === 0) {
      throw new ForbiddenException(
        'Only teachers can request a publish media token',
      );
    }

    request.teacher = {
      userId: user.id,
      fullName: user.fullName,
    };
    return true;
  }
}
