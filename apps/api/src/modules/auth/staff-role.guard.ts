import {
  applyDecorators,
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  UseGuards,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { StaffRoleCode } from '@classroomcast/shared';
import { StaffAuthGuard, type StaffRequest } from './staff-auth.guard';
import { RequestOriginGuard } from '../../common/guards/request-origin.guard';

const requiredRoles = Reflector.createDecorator<readonly StaffRoleCode[]>();

@Injectable()
export class StaffRoleGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const roles = this.reflector.getAllAndOverride(requiredRoles, [
      context.getHandler(),
      context.getClass(),
    ]);
    const { user } = context.switchToHttp().getRequest<StaffRequest>();
    if (!roles?.length || !roles.some((role) => user?.roles.includes(role))) {
      throw new ForbiddenException({ code: 'ACCESS_DENIED' });
    }
    return true;
  }
}

export function RequireStaffRole(
  ...roles: [StaffRoleCode, ...StaffRoleCode[]]
) {
  return applyDecorators(
    requiredRoles(roles),
    UseGuards(RequestOriginGuard, StaffAuthGuard, StaffRoleGuard),
  );
}
