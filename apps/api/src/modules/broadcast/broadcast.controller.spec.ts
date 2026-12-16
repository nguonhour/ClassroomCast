import { GUARDS_METADATA } from '@nestjs/common/constants';
import { BadRequestException, UnauthorizedException } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { PrismaService } from '../../common/database/prisma.service';
import { RequestOriginGuard } from '../../common/guards/request-origin.guard';
import { StaffAuthGuard } from '../auth/staff-auth.guard';
import { BroadcastController } from './broadcast.controller';
import { BroadcastService } from './broadcast.service';
import {
  TeacherSessionGuard,
  type RequestWithTeacher,
} from '../auth/teacher-session.guard';

const CLASSROOM_ID = '22222222-2222-4222-8222-222222222222';
const TEACHER_ID = '11111111-1111-4111-8111-111111111111';

describe('BroadcastController', () => {
  let controller: BroadcastController;
  let broadcasts: {
    applyAction: jest.Mock;
    stopBroadcast: jest.Mock;
    getBroadcastStatus: jest.Mock;
    verifyBroadcastPublication: jest.Mock;
  };

  beforeEach(async () => {
    broadcasts = {
      applyAction: jest.fn(),
      stopBroadcast: jest.fn(),
      getBroadcastStatus: jest.fn(),
      verifyBroadcastPublication: jest.fn(),
    };

    const moduleRef = await Test.createTestingModule({
      controllers: [BroadcastController],
      providers: [
        TeacherSessionGuard,
        { provide: BroadcastService, useValue: broadcasts },
        { provide: PrismaService, useValue: {} },
      ],
    })
      .overrideGuard(RequestOriginGuard)
      .useValue({ canActivate: jest.fn().mockReturnValue(true) })
      .overrideGuard(StaffAuthGuard)
      .useValue({ canActivate: jest.fn().mockReturnValue(true) })
      .compile();

    controller = moduleRef.get(BroadcastController);
  });

  it('authenticates staff before checking teacher access on all endpoints', () => {
    const expectedGuards = {
      applyBroadcastAction: [
        RequestOriginGuard,
        StaffAuthGuard,
        TeacherSessionGuard,
      ],
      stopBroadcast: [RequestOriginGuard, StaffAuthGuard, TeacherSessionGuard],
      getBroadcastStatus: [StaffAuthGuard, TeacherSessionGuard],
      verifyBroadcastPublication: [StaffAuthGuard, TeacherSessionGuard],
    } as const;
    for (const [method, guards] of Object.entries(expectedGuards) as [
      keyof typeof expectedGuards,
      (typeof expectedGuards)[keyof typeof expectedGuards],
    ][]) {
      const handler = Object.getOwnPropertyDescriptor(
        BroadcastController.prototype,
        method,
      )?.value as object;
      expect(Reflect.getMetadata(GUARDS_METADATA, handler)).toEqual(guards);
    }
  });

  it('throws 401 when request.teacher is missing', async () => {
    await expect(
      controller.applyBroadcastAction(
        CLASSROOM_ID,
        { operationId: 'op-1', action: 'START_BROADCAST' },
        {} as RequestWithTeacher,
      ),
    ).rejects.toThrow(UnauthorizedException);

    await expect(
      controller.getBroadcastStatus(CLASSROOM_ID, {} as RequestWithTeacher),
    ).rejects.toThrow(UnauthorizedException);

    await expect(
      controller.stopBroadcast(
        CLASSROOM_ID,
        { operationId: 'op-stop-1' },
        {} as RequestWithTeacher,
      ),
    ).rejects.toThrow(UnauthorizedException);

    await expect(
      controller.verifyBroadcastPublication(
        CLASSROOM_ID,
        {} as RequestWithTeacher,
      ),
    ).rejects.toThrow(UnauthorizedException);
  });

  it('rejects invalid action payloads with 400', async () => {
    const req = {
      teacher: { userId: TEACHER_ID, fullName: 'Dev Teacher' },
    } as RequestWithTeacher;

    await expect(
      controller.applyBroadcastAction(CLASSROOM_ID, null, req),
    ).rejects.toThrow(BadRequestException);

    await expect(
      controller.applyBroadcastAction(
        CLASSROOM_ID,
        { operationId: '', action: 'START_BROADCAST' },
        req,
      ),
    ).rejects.toThrow(BadRequestException);

    await expect(
      controller.applyBroadcastAction(
        CLASSROOM_ID,
        { operationId: 'op-1', action: 'INVALID_ACTION' },
        req,
      ),
    ).rejects.toThrow(BadRequestException);

    await expect(
      controller.applyBroadcastAction(
        CLASSROOM_ID,
        {
          operationId: 'op-1',
          action: 'PAUSE_BROADCAST',
          expectedVersion: -1,
        },
        req,
      ),
    ).rejects.toThrow(BadRequestException);

    await expect(
      controller.stopBroadcast(CLASSROOM_ID, null, req),
    ).rejects.toThrow(BadRequestException);

    await expect(
      controller.stopBroadcast(CLASSROOM_ID, { operationId: '' }, req),
    ).rejects.toThrow(BadRequestException);

    await expect(
      controller.stopBroadcast(
        CLASSROOM_ID,
        { operationId: 'op-stop-1', expectedVersion: 0 },
        req,
      ),
    ).rejects.toThrow(BadRequestException);
  });

  it('delegates valid action and status requests to BroadcastService', async () => {
    const teacher = { userId: TEACHER_ID, fullName: 'Dev Teacher' };
    const req = { teacher } as RequestWithTeacher;
    const mockActionResponse = { idempotentReplay: false };
    const mockStatusResponse = {
      classroomSessionId: CLASSROOM_ID,
      broadcast: null,
    };

    broadcasts.applyAction.mockResolvedValue(mockActionResponse);
    broadcasts.getBroadcastStatus.mockResolvedValue(mockStatusResponse);

    await expect(
      controller.applyBroadcastAction(
        CLASSROOM_ID,
        {
          operationId: 'op-1',
          action: 'START_BROADCAST',
          publicationReference: 'pub-1',
        },
        req,
      ),
    ).resolves.toBe(mockActionResponse);

    expect(broadcasts.applyAction).toHaveBeenCalledWith({
      classroomSessionId: CLASSROOM_ID,
      teacher,
      operationId: 'op-1',
      action: 'START_BROADCAST',
      expectedVersion: undefined,
      publicationReference: 'pub-1',
    });

    await expect(
      controller.getBroadcastStatus(CLASSROOM_ID, req),
    ).resolves.toBe(mockStatusResponse);

    const mockVerifyResponse = {
      classroomSessionId: CLASSROOM_ID,
      broadcastId: '44444444-4444-4444-8444-444444444444',
      roomName: `classroom-${CLASSROOM_ID}`,
      sfuStatus: 'confirmed',
      trackSid: 'TR_SCREEN_1',
      trackCount: 1,
    };
    broadcasts.verifyBroadcastPublication.mockResolvedValue(mockVerifyResponse);

    await expect(
      controller.verifyBroadcastPublication(CLASSROOM_ID, req),
    ).resolves.toBe(mockVerifyResponse);

    const mockStopResponse = {
      idempotentReplay: false,
      broadcast: { broadcastState: 'STOPPED', publicationVersion: 2 },
    };
    broadcasts.stopBroadcast.mockResolvedValue(mockStopResponse);

    await expect(
      controller.stopBroadcast(
        CLASSROOM_ID,
        { operationId: 'op-stop-1', expectedVersion: 1 },
        req,
      ),
    ).resolves.toBe(mockStopResponse);

    expect(broadcasts.stopBroadcast).toHaveBeenCalledWith({
      classroomSessionId: CLASSROOM_ID,
      teacher,
      operationId: 'op-stop-1',
      expectedVersion: 1,
    });
  });
});
