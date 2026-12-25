import { GUARDS_METADATA } from '@nestjs/common/constants';
import { ForbiddenException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { ExecutionContextHost } from '@nestjs/core/helpers/execution-context-host';
import type { StaffRoleCode } from '@classroomcast/shared';
import { StaffAuthGuard } from './staff-auth.guard';
import { RequestOriginGuard } from '../../common/guards/request-origin.guard';
import { RequireStaffRole, StaffRoleGuard } from './staff-role.guard';

class ExampleController {
  @RequireStaffRole('NET')
  networkSettings(this: void) {}

  @RequireStaffRole('SYS', 'NET')
  adminPolicy(this: void) {}
}

describe('StaffRoleGuard', () => {
  const guard = new StaffRoleGuard(new Reflector());

  function check(
    roles: StaffRoleCode[],
    handler: (this: void) => void = ExampleController.prototype.networkSettings,
  ) {
    const context = new ExecutionContextHost(
      [{ user: { roles } }],
      ExampleController,
      handler,
    );
    return guard.canActivate(context);
  }

  it('allows a staff member with the required active role among several roles', () => {
    expect(check(['TCH', 'NET'])).toBe(true);
  });

  it('denies a system administrator without the required network role', () => {
    expect(() => check(['SYS'])).toThrow(ForbiddenException);
  });

  it('allows any listed role on multi-role endpoints and denies unlisted roles', () => {
    expect(check(['SYS'], ExampleController.prototype.adminPolicy)).toBe(true);
    expect(check(['NET'], ExampleController.prototype.adminPolicy)).toBe(true);
    expect(() =>
      check(['TCH'], ExampleController.prototype.adminPolicy),
    ).toThrow(ForbiddenException);
  });

  it('checks request origin before staff authentication and role', () => {
    const handler = ExampleController.prototype.networkSettings;
    expect(Reflect.getMetadata(GUARDS_METADATA, handler)).toEqual([
      RequestOriginGuard,
      StaffAuthGuard,
      StaffRoleGuard,
    ]);
  });
});
