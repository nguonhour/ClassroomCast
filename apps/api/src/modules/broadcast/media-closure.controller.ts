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
import type { CloseClassroomMediaResponse } from '@classroomcast/shared';
import { RequestOriginGuard } from '../../common/guards/request-origin.guard';
import { StaffAuthGuard } from '../auth/staff-auth.guard';
import { MediaClosureService } from './media-closure.service';
import {
  TeacherSessionGuard,
  type RequestWithTeacher,
} from '../auth/teacher-session.guard';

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
 * Revokes future media grants and terminates active LiveKit rooms when a
 * classroom closes (F13, D23).
 *
 * Route: `POST /api/sessions/:id/media/close`
 */
@Controller('sessions')
export class MediaClosureController {
  constructor(private readonly mediaClosure: MediaClosureService) {}

  @Post(':id/media/close')
  @HttpCode(HttpStatus.OK)
  @UseGuards(RequestOriginGuard, StaffAuthGuard, TeacherSessionGuard)
  async closeClassroomMedia(
    @Param('id', new ParseUUIDPipe()) classroomSessionId: string,
    @Body() body: unknown,
    @Req() request: RequestWithTeacher,
  ): Promise<CloseClassroomMediaResponse> {
    if (!request.teacher) {
      throw new UnauthorizedException('Teacher login required');
    }

    const operationId = parseOperationId(body);
    return this.mediaClosure.closeClassroomMedia({
      classroomSessionId,
      teacher: request.teacher,
      operationId,
    });
  }
}
