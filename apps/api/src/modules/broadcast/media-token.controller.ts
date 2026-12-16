import {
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
import type {
  PublishMediaTokenResponse,
  SubscribeMediaTokenResponse,
} from '@classroomcast/shared';
import { RequestOriginGuard } from '../../common/guards/request-origin.guard';
import { StaffAuthGuard } from '../auth/staff-auth.guard';
import {
  AdmittedParticipantGuard,
  type RequestWithParticipant,
} from '../participants/admitted-participant.guard';
import { MediaTokenService } from './media-token.service';
import {
  TeacherSessionGuard,
  type RequestWithTeacher,
} from '../auth/teacher-session.guard';

/**
 * Issues temporary, room-scoped LiveKit media tokens.
 *
 * Canonical route family from docs/architecture/05-api-design.md:
 * - `POST /api/sessions/:id/media-token` (owning teacher publish token)
 * - `POST /api/sessions/:id/media-token/subscribe` (admitted student subscribe token)
 */
@Controller('sessions')
export class MediaTokenController {
  constructor(private readonly mediaTokens: MediaTokenService) {}

  @Post(':id/media-token')
  @HttpCode(HttpStatus.OK)
  @UseGuards(RequestOriginGuard, StaffAuthGuard, TeacherSessionGuard)
  async issueTeacherPublishToken(
    @Param('id', new ParseUUIDPipe()) classroomSessionId: string,
    @Req() request: RequestWithTeacher,
  ): Promise<PublishMediaTokenResponse> {
    if (!request.teacher) {
      throw new UnauthorizedException('Teacher login required');
    }

    return this.mediaTokens.issueTeacherPublishToken({
      classroomSessionId,
      teacher: request.teacher,
    });
  }

  @Post(':id/media-token/subscribe')
  @HttpCode(HttpStatus.OK)
  @UseGuards(RequestOriginGuard, AdmittedParticipantGuard)
  async issueStudentSubscribeToken(
    @Param('id', new ParseUUIDPipe()) classroomSessionId: string,
    @Req() request: RequestWithParticipant,
  ): Promise<SubscribeMediaTokenResponse> {
    if (!request.admittedParticipant) {
      throw new UnauthorizedException('Student classroom session required');
    }

    return this.mediaTokens.issueStudentSubscribeToken({
      classroomSessionId,
      participant: request.admittedParticipant,
    });
  }
}
