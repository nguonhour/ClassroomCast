import { GUARDS_METADATA } from '@nestjs/common/constants';
import { BadRequestException, UnauthorizedException } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { PrismaService } from '../../common/database/prisma.service';
import { RequestOriginGuard } from '../../common/guards/request-origin.guard';
import { StaffAuthGuard } from '../auth/staff-auth.guard';
import {
  TeacherSessionGuard,
  type RequestWithTeacher,
} from '../auth/teacher-session.guard';
import { ParticipantMediaRevocationController } from './participant-media-revocation.controller';
import { ParticipantMediaRevocationService } from './participant-media-revocation.service';

const CLASSROOM_ID = '22222222-2222-4222-8222-222222222222';
const PARTICIPANT_ID = '55555555-5555-4555-8555-555555555555';
const TEACHER_ID = '11111111-1111-4111-8111-111111111111';

describe('ParticipantMediaRevocationController', () => {
  let controller: ParticipantMediaRevocationController;
  let revocation: { revokeParticipantMedia: jest.Mock };

  beforeEach(async () => {
    revocation = { revokeParticipantMedia: jest.fn() };

    const moduleRef = await Test.createTestingModule({
      controllers: [ParticipantMediaRevocationController],
      providers: [
        TeacherSessionGuard,
        { provide: ParticipantMediaRevocationService, useValue: revocation },
        { provide: PrismaService, useValue: {} },
      ],
    })
      .overrideGuard(RequestOriginGuard)
      .useValue({ canActivate: jest.fn().mockReturnValue(true) })
      .overrideGuard(StaffAuthGuard)
      .useValue({ canActivate: jest.fn().mockReturnValue(true) })
      .compile();

    controller = moduleRef.get(ParticipantMediaRevocationController);
  });

  it('chains RequestOriginGuard, StaffAuthGuard, and TeacherSessionGuard in order', () => {
    const handler = Object.getOwnPropertyDescriptor(
      ParticipantMediaRevocationController.prototype,
      'revokeParticipantMedia',
    )?.value as object;

    expect(Reflect.getMetadata(GUARDS_METADATA, handler)).toEqual([
      RequestOriginGuard,
      StaffAuthGuard,
      TeacherSessionGuard,
    ]);
  });

  it('throws 401 when request.teacher is missing', async () => {
    await expect(
      controller.revokeParticipantMedia(
        CLASSROOM_ID,
        PARTICIPANT_ID,
        { operationId: 'op-revoke-1' },
        {} as RequestWithTeacher,
      ),
    ).rejects.toThrow(UnauthorizedException);
  });

  it('rejects missing or blank operationId with 400', async () => {
    const req = {
      teacher: { userId: TEACHER_ID, fullName: 'Dev Teacher' },
    } as RequestWithTeacher;

    await expect(
      controller.revokeParticipantMedia(
        CLASSROOM_ID,
        PARTICIPANT_ID,
        null,
        req,
      ),
    ).rejects.toThrow(BadRequestException);

    await expect(
      controller.revokeParticipantMedia(
        CLASSROOM_ID,
        PARTICIPANT_ID,
        { operationId: '   ' },
        req,
      ),
    ).rejects.toThrow(BadRequestException);
  });

  it('delegates valid revocation requests to ParticipantMediaRevocationService', async () => {
    const teacher = { userId: TEACHER_ID, fullName: 'Dev Teacher' };
    const req = { teacher } as RequestWithTeacher;
    const mockResponse = {
      classroomSessionId: CLASSROOM_ID,
      participantId: PARTICIPANT_ID,
      revocationStatus: 'CONFIRMED',
    };
    revocation.revokeParticipantMedia.mockResolvedValue(mockResponse);

    await expect(
      controller.revokeParticipantMedia(
        CLASSROOM_ID,
        PARTICIPANT_ID,
        { operationId: 'op-revoke-1' },
        req,
      ),
    ).resolves.toBe(mockResponse);

    expect(revocation.revokeParticipantMedia).toHaveBeenCalledWith({
      classroomSessionId: CLASSROOM_ID,
      participantId: PARTICIPANT_ID,
      teacher,
      operationId: 'op-revoke-1',
    });
  });
});
