import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { RoomServiceClient, TrackSource } from 'livekit-server-sdk';
import { LiveKitRoomService } from './livekit-room.service';

const BASE_ENV = {
  LIVEKIT_URL: 'ws://localhost:7880',
  LIVEKIT_API_KEY: 'devkey',
  LIVEKIT_API_SECRET: 'replace-with-a-local-development-secret-32chars',
};

describe('LiveKitRoomService', () => {
  let mockClient: {
    getParticipant: jest.Mock;
    removeParticipant: jest.Mock;
    deleteRoom: jest.Mock;
    listRooms: jest.Mock;
  };
  let service: LiveKitRoomService;

  beforeEach(() => {
    mockClient = {
      getParticipant: jest.fn(),
      removeParticipant: jest.fn(),
      deleteRoom: jest.fn(),
      listRooms: jest.fn(),
    };
    service = new LiveKitRoomService(
      new ConfigService(BASE_ENV),
      mockClient as unknown as RoomServiceClient,
    );
  });

  describe('verifyTeacherPublication', () => {
    it('confirms when teacher has an active SCREEN_SHARE track in the room', async () => {
      mockClient.getParticipant.mockResolvedValue({
        identity: 'teacher:user-1',
        tracks: [
          { sid: 'TR_SCREEN_1', source: TrackSource.SCREEN_SHARE },
          { sid: 'TR_MIC_1', source: TrackSource.MICROPHONE },
        ],
      });

      await expect(
        service.verifyTeacherPublication({
          roomName: 'classroom-abc',
          participantIdentity: 'teacher:user-1',
          trackSid: 'TR_SCREEN_1',
        }),
      ).resolves.toEqual({
        status: 'confirmed',
        trackSid: 'TR_SCREEN_1',
        trackCount: 2,
      });
    });

    it('returns not_found when teacher has no matching screen track', async () => {
      mockClient.getParticipant.mockResolvedValue({
        identity: 'teacher:user-1',
        tracks: [{ sid: 'TR_MIC_1', source: TrackSource.MICROPHONE }],
      });

      await expect(
        service.verifyTeacherPublication({
          roomName: 'classroom-abc',
          participantIdentity: 'teacher:user-1',
        }),
      ).resolves.toEqual({ status: 'not_found' });
    });

    it('returns not_found when LiveKit reports participant/room not found', async () => {
      mockClient.getParticipant.mockRejectedValue(
        Object.assign(new Error('participant not found'), { status: 404 }),
      );

      await expect(
        service.verifyTeacherPublication({
          roomName: 'classroom-abc',
          participantIdentity: 'teacher:user-1',
        }),
      ).resolves.toEqual({ status: 'not_found' });
    });

    it('returns unreachable when LiveKit fails with a transport error', async () => {
      mockClient.getParticipant.mockRejectedValue(
        new Error('connect ECONNREFUSED 127.0.0.1:7880'),
      );

      await expect(
        service.verifyTeacherPublication({
          roomName: 'classroom-abc',
          participantIdentity: 'teacher:user-1',
        }),
      ).resolves.toEqual({
        status: 'unreachable',
        reason: 'connect ECONNREFUSED 127.0.0.1:7880',
      });
    });
  });

  describe('verifyTeacherStopped', () => {
    it('returns stopped when LiveKit reports participant or room not found (404)', async () => {
      mockClient.getParticipant.mockRejectedValue(
        Object.assign(new Error('participant not found'), { status: 404 }),
      );

      await expect(
        service.verifyTeacherStopped({
          roomName: 'classroom-abc',
          participantIdentity: 'teacher:user-1',
        }),
      ).resolves.toEqual({ status: 'stopped' });
    });

    it('returns stopped when teacher participant has zero published tracks', async () => {
      mockClient.getParticipant.mockResolvedValue({
        identity: 'teacher:user-1',
        tracks: [],
      });

      await expect(
        service.verifyTeacherStopped({
          roomName: 'classroom-abc',
          participantIdentity: 'teacher:user-1',
        }),
      ).resolves.toEqual({ status: 'stopped' });
    });

    it('returns still_active when an orphaned microphone or screen track remains published', async () => {
      mockClient.getParticipant.mockResolvedValue({
        identity: 'teacher:user-1',
        tracks: [{ sid: 'TR_MIC_1', source: TrackSource.MICROPHONE }],
      });

      await expect(
        service.verifyTeacherStopped({
          roomName: 'classroom-abc',
          participantIdentity: 'teacher:user-1',
        }),
      ).resolves.toEqual({
        status: 'still_active',
        trackCount: 1,
        reason:
          'Teacher teacher:user-1 still has 1 active track(s) in room classroom-abc',
      });
    });

    it('returns unreachable on LiveKit transport error', async () => {
      mockClient.getParticipant.mockRejectedValue(
        new Error('connect ECONNREFUSED 127.0.0.1:7880'),
      );

      await expect(
        service.verifyTeacherStopped({
          roomName: 'classroom-abc',
          participantIdentity: 'teacher:user-1',
        }),
      ).resolves.toEqual({
        status: 'unreachable',
        reason: 'connect ECONNREFUSED 127.0.0.1:7880',
      });
    });
  });

  describe('revokeParticipant', () => {
    it('returns revoked when LiveKit removes the participant', async () => {
      mockClient.removeParticipant.mockResolvedValue(undefined);

      await expect(
        service.revokeParticipant({
          roomName: 'classroom-abc',
          participantIdentity: 'student:p-1',
        }),
      ).resolves.toEqual({ status: 'revoked' });
    });

    it('returns revoked when participant is already absent (not found)', async () => {
      mockClient.removeParticipant.mockRejectedValue(
        Object.assign(new Error('room not found'), { code: 'not_found' }),
      );

      await expect(
        service.revokeParticipant({
          roomName: 'classroom-abc',
          participantIdentity: 'student:p-1',
        }),
      ).resolves.toEqual({ status: 'revoked' });
    });

    it('returns unresolved when LiveKit revocation fails', async () => {
      mockClient.removeParticipant.mockRejectedValue(
        new Error('request timed out'),
      );

      await expect(
        service.revokeParticipant({
          roomName: 'classroom-abc',
          participantIdentity: 'student:p-1',
        }),
      ).resolves.toEqual({
        status: 'unresolved',
        reason: 'request timed out',
      });
    });
  });

  describe('verifyParticipantAbsent', () => {
    it('returns absent when LiveKit reports participant or room not found (404)', async () => {
      mockClient.getParticipant.mockRejectedValue(
        Object.assign(new Error('participant not found'), { status: 404 }),
      );

      await expect(
        service.verifyParticipantAbsent({
          roomName: 'classroom-abc',
          participantIdentity: 'student:p-1',
        }),
      ).resolves.toEqual({ status: 'absent' });
      expect(mockClient.getParticipant).toHaveBeenCalledWith(
        'classroom-abc',
        'student:p-1',
      );
    });

    it('returns still_present when LiveKit still returns the participant', async () => {
      mockClient.getParticipant.mockResolvedValue({
        identity: 'student:p-1',
        tracks: [],
      });

      await expect(
        service.verifyParticipantAbsent({
          roomName: 'classroom-abc',
          participantIdentity: 'student:p-1',
        }),
      ).resolves.toEqual({
        status: 'still_present',
        reason:
          'Participant student:p-1 is still present in room classroom-abc',
      });
    });

    it('returns unreachable when LiveKit fails with a transport error', async () => {
      mockClient.getParticipant.mockRejectedValue(
        new Error('connect ECONNREFUSED 127.0.0.1:7880'),
      );

      await expect(
        service.verifyParticipantAbsent({
          roomName: 'classroom-abc',
          participantIdentity: 'student:p-1',
        }),
      ).resolves.toEqual({
        status: 'unreachable',
        reason: 'connect ECONNREFUSED 127.0.0.1:7880',
      });
    });
  });

  describe('terminateRoom', () => {
    it('deletes the room and verifies via listRooms that it is gone', async () => {
      mockClient.deleteRoom.mockResolvedValue(undefined);
      mockClient.listRooms.mockResolvedValue([]);

      await expect(
        service.terminateRoom({ roomName: 'classroom-abc' }),
      ).resolves.toEqual({ status: 'terminated' });
      expect(mockClient.deleteRoom).toHaveBeenCalledWith('classroom-abc');
      expect(mockClient.listRooms).toHaveBeenCalledWith(['classroom-abc']);
    });

    it('treats an already-absent room as terminated once listRooms confirms empty', async () => {
      mockClient.deleteRoom.mockRejectedValue(
        Object.assign(new Error('room not found'), { status: 404 }),
      );
      mockClient.listRooms.mockResolvedValue([]);

      await expect(
        service.terminateRoom({ roomName: 'classroom-abc' }),
      ).resolves.toEqual({ status: 'terminated' });
    });

    it('returns unresolved when room is still listed after deleteRoom', async () => {
      mockClient.deleteRoom.mockResolvedValue(undefined);
      mockClient.listRooms.mockResolvedValue([{ name: 'classroom-abc' }]);

      await expect(
        service.terminateRoom({ roomName: 'classroom-abc' }),
      ).resolves.toEqual({
        status: 'unresolved',
        reason: 'Room classroom-abc is still active after deletion',
      });
    });

    it('returns unresolved when deleteRoom fails with a transport error', async () => {
      mockClient.deleteRoom.mockRejectedValue(new Error('ECONNREFUSED'));

      await expect(
        service.terminateRoom({ roomName: 'classroom-abc' }),
      ).resolves.toEqual({
        status: 'unresolved',
        reason: 'ECONNREFUSED',
      });
      expect(mockClient.listRooms).not.toHaveBeenCalled();
    });
  });

  describe('configuration', () => {
    it('resolves via NestJS DI using only ConfigService', async () => {
      const moduleRef = await Test.createTestingModule({
        providers: [
          LiveKitRoomService,
          { provide: ConfigService, useValue: new ConfigService(BASE_ENV) },
        ],
      }).compile();

      expect(moduleRef.get(LiveKitRoomService)).toBeInstanceOf(
        LiveKitRoomService,
      );
    });

    it('throws when required LiveKit environment variables are missing', () => {
      expect(() => new LiveKitRoomService(new ConfigService({}))).toThrow(
        /LIVEKIT_URL/,
      );
      expect(
        () =>
          new LiveKitRoomService(
            new ConfigService({ LIVEKIT_URL: BASE_ENV.LIVEKIT_URL }),
          ),
      ).toThrow(/LIVEKIT_API_KEY/);
      expect(
        () =>
          new LiveKitRoomService(
            new ConfigService({
              LIVEKIT_URL: BASE_ENV.LIVEKIT_URL,
              LIVEKIT_API_KEY: BASE_ENV.LIVEKIT_API_KEY,
            }),
          ),
      ).toThrow(/LIVEKIT_API_SECRET/);
    });
  });
});
