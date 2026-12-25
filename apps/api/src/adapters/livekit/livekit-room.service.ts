import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { RoomServiceClient, TrackSource } from 'livekit-server-sdk';

export const LIVEKIT_ROOM_CLIENT = Symbol('LIVEKIT_ROOM_CLIENT');

export type PublicationVerificationResult =
  | {
      status: 'confirmed';
      trackSid: string;
      trackCount: number;
    }
  | { status: 'not_found' }
  | { status: 'unreachable'; reason: string };

export type TeacherStopVerificationResult =
  | { status: 'stopped' }
  | { status: 'still_active'; trackCount: number; reason: string }
  | { status: 'unreachable'; reason: string };

export type SfuRevocationResult =
  { status: 'revoked' } | { status: 'unresolved'; reason: string };

export type ParticipantAbsenceVerificationResult =
  | { status: 'absent' }
  | { status: 'still_present'; reason: string }
  | { status: 'unreachable'; reason: string };

export type SfuRoomTerminationResult =
  { status: 'terminated' } | { status: 'unresolved'; reason: string };

function toHttpLiveKitUrl(rawUrl: string): string {
  const url = new URL(rawUrl);
  if (url.protocol === 'wss:') {
    url.protocol = 'https:';
  } else if (url.protocol === 'ws:') {
    url.protocol = 'http:';
  }
  return url.toString().replace(/\/+$/, '');
}

function isNotFoundError(error: unknown): boolean {
  if (!error || typeof error !== 'object') {
    return false;
  }
  const candidate = error as {
    status?: unknown;
    code?: unknown;
    message?: unknown;
  };
  if (candidate.status === 404 || candidate.code === 'not_found') {
    return true;
  }
  return (
    typeof candidate.message === 'string' &&
    /not[\s_-]?found/i.test(candidate.message)
  );
}

/**
 * Server-side LiveKit SFU room control using `RoomServiceClient`
 * (docs/architecture/02-system-workflows.md F06/F07, decision D23).
 *
 * Verifies actual teacher screen publication on LiveKit and executes
 * server-side participant/publisher disconnection without claiming success
 * when LiveKit is unreachable.
 */
@Injectable()
export class LiveKitRoomService {
  private readonly logger = new Logger(LiveKitRoomService.name);
  private readonly client: RoomServiceClient;

  constructor(
    config: ConfigService,
    @Optional() @Inject(LIVEKIT_ROOM_CLIENT) client?: RoomServiceClient,
  ) {
    if (client) {
      this.client = client;
      return;
    }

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

    this.client = new RoomServiceClient(
      toHttpLiveKitUrl(livekitUrl),
      apiKey,
      apiSecret,
    );
  }

  /**
   * Verifies that the teacher's screen-share track is actively published in
   * the LiveKit room before reporting the broadcast as confirmed.
   */
  async verifyTeacherPublication(params: {
    roomName: string;
    participantIdentity: string;
    trackSid?: string;
  }): Promise<PublicationVerificationResult> {
    try {
      const participant = await this.client.getParticipant(
        params.roomName,
        params.participantIdentity,
      );

      const screenTrack = participant.tracks.find((track) => {
        if (track.source !== TrackSource.SCREEN_SHARE) {
          return false;
        }
        return params.trackSid ? track.sid === params.trackSid : true;
      });

      if (!screenTrack) {
        return { status: 'not_found' };
      }

      return {
        status: 'confirmed',
        trackSid: screenTrack.sid,
        trackCount: participant.tracks.length,
      };
    } catch (error) {
      if (isNotFoundError(error)) {
        return { status: 'not_found' };
      }

      const reason =
        error instanceof Error ? error.message : 'LiveKit verification failed';
      this.logger.warn(
        `LiveKit publication verification failed for room ${params.roomName}: ${reason}`,
      );
      return { status: 'unreachable', reason };
    }
  }

