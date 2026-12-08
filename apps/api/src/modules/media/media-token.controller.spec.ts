import { GUARDS_METADATA } from '@nestjs/common/constants';
import { UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { TokenVerifier } from 'livekit-server-sdk';
import { PrismaService } from '../../prisma.service';
import { LiveKitTokenService } from './livekit-token.service';
import { MediaTokenController } from './media-token.controller';
import { MediaTokenService } from './media-token.service';
import {
  TeacherSessionGuard,
  type RequestWithTeacher,
} from './teacher-session.guard';

const CLASSROOM_ID = '22222222-2222-4222-8222-222222222222';
const TEACHER_ID = '11111111-1111-4111-8111-111111111111';

const LIVEKIT_ENV = {
  LIVEKIT_URL: 'ws://localhost:7880',
  LIVEKIT_API_KEY: 'devkey',
  LIVEKIT_API_SECRET: 'replace-with-a-local-development-secret-32chars',
};

describe('MediaTokenController', () => {
  let controller: MediaTokenController;
  let prisma: {
    classroomSession: { findUnique: jest.Mock };
  };

  beforeEach(async () => {
    prisma = {
      classroomSession: { findUnique: jest.fn() },
    };

    const moduleRef = await Test.createTestingModule({
      controllers: [MediaTokenController],
      providers: [
        MediaTokenService,
        LiveKitTokenService,
        TeacherSessionGuard,
        { provide: PrismaService, useValue: prisma },
        { provide: ConfigService, useValue: new ConfigService(LIVEKIT_ENV) },
      ],
    }).compile();

    controller = moduleRef.get(MediaTokenController);
  });

  it('protects issueTeacherPublishToken with TeacherSessionGuard', () => {
    const handler = Object.getOwnPropertyDescriptor(
      MediaTokenController.prototype,
      'issueTeacherPublishToken',
    )?.value as object;
    const guards = Reflect.getMetadata(GUARDS_METADATA, handler) as unknown[];

    expect(guards).toContain(TeacherSessionGuard);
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
});
