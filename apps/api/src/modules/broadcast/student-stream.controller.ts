import {
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Req,
  UnauthorizedException,
  UseGuards,
} from '@nestjs/common';
import type {
  StudentStreamConnectResponse,
  StudentStreamDisconnectResponse,
  StudentStreamStatusResponse,
} from '@classroomcast/shared';
import {
  AdmittedParticipantGuard,
  type RequestWithParticipant,
} from '../participants/admitted-participant.guard';
import { RequestOriginGuard } from '../../common/guards/request-origin.guard';
import { StudentStreamService } from './student-stream.service';

/**
 * Connects an admitted guest student to the teacher's published LiveKit
 * screen stream and tracks their independent connection state.
 *
 * Routes:
 * - `POST /api/sessions/:id/stream/connect`
 * - `POST /api/sessions/:id/stream/disconnect`
 * - `GET  /api/sessions/:id/stream/status`
 */
@Controller('sessions')
@UseGuards(RequestOriginGuard)
export class StudentStreamController {
  constructor(private readonly studentStreams: StudentStreamService) {}

  @Post(':id/stream/connect')
  @HttpCode(HttpStatus.OK)
  @UseGuards(AdmittedParticipantGuard)
  async connect(
    @Param('id', new ParseUUIDPipe()) classroomSessionId: string,
    @Req() request: RequestWithParticipant,
  ): Promise<StudentStreamConnectResponse> {
    if (!request.admittedParticipant) {
      throw new UnauthorizedException('Student classroom session required');
    }

    return this.studentStreams.connect({
      classroomSessionId,
      participant: request.admittedParticipant,
    });
  }

  @Post(':id/stream/disconnect')
  @HttpCode(HttpStatus.OK)
  @UseGuards(AdmittedParticipantGuard)
  async disconnect(
    @Param('id', new ParseUUIDPipe()) classroomSessionId: string,
    @Req() request: RequestWithParticipant,
  ): Promise<StudentStreamDisconnectResponse> {
    if (!request.admittedParticipant) {
      throw new UnauthorizedException('Student classroom session required');
    }

    return this.studentStreams.disconnect({
      classroomSessionId,
      participant: request.admittedParticipant,
    });
  }

  @Get(':id/stream/status')
  @UseGuards(AdmittedParticipantGuard)
  async getStatus(
    @Param('id', new ParseUUIDPipe()) classroomSessionId: string,
    @Req() request: RequestWithParticipant,
  ): Promise<StudentStreamStatusResponse> {
    if (!request.admittedParticipant) {
      throw new UnauthorizedException('Student classroom session required');
    }

    return this.studentStreams.getStatus({
      classroomSessionId,
      participant: request.admittedParticipant,
    });
  }
}
