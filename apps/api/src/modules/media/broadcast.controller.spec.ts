import { GUARDS_METADATA } from '@nestjs/common/constants';
import { BadRequestException, UnauthorizedException } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { PrismaService } from '../../prisma.service';
import { BroadcastController } from './broadcast.controller';
import { BroadcastService } from './broadcast.service';
import {
  TeacherSessionGuard,
  type RequestWithTeacher,
} from './teacher-session.guard';

const CLASSROOM_ID = '22222222-2222-4222-8222-222222222222';
const TEACHER_ID = '11111111-1111-4111-8111-111111111111';

describe('BroadcastController', () => {
  let controller: BroadcastController;
  let broadcasts: {
    applyAction: jest.Mock;
    getBroadcastStatus: jest.Mock;
    verifyBroadcastPublication: jest.Mock;
  };

  beforeEach(async () => {
    broadcasts = {
      applyAction: jest.fn(),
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
    }).compile();

    controller = moduleRef.get(BroadcastController);
  });

  it('protects applyBroadcastAction, getBroadcastStatus, and verifyBroadcastPublication with TeacherSessionGuard', () => {
    const actionHandler = Object.getOwnPropertyDescriptor(
      BroadcastController.prototype,
      'applyBroadcastAction',
    )?.value as object;
    const statusHandler = Object.getOwnPropertyDescriptor(
      BroadcastController.prototype,
      'getBroadcastStatus',
    )?.value as object;
    const verifyHandler = Object.getOwnPropertyDescriptor(
      BroadcastController.prototype,
      'verifyBroadcastPublication',
    )?.value as object;

    expect(Reflect.getMetadata(GUARDS_METADATA, actionHandler)).toContain(
      TeacherSessionGuard,
    );
    expect(Reflect.getMetadata(GUARDS_METADATA, statusHandler)).toContain(
      TeacherSessionGuard,
    );
    expect(Reflect.getMetadata(GUARDS_METADATA, verifyHandler)).toContain(
      TeacherSessionGuard,
    );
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
  });
});
