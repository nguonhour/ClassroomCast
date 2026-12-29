import type { PolicyProbeRequestNotice } from './affected-client-probe.js';

/** Selects which HttpOnly cookie to verify. Identity always comes from the server. */
export type RealtimeHandshake =
  { kind: 'staff' } | { kind: 'pending' | 'guest'; classroomId: string };

/** A notification to refetch authoritative state, never an access grant. */
export interface AdmissionNotice {
  classroomSessionId: string;
  participantId: string;
}

// TODO(D27): broadcast realtime event state vocabulary is provisional until
// D27 finalizes naming across API, database, and UI.
export type BroadcastEventState =
  'STARTING' | 'LIVE' | 'PAUSED' | 'STOPPED' | 'FAILED';

/**
 * Backend-authoritative broadcast state update emitted over Socket.IO (T16.52).
 * Clients reconcile against authoritative API status; never an access grant.
 */
export interface BroadcastStateNotice {
  classroomSessionId: string;
  broadcastId: string | null;
  state: BroadcastEventState;
  publicationVersion: number | null;
  occurredAt: string;
}

export interface RealtimeEvents {
  'attendance:changed': (notice: { classroomSessionId: string }) => void;
  'broadcast:state': (notice: BroadcastStateNotice) => void;
  'admission:requested': (notice: AdmissionNotice) => void;
  'admission:approved': (notice: AdmissionNotice) => void;
  'admission:rejected': (notice: AdmissionNotice) => void;
  'participant:joined': (notice: AdmissionNotice) => void;
  'participant:disconnected': (notice: AdmissionNotice) => void;
  'participant:removed': (notice: AdmissionNotice) => void;
  'participant:blocked': (notice: AdmissionNotice) => void;
  'session:ready': (session: RealtimeHandshake) => void;
  'session:expired': () => void;
  /** Sent only to devices selected for an affected-client probe round (T16.82). */
  'policy:probe-requested': (notice: PolicyProbeRequestNotice) => void;
}
