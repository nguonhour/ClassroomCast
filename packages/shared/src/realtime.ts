/** Selects which HttpOnly cookie to verify. Identity always comes from the server. */
export type RealtimeHandshake =
  { kind: 'staff' } | { kind: 'pending' | 'guest'; classroomId: string };

/** A notification to refetch authoritative state, never an access grant. */
export interface AdmissionNotice {
  classroomSessionId: string;
  participantId: string;
}

export interface RealtimeEvents {
  'admission:requested': (notice: AdmissionNotice) => void;
  'admission:approved': (notice: AdmissionNotice) => void;
  'admission:rejected': (notice: AdmissionNotice) => void;
  'participant:joined': (notice: AdmissionNotice) => void;
  'participant:disconnected': (notice: AdmissionNotice) => void;
  'participant:removed': (notice: AdmissionNotice) => void;
  'participant:blocked': (notice: AdmissionNotice) => void;
  'session:ready': (session: RealtimeHandshake) => void;
  'session:expired': () => void;
}
