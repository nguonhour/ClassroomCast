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
