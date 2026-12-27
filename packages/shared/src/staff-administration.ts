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
