export type MediaTokenRole = 'publisher';

export interface PublishMediaTokenResponse {
  token: string;
  livekitUrl: string;
  roomName: string;
  participantIdentity: string;
  role: MediaTokenRole;
  expiresAt: string;
}
