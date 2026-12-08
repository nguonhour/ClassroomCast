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
import type { PublishMediaTokenResponse } from '@classroomcast/shared';
import { MediaTokenService } from './media-token.service';
import {
  TeacherSessionGuard,
  type RequestWithTeacher,
} from './teacher-session.guard';

/**
 * Issues temporary, room-scoped LiveKit media tokens.
 *
 * Canonical route from docs/architecture/05-api-design.md:
 * `POST /api/sessions/:id/media-token` (global `/api` prefix set in main.ts).
 */
@Controller('sessions')
export class MediaTokenController {
  constructor(private readonly mediaTokens: MediaTokenService) {}

  @Post(':id/media-token')
  @HttpCode(HttpStatus.OK)
  @UseGuards(TeacherSessionGuard)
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
}
