/** The defaults for new classes (D33). */
export interface AppSettings {
  /** Seats, 1 to 150. */
  defaultCapacity: number;
  defaultAdmissionMode: 'AUTO' | 'MANUAL';
  /** Whether the join form asks for a student reference. */
  askStudentReference: boolean;
}

export interface AppSettingsResponse extends AppSettings {
  updatedAt: string;
  /** `null` until someone changes the settings. */
  updatedBy: { id: string; fullName: string } | null;
}

export type UpdateAppSettingsRequest = Partial<AppSettings>;
