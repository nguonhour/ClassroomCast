/** Selects which HttpOnly cookie to verify. Identity always comes from the server. */
export type RealtimeHandshake =
  { kind: 'staff' } | { kind: 'pending' | 'guest'; classroomId: string };

export interface RealtimeEvents {
  'session:ready': (session: RealtimeHandshake) => void;
  'session:expired': () => void;
}
