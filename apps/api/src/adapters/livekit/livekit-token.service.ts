import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AccessToken, TrackSource } from 'livekit-server-sdk';

export const DEFAULT_PUBLISH_TOKEN_TTL_SECONDS = 600;
export const DEFAULT_SUBSCRIBE_TOKEN_TTL_SECONDS = 300;
export const MIN_PUBLISH_TOKEN_TTL_SECONDS = 60;
export const MAX_PUBLISH_TOKEN_TTL_SECONDS = 3600;

/** Track sources a teacher is allowed to publish (screen and audio only). */
export const TEACHER_PUBLISH_SOURCES: TrackSource[] = [
  TrackSource.SCREEN_SHARE,
  TrackSource.SCREEN_SHARE_AUDIO,
  TrackSource.MICROPHONE,
];

export interface IssuedMediaToken {
  token: string;
  livekitUrl: string;
  roomName: string;
  participantIdentity: string;
  expiresAt: Date;
}

export type IssuedPublishToken = IssuedMediaToken;

function isValidTtlSeconds(seconds: number): boolean {
  return (
    Number.isInteger(seconds) &&
    seconds >= MIN_PUBLISH_TOKEN_TTL_SECONDS &&
    seconds <= MAX_PUBLISH_TOKEN_TTL_SECONDS
  );
}

/**
 * Generates short-lived, room-scoped LiveKit access tokens for teacher
 * publishing and admitted student subscribing. Raw signed tokens and LiveKit
 * secrets are never persisted or logged (docs/architecture/05-api-design.md,
 * 06-security-design.md).
 */
@Injectable()
export class LiveKitTokenService {
  private readonly livekitUrl: string;
  private readonly apiKey: string;
  private readonly apiSecret: string;
  private readonly defaultPublishTtlSeconds: number;
  private readonly defaultSubscribeTtlSeconds: number;

  constructor(config: ConfigService) {
    const livekitUrl = config.get<string>('LIVEKIT_URL');
    const apiKey = config.get<string>('LIVEKIT_API_KEY');
    const apiSecret = config.get<string>('LIVEKIT_API_SECRET');

    if (!livekitUrl) {
      throw new Error('LIVEKIT_URL must be configured');
    }
    if (!apiKey) {
      throw new Error('LIVEKIT_API_KEY must be configured');
    }
    if (!apiSecret) {
      throw new Error('LIVEKIT_API_SECRET must be configured');
    }

    const configuredPublishTtl = config.get<string | number>(
      'LIVEKIT_PUBLISH_TOKEN_TTL_SECONDS',
    );
    const publishTtlSeconds =
      configuredPublishTtl === undefined
        ? DEFAULT_PUBLISH_TOKEN_TTL_SECONDS
        : Number(configuredPublishTtl);
    if (!isValidTtlSeconds(publishTtlSeconds)) {
      throw new Error(
        `LIVEKIT_PUBLISH_TOKEN_TTL_SECONDS must be a whole number from ${MIN_PUBLISH_TOKEN_TTL_SECONDS} to ${MAX_PUBLISH_TOKEN_TTL_SECONDS}`,
      );
    }

    const configuredSubscribeTtl = config.get<string | number>(
      'LIVEKIT_SUBSCRIBE_TOKEN_TTL_SECONDS',
    );
    const subscribeTtlSeconds =
      configuredSubscribeTtl === undefined
        ? DEFAULT_SUBSCRIBE_TOKEN_TTL_SECONDS
        : Number(configuredSubscribeTtl);
    if (!isValidTtlSeconds(subscribeTtlSeconds)) {
      throw new Error(
        `LIVEKIT_SUBSCRIBE_TOKEN_TTL_SECONDS must be a whole number from ${MIN_PUBLISH_TOKEN_TTL_SECONDS} to ${MAX_PUBLISH_TOKEN_TTL_SECONDS}`,
      );
    }

    // Browsers get the public URL when one is set (for example through the
    // development Nginx). Server-side LiveKit calls keep using LIVEKIT_URL.
    this.livekitUrl = config.get<string>('LIVEKIT_PUBLIC_URL') || livekitUrl;
    this.apiKey = apiKey;
    this.apiSecret = apiSecret;
    this.defaultPublishTtlSeconds = publishTtlSeconds;
    this.defaultSubscribeTtlSeconds = subscribeTtlSeconds;
  }

