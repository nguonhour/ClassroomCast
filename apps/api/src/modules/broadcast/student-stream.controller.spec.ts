import { GUARDS_METADATA } from '@nestjs/common/constants';
import { UnauthorizedException } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { PrismaService } from '../../common/database/prisma.service';
import { RequestOriginGuard } from '../../common/guards/request-origin.guard';
import {
  AdmittedParticipantGuard,
  type RequestWithParticipant,
} from '../participants/admitted-participant.guard';
import { StudentStreamController } from './student-stream.controller';
import { StudentStreamService } from './student-stream.service';
import { RealtimeServer } from '../realtime/realtime.server';

const CLASSROOM_ID = '22222222-2222-4222-8222-222222222222';
const PARTICIPANT_ID = '55555555-5555-4555-8555-555555555555';

describe('StudentStreamController', () => {
  let controller: StudentStreamController;
  let studentStreams: {
    connect: jest.Mock;
    disconnect: jest.Mock;
    getStatus: jest.Mock;
  };
  let realtime: { notifyParticipant: jest.Mock };

  beforeEach(async () => {
    studentStreams = {
      connect: jest.fn(),
      disconnect: jest.fn(),
      getStatus: jest.fn(),
    };
    realtime = { notifyParticipant: jest.fn().mockResolvedValue(undefined) };

    const moduleRef = await Test.createTestingModule({
      controllers: [StudentStreamController],
      providers: [
        AdmittedParticipantGuard,
        { provide: StudentStreamService, useValue: studentStreams },
        { provide: RealtimeServer, useValue: realtime },
        { provide: PrismaService, useValue: {} },
      ],
    })
      .overrideGuard(RequestOriginGuard)
      .useValue({ canActivate: jest.fn() })
      .compile();

    controller = moduleRef.get(StudentStreamController);
  });

  it('protects connect, disconnect, and getStatus with AdmittedParticipantGuard', () => {
    expect(
      Reflect.getMetadata(GUARDS_METADATA, StudentStreamController),
    ).toContain(RequestOriginGuard);

    for (const method of ['connect', 'disconnect', 'getStatus'] as const) {
      const handler = Object.getOwnPropertyDescriptor(
        StudentStreamController.prototype,
        method,
      )?.value as object;
      expect(Reflect.getMetadata(GUARDS_METADATA, handler)).toContain(
        AdmittedParticipantGuard,
      );
    }
  });

  it('throws 401 when request.admittedParticipant is missing', async () => {
    const emptyReq = {} as RequestWithParticipant;

    await expect(controller.connect(CLASSROOM_ID, emptyReq)).rejects.toThrow(
      UnauthorizedException,
    );
    await expect(controller.disconnect(CLASSROOM_ID, emptyReq)).rejects.toThrow(
      UnauthorizedException,
    );
    await expect(controller.getStatus(CLASSROOM_ID, emptyReq)).rejects.toThrow(
      UnauthorizedException,
    );
  });

  it('delegates valid connect, disconnect, and getStatus requests to StudentStreamService', async () => {
    const participant = {
      participantId: PARTICIPANT_ID,
      classroomSessionId: CLASSROOM_ID,
      displayName: 'Student A',
    };
    const req = { admittedParticipant: participant } as RequestWithParticipant;

    const connectResp = { connectionState: 'CONNECTED' };
    const disconnectResp = { connectionState: 'DISCONNECTED' };
    const statusResp = { classroomSessionId: CLASSROOM_ID, broadcast: null };

    studentStreams.connect.mockResolvedValue(connectResp);
    studentStreams.disconnect.mockResolvedValue(disconnectResp);
    studentStreams.getStatus.mockResolvedValue(statusResp);

    await expect(controller.connect(CLASSROOM_ID, req)).resolves.toBe(
      connectResp,
    );
    await expect(controller.disconnect(CLASSROOM_ID, req)).resolves.toBe(
      disconnectResp,
    );
    await expect(controller.getStatus(CLASSROOM_ID, req)).resolves.toBe(
      statusResp,
    );
    expect(realtime.notifyParticipant).toHaveBeenNthCalledWith(
      1,
      'participant:joined',
      { classroomSessionId: CLASSROOM_ID, participantId: PARTICIPANT_ID },
    );
    expect(realtime.notifyParticipant).toHaveBeenNthCalledWith(
      2,
      'participant:disconnected',
      { classroomSessionId: CLASSROOM_ID, participantId: PARTICIPANT_ID },
    );
  });
});
