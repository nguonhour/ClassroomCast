import { GUARDS_METADATA } from '@nestjs/common/constants';
import { BadRequestException, UnauthorizedException } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { PrismaService } from '../../common/database/prisma.service';
import { RequestOriginGuard } from '../../common/guards/request-origin.guard';
import { StaffAuthGuard } from '../auth/staff-auth.guard';
import { MediaClosureController } from './media-closure.controller';
import { MediaClosureService } from './media-closure.service';
import {
  TeacherSessionGuard,
  type RequestWithTeacher,
} from '../auth/teacher-session.guard';

const CLASSROOM_ID = '22222222-2222-4222-8222-222222222222';
const TEACHER_ID = '11111111-1111-4111-8111-111111111111';

describe('MediaClosureController', () => {
  let controller: MediaClosureController;
  let mediaClosure: { closeClassroomMedia: jest.Mock };

  beforeEach(async () => {
    mediaClosure = { closeClassroomMedia: jest.fn() };

    const moduleRef = await Test.createTestingModule({
      controllers: [MediaClosureController],
      providers: [
        TeacherSessionGuard,
        { provide: MediaClosureService, useValue: mediaClosure },
        { provide: PrismaService, useValue: {} },
      ],
    })
      .overrideGuard(RequestOriginGuard)
      .useValue({ canActivate: jest.fn().mockReturnValue(true) })
      .overrideGuard(StaffAuthGuard)
      .useValue({ canActivate: jest.fn().mockReturnValue(true) })
      .compile();

    controller = moduleRef.get(MediaClosureController);
  });

  it('authenticates staff before checking teacher access for closure', () => {
    const handler = Object.getOwnPropertyDescriptor(
      MediaClosureController.prototype,
      'closeClassroomMedia',
    )?.value as object;

    expect(Reflect.getMetadata(GUARDS_METADATA, handler)).toEqual([
      RequestOriginGuard,
      StaffAuthGuard,
      TeacherSessionGuard,
    ]);
  });

  it('throws 401 when request.teacher is missing', async () => {
    await expect(
      controller.closeClassroomMedia(
        CLASSROOM_ID,
        { operationId: 'op-close-1' },
        {} as RequestWithTeacher,
      ),
    ).rejects.toThrow(UnauthorizedException);
  });

  it('rejects missing or non-string operationId with 400', async () => {
    const req = {
      teacher: { userId: TEACHER_ID, fullName: 'Dev Teacher' },
    } as RequestWithTeacher;

    await expect(
      controller.closeClassroomMedia(CLASSROOM_ID, null, req),
    ).rejects.toThrow(BadRequestException);

    await expect(
      controller.closeClassroomMedia(CLASSROOM_ID, { operationId: '   ' }, req),
    ).rejects.toThrow(BadRequestException);
  });

  it('delegates valid close requests to MediaClosureService', async () => {
    const teacher = { userId: TEACHER_ID, fullName: 'Dev Teacher' };
    const req = { teacher } as RequestWithTeacher;
    const mockResponse = {
      classroomSessionId: CLASSROOM_ID,
      classroomState: 'ENDED',
      mediaClosureStatus: 'CONFIRMED',
    };
    mediaClosure.closeClassroomMedia.mockResolvedValue(mockResponse);

    await expect(
      controller.closeClassroomMedia(
        CLASSROOM_ID,
        { operationId: 'op-close-1' },
        req,
      ),
    ).resolves.toBe(mockResponse);

    expect(mediaClosure.closeClassroomMedia).toHaveBeenCalledWith({
      classroomSessionId: CLASSROOM_ID,
      teacher,
      operationId: 'op-close-1',
    });
  });
});