  /**
   * Confirms with LiveKit that the teacher has no remaining published tracks
   * (screen share, system audio, or microphone) in the room (F07, T16.41).
   * Absent participant (`not_found`) or zero published tracks confirms stop;
   * any remaining track or transport error stays unresolved.
   */
  async verifyTeacherStopped(params: {
    roomName: string;
    participantIdentity: string;
  }): Promise<TeacherStopVerificationResult> {
    try {
      const participant = await this.client.getParticipant(
        params.roomName,
        params.participantIdentity,
      );
      if (participant.tracks.length === 0) {
        return { status: 'stopped' };
      }

      return {
        status: 'still_active',
        trackCount: participant.tracks.length,
        reason: `Teacher ${params.participantIdentity} still has ${participant.tracks.length} active track(s) in room ${params.roomName}`,
      };
    } catch (error) {
      if (isNotFoundError(error)) {
        return { status: 'stopped' };
      }

      const reason =
        error instanceof Error
          ? error.message
          : 'LiveKit teacher stop verification failed';
      this.logger.warn(
        `LiveKit teacher stop verification failed for room ${params.roomName}: ${reason}`,
      );
      return { status: 'unreachable', reason };
    }
  }

  /**
   * Immediately disconnects a participant (publisher or removed/blocked
   * student) from a LiveKit room (D23). Returns `unresolved` on failure so
   * callers can retain recovery state instead of claiming success.
   */
  async revokeParticipant(params: {
    roomName: string;
    participantIdentity: string;
  }): Promise<SfuRevocationResult> {
    try {
      await this.client.removeParticipant(
        params.roomName,
        params.participantIdentity,
      );
      return { status: 'revoked' };
    } catch (error) {
      if (isNotFoundError(error)) {
        return { status: 'revoked' };
      }

      const reason =
        error instanceof Error ? error.message : 'LiveKit revocation failed';
      this.logger.warn(
        `LiveKit participant revocation failed for room ${params.roomName}: ${reason}`,
      );
      return { status: 'unresolved', reason };
    }
  }

  /**
   * Confirms with LiveKit that a removed or blocked participant is no longer
   * present in the room (F08, D23, T16.08). Only a `not_found` error confirms
   * absence; a returned participant or transport error is treated as unresolved.
   */
  async verifyParticipantAbsent(params: {
    roomName: string;
    participantIdentity: string;
  }): Promise<ParticipantAbsenceVerificationResult> {
    try {
      await this.client.getParticipant(
        params.roomName,
        params.participantIdentity,
      );
      return {
        status: 'still_present',
        reason: `Participant ${params.participantIdentity} is still present in room ${params.roomName}`,
      };
    } catch (error) {
      if (isNotFoundError(error)) {
        return { status: 'absent' };
      }

      const reason =
        error instanceof Error
          ? error.message
          : 'LiveKit participant absence verification failed';
      this.logger.warn(
        `LiveKit participant absence verification failed for room ${params.roomName}: ${reason}`,
      );
      return { status: 'unreachable', reason };
    }
  }

  /**
   * Immediately terminates an entire LiveKit classroom room (disconnecting
   * the teacher and every connected student) and verifies via `listRooms`
   * that the room is no longer active (F13, D23).
   */
  async terminateRoom(params: {
    roomName: string;
  }): Promise<SfuRoomTerminationResult> {
    try {
      await this.client.deleteRoom(params.roomName);
    } catch (error) {
      if (!isNotFoundError(error)) {
        const reason =
          error instanceof Error
            ? error.message
            : 'LiveKit room deletion failed';
        this.logger.warn(
          `LiveKit room termination failed for room ${params.roomName}: ${reason}`,
        );
        return { status: 'unresolved', reason };
      }
    }

    try {
      const remaining = await this.client.listRooms([params.roomName]);
      const stillActive = remaining.some(
        (room) => room.name === params.roomName,
      );
      if (stillActive) {
        return {
          status: 'unresolved',
          reason: `Room ${params.roomName} is still active after deletion`,
        };
      }
      return { status: 'terminated' };
    } catch (error) {
      const reason =
        error instanceof Error
          ? error.message
          : 'LiveKit room closure verification failed';
      this.logger.warn(
        `LiveKit room closure verification failed for room ${params.roomName}: ${reason}`,
      );
      return { status: 'unresolved', reason };
    }
  }
}
