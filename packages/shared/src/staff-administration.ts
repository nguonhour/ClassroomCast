export type InitialStaffRole = 'TCH' | 'NET';

export interface CreateStaffRequest {
  username: string;
  fullName: string;
  email?: string;
  password: string;
  roles: InitialStaffRole[];
}

export interface CreatedStaffRecord {
  id: string;
  username: string;
  fullName: string;
  email: string | null;
  accountStatus: 'ACTIVE';
  roles: InitialStaffRole[];
}

export interface StaffAccountRecord {
  id: string;
  username: string | null;
  fullName: string;
  email: string | null;
  accountStatus: 'ACTIVE' | 'DISABLED';
  // TODO(D01): the role catalog is unresolved, so this stays string[].
  roles: string[];
}

/** Only these fields can be edited. A `null` email removes it. */
export interface UpdateStaffRequest {
  fullName?: string;
  email?: string | null;
}

/** The TCH and NET roles the account should hold. SYS is never changed. */
export interface AssignStaffRolesRequest {
  roles: InitialStaffRole[];
}
