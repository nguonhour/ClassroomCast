import {
  BadRequestException,
  Body,
  Controller,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Req,
  UnauthorizedException,
  UseGuards,
} from '@nestjs/common';
import type { RevokeParticipantMediaResponse } from '@classroomcast/shared';
import { RequestOriginGuard } from '../../common/guards/request-origin.guard';
import { StaffAuthGuard } from '../auth/staff-auth.guard';
import {
  TeacherSessionGuard,
  type RequestWithTeacher,
} from '../auth/teacher-session.guard';
import { ParticipantMediaRevocationService } from './participant-media-revocation.service';

function parseOperationId(body: unknown): string {
  if (!body || typeof body !== 'object') {
    throw new BadRequestException('Request body must be a JSON object');
  }
  const operationId = (body as Record<string, unknown>).operationId;
  if (typeof operationId !== 'string' || !operationId.trim()) {
    throw new BadRequestException('operationId must be a non-empty string');
  }
  return operationId;
}

/**
 * Revokes viewing grants, disconnects the participant from active LiveKit
 * rooms, and verifies absence for a removed or blocked participant (F08, D23,
 * T16.06–T16.08). Supports safe retry after an `UNRESOLVED` outcome.
 *
 * Route: `POST /api/sessions/:id/participants/:pid/media/revoke`
 */
@Controller('sessions')
export class ParticipantMediaRevocationController {
  constructor(private readonly revocation: ParticipantMediaRevocationService) {}

  @Post(':id/participants/:pid/media/revoke')
  @HttpCode(HttpStatus.OK)
  @UseGuards(RequestOriginGuard, StaffAuthGuard, TeacherSessionGuard)
  async revokeParticipantMedia(
    @Param('id', new ParseUUIDPipe()) classroomSessionId: string,
    @Param('pid', new ParseUUIDPipe()) participantId: string,
    @Body() body: unknown,
    @Req() request: RequestWithTeacher,
  ): Promise<RevokeParticipantMediaResponse> {
    if (!request.teacher) {
      throw new UnauthorizedException('Teacher login required');
    }

    const operationId = parseOperationId(body);
    return this.revocation.revokeParticipantMedia({
      classroomSessionId,
      participantId,
      teacher: request.teacher,
      operationId,
    });
  }
}
