import type { StaffRoleCode } from '@classroomcast/shared';

export const STAFF_ROLE_CODES: readonly StaffRoleCode[] = ['TCH', 'SYS', 'NET'];

export function getStaffRoles(roles: readonly string[]): StaffRoleCode[] {
  return STAFF_ROLE_CODES.filter((code) => roles.includes(code));
}

export function hasAnyRole(
  userRoles: readonly string[],
  allowedRoles: readonly StaffRoleCode[],
): boolean {
  return allowedRoles.some((role) => userRoles.includes(role));
}

export function getPortalPathForRole(role: StaffRoleCode): string {
  switch (role) {
    case 'TCH':
      return '/teacher';
    case 'SYS':
      return '/sys';
    case 'NET':
      return '/net';
  }
}

export function getDefaultPortalPath(roles: readonly string[]): string {
  const staffRoles = getStaffRoles(roles);
  if (staffRoles.length === 0) {
    return '/access-denied';
  }
  if (staffRoles.length === 1) {
    return getPortalPathForRole(staffRoles[0]);
  }
  return '/portal';
}

export function canAccessPath(
  roles: readonly string[],
  pathname: string,
): boolean {
  if (pathname.startsWith('/teacher')) {
    return roles.includes('TCH');
  }
  if (pathname.startsWith('/sys')) {
    return roles.includes('SYS');
  }
  if (pathname.startsWith('/net')) {
    return roles.includes('NET');
  }
  if (pathname === '/portal') {
    return getStaffRoles(roles).length > 0;
  }
  if (pathname === '/account/sessions') {
    return true;
  }
  return false;
}
