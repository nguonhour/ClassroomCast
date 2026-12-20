import { GUARDS_METADATA } from '@nestjs/common/constants';
import { UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { TokenVerifier } from 'livekit-server-sdk';
import { RequestOriginGuard } from '../../common/guards/request-origin.guard';
import { StaffAuthGuard } from '../auth/staff-auth.guard';
import { PrismaService } from '../../common/database/prisma.service';
import {
  AdmittedParticipantGuard,
  type RequestWithParticipant,
} from '../participants/admitted-participant.guard';
import { LiveKitTokenService } from '../../adapters/livekit/livekit-token.service';
import { MediaTokenController } from './media-token.controller';
import { MediaTokenService } from './media-token.service';
import {
  TeacherSessionGuard,
  type RequestWithTeacher,
} from '../auth/teacher-session.guard';

const CLASSROOM_ID = '22222222-2222-4222-8222-222222222222';
const TEACHER_ID = '11111111-1111-4111-8111-111111111111';
const PARTICIPANT_ID = '55555555-5555-4555-8555-555555555555';

const LIVEKIT_ENV = {
  LIVEKIT_URL: 'ws://localhost:7880',
  // Set here so a value in the developer's .env cannot leak in.
  LIVEKIT_PUBLIC_URL: '',
  LIVEKIT_API_KEY: 'devkey',
  LIVEKIT_API_SECRET: 'replace-with-a-local-development-secret-32chars',
};

describe('MediaTokenController', () => {
  let controller: MediaTokenController;
  let prisma: {
    $transaction: jest.Mock;
    $queryRaw: jest.Mock;
    classroomSession: { findUnique: jest.Mock };
    participant: { findFirst: jest.Mock };
    mediaGrant: { create: jest.Mock };
  };

  beforeEach(async () => {
    prisma = {
      $queryRaw: jest.fn(),
      $transaction: jest.fn((work: (tx: typeof prisma) => unknown) =>
        work(prisma),
      ),
      classroomSession: { findUnique: jest.fn() },
      participant: { findFirst: jest.fn() },
      mediaGrant: { create: jest.fn() },
    };

    const moduleRef = await Test.createTestingModule({
      controllers: [MediaTokenController],
      providers: [
        MediaTokenService,
        LiveKitTokenService,
        TeacherSessionGuard,
        AdmittedParticipantGuard,
        { provide: PrismaService, useValue: prisma },
        { provide: ConfigService, useValue: new ConfigService(LIVEKIT_ENV) },
      ],
    })
      .overrideGuard(RequestOriginGuard)
      .useValue({ canActivate: jest.fn().mockReturnValue(true) })
      .overrideGuard(StaffAuthGuard)
      .useValue({ canActivate: jest.fn().mockReturnValue(true) })
      .compile();

    controller = moduleRef.get(MediaTokenController);
  });

  it('authenticates staff before checking teacher access for publish tokens', () => {
    const handler = Object.getOwnPropertyDescriptor(
      MediaTokenController.prototype,
      'issueTeacherPublishToken',
    )?.value as object;
    const guards = Reflect.getMetadata(GUARDS_METADATA, handler) as unknown[];

    expect(guards).toEqual([
      RequestOriginGuard,
      StaffAuthGuard,
      TeacherSessionGuard,
    ]);
  });

  it('throws 401 if request.teacher is missing', async () => {
    await expect(
      controller.issueTeacherPublishToken(
        CLASSROOM_ID,
        {} as RequestWithTeacher,
      ),
    ).rejects.toThrow(UnauthorizedException);
  });

  it('returns a verifiable LiveKit publish token for the owning teacher', async () => {
    prisma.classroomSession.findUnique.mockResolvedValue({
      id: CLASSROOM_ID,
      teacherId: TEACHER_ID,
      classroomState: 'OPEN',
      broadcasts: [],
    });

    const result = await controller.issueTeacherPublishToken(CLASSROOM_ID, {
      teacher: { userId: TEACHER_ID, fullName: 'Dev Teacher' },
    } as RequestWithTeacher);

    expect(result.livekitUrl).toBe('ws://localhost:7880');
    expect(result.roomName).toBe(`classroom-${CLASSROOM_ID}`);
    expect(result.participantIdentity).toBe(`teacher:${TEACHER_ID}`);
    expect(result.role).toBe('publisher');

    const verifier = new TokenVerifier(
      LIVEKIT_ENV.LIVEKIT_API_KEY,
      LIVEKIT_ENV.LIVEKIT_API_SECRET,
    );
    const claims = await verifier.verify(result.token);
    expect(claims.video?.room).toBe(`classroom-${CLASSROOM_ID}`);
    expect(claims.video?.canPublish).toBe(true);
    expect(claims.video?.canPublishSources).toEqual([
      'screen_share',
      'screen_share_audio',
      'microphone',
    ]);
  });

  it('protects issueStudentSubscribeToken with AdmittedParticipantGuard', () => {
    const handler = Object.getOwnPropertyDescriptor(
      MediaTokenController.prototype,
      'issueStudentSubscribeToken',
    )?.value as object;
    const guards = Reflect.getMetadata(GUARDS_METADATA, handler) as unknown[];

    expect(guards).toContain(AdmittedParticipantGuard);
  });

  it('throws 401 if request.admittedParticipant is missing', async () => {
    await expect(
      controller.issueStudentSubscribeToken(
        CLASSROOM_ID,
        {} as RequestWithParticipant,
      ),
    ).rejects.toThrow(UnauthorizedException);
  });

  it('returns a verifiable subscribe-only LiveKit token for an admitted student', async () => {
    prisma.classroomSession.findUnique.mockResolvedValue({
      id: CLASSROOM_ID,
      classroomState: 'OPEN',
      broadcasts: [
        {
          id: '44444444-4444-4444-8444-444444444444',
          sfuRoomReference: 'room-cs101-live',
        },
      ],
    });
    prisma.participant.findFirst.mockResolvedValue({
      admissionState: 'ADMITTED',
    });
    prisma.mediaGrant.create.mockResolvedValue({});

    const result = await controller.issueStudentSubscribeToken(CLASSROOM_ID, {
      admittedParticipant: {
        participantId: PARTICIPANT_ID,
        classroomSessionId: CLASSROOM_ID,
        displayName: 'Student A',
      },
    } as RequestWithParticipant);

    expect(result.livekitUrl).toBe('ws://localhost:7880');
    expect(result.roomName).toBe('room-cs101-live');
    expect(result.participantIdentity).toBe(`student:${PARTICIPANT_ID}`);
    expect(result.role).toBe('subscriber');

    const verifier = new TokenVerifier(
      LIVEKIT_ENV.LIVEKIT_API_KEY,
      LIVEKIT_ENV.LIVEKIT_API_SECRET,
    );
    const claims = await verifier.verify(result.token);
    expect(claims.video?.room).toBe('room-cs101-live');
    expect(claims.video?.canPublish).toBe(false);
    expect(claims.video?.canSubscribe).toBe(true);
    expect(claims.video?.canPublishData).toBe(false);
  });
});
