export type MediaTokenRole = 'publisher' | 'subscriber';

export interface MediaTokenResponse<
  TRole extends MediaTokenRole = MediaTokenRole,
> {
  token: string;
  livekitUrl: string;
  roomName: string;
  participantIdentity: string;
  role: TRole;
  expiresAt: string;
}

export type PublishMediaTokenResponse = MediaTokenResponse<'publisher'>;
export type SubscribeMediaTokenResponse = MediaTokenResponse<'subscriber'>;

export type BroadcastAction =
  'START_BROADCAST' | 'PAUSE_BROADCAST' | 'RESUME_BROADCAST' | 'STOP_BROADCAST';

export type BroadcastState =
  'BROADCASTING' | 'PAUSED' | 'STOPPED' | 'UNRESOLVED';

export interface BroadcastActionRequest {
  operationId: string;
  action: BroadcastAction;
  expectedVersion?: number;
  publicationReference?: string;
}

export interface StopBroadcastRequest {
  operationId: string;
  expectedVersion?: number;
}

export interface BroadcastSummary {
  id: string;
  classroomSessionId: string;
  sfuRoomReference: string;
  publicationReference: string | null;
  broadcastState: string;
  publicationVersion: number;
  startedAt: string | null;
  endedAt: string | null;
}

export interface BroadcastOperationSummary {
  id: string;
  operationId: string;
  action: string;
  progressState: string;
  resultState: string;
  requestedVersion: number | null;
  completedAt: string | null;
}

export interface BroadcastActionResponse {
  broadcast: BroadcastSummary;
  operation: BroadcastOperationSummary;
  idempotentReplay: boolean;
}

export interface BroadcastStatusResponse {
  classroomSessionId: string;
  broadcast: BroadcastSummary | null;
}

export type SfuPublicationStatus = 'confirmed' | 'not_found' | 'unreachable';

export interface BroadcastVerificationResponse {
  classroomSessionId: string;
  broadcastId: string | null;
  roomName: string | null;
  sfuStatus: SfuPublicationStatus;
  trackSid?: string;
  trackCount?: number;
  reason?: string;
}

export type ParticipantConnectionState = 'CONNECTED' | 'DISCONNECTED';

export interface StudentStreamBroadcastInfo {
  id: string;
  broadcastState: string;
  publicationVersion: number;
  startedAt: string | null;
}

export interface StudentStreamConnectResponse extends SubscribeMediaTokenResponse {
  classroomSessionId: string;
  participantId: string;
  connectionState: 'CONNECTED';
  lastSeenAt: string;
  broadcast: StudentStreamBroadcastInfo;
}

export interface StudentStreamDisconnectResponse {
  classroomSessionId: string;
  participantId: string;
  admissionState: string;
  connectionState: 'DISCONNECTED';
  lastSeenAt: string;
}

export interface StudentStreamStatusResponse {
  classroomSessionId: string;
  classroomState: string;
  participantId: string;
  admissionState: string;
  connectionState: string;
  lastSeenAt: string | null;
  broadcast: StudentStreamBroadcastInfo | null;
}

export interface CloseClassroomMediaRequest {
  operationId: string;
}

export interface RoomTerminationOutcome {
  roomName: string;
  status: 'terminated' | 'unresolved';
  reason?: string;
}

export interface CloseClassroomMediaResponse {
  classroomSessionId: string;
  classroomState: string;
  endedAt: string | null;
  mediaClosureStatus: 'CONFIRMED' | 'UNRESOLVED';
  terminatedBroadcastCount: number;
  disconnectedParticipantCount: number;
  rooms: RoomTerminationOutcome[];
  operation: BroadcastOperationSummary;
  idempotentReplay: boolean;
}

export interface RevokeParticipantMediaRequest {
  operationId: string;
}

export interface ParticipantRoomRevocationOutcome {
  roomName: string;
  participantIdentity: string;
  status: 'terminated' | 'unresolved';
  reason?: string;
}

export interface RevokeParticipantMediaResponse {
  classroomSessionId: string;
  participantId: string;
  admissionState: string;
  connectionState: string;
  revokedGrantCount: number;
  revocationStatus: 'CONFIRMED' | 'UNRESOLVED';
  rooms: ParticipantRoomRevocationOutcome[];
  operation: BroadcastOperationSummary;
  idempotentReplay: boolean;
}