  /**
   * Mints a temporary LiveKit JWT scoped to one classroom room with permission
   * to publish screen and audio tracks (`canPublish: true`).
   */
  async issueTeacherPublishToken(params: {
    roomName: string;
    participantIdentity: string;
    participantName?: string;
    ttlSeconds?: number;
    now?: Date;
  }): Promise<IssuedMediaToken> {
    this.assertValidTokenInputs(params.roomName, params.participantIdentity);

    const ttlSeconds = params.ttlSeconds ?? this.defaultPublishTtlSeconds;
    if (!isValidTtlSeconds(ttlSeconds)) {
      throw new RangeError(
        `Publish token TTL must be a whole number of seconds from ${MIN_PUBLISH_TOKEN_TTL_SECONDS} to ${MAX_PUBLISH_TOKEN_TTL_SECONDS}`,
      );
    }

    const now = params.now ?? new Date();
    const accessToken = new AccessToken(this.apiKey, this.apiSecret, {
      identity: params.participantIdentity,
      name: params.participantName,
      ttl: ttlSeconds,
    });

    accessToken.addGrant({
      room: params.roomName,
      roomJoin: true,
      canPublish: true,
      canPublishSources: TEACHER_PUBLISH_SOURCES,
      // Teacher preview for own class (docs/requirements/roles-and-permissions.md).
      canSubscribe: true,
      canPublishData: false,
    });

    const token = await accessToken.toJwt();
    return {
      token,
      livekitUrl: this.livekitUrl,
      roomName: params.roomName,
      participantIdentity: params.participantIdentity,
      expiresAt: new Date(now.getTime() + ttlSeconds * 1000),
    };
  }

  /**
   * Mints a short-lived, subscribe-only LiveKit JWT for an admitted student.
   * Students can view and listen (`canSubscribe: true`) but can never publish
   * media or data (`canPublish: false`, `canPublishData: false`).
   */
  async issueStudentSubscribeToken(params: {
    roomName: string;
    participantIdentity: string;
    participantName?: string;
    ttlSeconds?: number;
    now?: Date;
  }): Promise<IssuedMediaToken> {
    this.assertValidTokenInputs(params.roomName, params.participantIdentity);

    const ttlSeconds = params.ttlSeconds ?? this.defaultSubscribeTtlSeconds;
    if (!isValidTtlSeconds(ttlSeconds)) {
      throw new RangeError(
        `Subscribe token TTL must be a whole number of seconds from ${MIN_PUBLISH_TOKEN_TTL_SECONDS} to ${MAX_PUBLISH_TOKEN_TTL_SECONDS}`,
      );
    }

    const now = params.now ?? new Date();
    const accessToken = new AccessToken(this.apiKey, this.apiSecret, {
      identity: params.participantIdentity,
      name: params.participantName,
      ttl: ttlSeconds,
    });

    accessToken.addGrant({
      room: params.roomName,
      roomJoin: true,
      canPublish: false,
      canSubscribe: true,
      canPublishData: false,
    });

    const token = await accessToken.toJwt();
    return {
      token,
      livekitUrl: this.livekitUrl,
      roomName: params.roomName,
      participantIdentity: params.participantIdentity,
      expiresAt: new Date(now.getTime() + ttlSeconds * 1000),
    };
  }

  private assertValidTokenInputs(
    roomName: string,
    participantIdentity: string,
  ): void {
    if (!roomName.trim()) {
      throw new RangeError('roomName must be a non-empty string');
    }
    if (!participantIdentity.trim()) {
      throw new RangeError('participantIdentity must be a non-empty string');
    }
  }
}
