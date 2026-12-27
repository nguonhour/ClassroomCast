/** One audit record as a permitted reader sees it. */
export interface AuditLogEntry {
  id: string;
  occurredAt: string;
  action: string;
  outcome: string;
  actor: {
    kind: 'USER' | 'SYSTEM' | 'SERVICE';
    userId: string | null;
    /** The person's full name, or the system or service that acted. */
    name: string | null;
  };
  classroom: { id: string; title: string } | null;
  scope: { id: string; name: string } | null;
  operationId: string | null;
  /** Attendance corrections, for that class's teacher only. */
  correctionDetails: {
    rosterEntryId: string;
    oldStatus: string;
    newStatus: string;
    reason: string;
  } | null;
}

export interface AuditLogResponse {
  entries: AuditLogEntry[];
  /** Pass as `cursor` for the next older page; `null` on the last one. */
  nextCursor: string | null;
}
