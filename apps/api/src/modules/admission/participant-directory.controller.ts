import {
  BadRequestException,
  Controller,
  ForbiddenException,
  Get,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Req,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiCookieAuth,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import type {
  ParticipantListResponse,
  ParticipantReadErrorCode,
  ParticipantSummary,
} from '@classroomcast/shared';
import type { StaffRequest } from '../auth/staff-auth.guard';
import { RequireStaffRole } from '../auth/staff-role.guard';
import { errorBody } from '../../common/openapi/error-body';
import { ParticipantDirectoryService } from './participant-directory.service';

const fail = (code: ParticipantReadErrorCode) => ({ code });

const uuid = new ParseUUIDPipe({
  exceptionFactory: () => new BadRequestException(fail('INVALID_REQUEST')),
});

const nullableTime = { type: 'string', format: 'date-time', nullable: true };

const SUMMARY_SCHEMA = {
  type: 'object',
  required: [
    'participantId',
    'displayName',
    'admissionState',
    'connectionState',
    'requestedAt',
    'admittedAt',
    'rejectedAt',
    'removedAt',
    'blockedAt',
    'lastSeenAt',
    'mediaAccess',
  ],
  properties: {
    participantId: { type: 'string', format: 'uuid' },
    displayName: { type: 'string', nullable: true },
    admissionState: {
      type: 'string',
      enum: ['PENDING', 'ADMITTED', 'REJECTED', 'REMOVED', 'BLOCKED'],
    },
    connectionState: { type: 'string', enum: ['CONNECTED', 'DISCONNECTED'] },
    requestedAt: { type: 'string', format: 'date-time' },
    admittedAt: nullableTime,
    rejectedAt: nullableTime,
    removedAt: nullableTime,
    blockedAt: nullableTime,
    lastSeenAt: nullableTime,
    mediaAccess: {
      type: 'string',
      enum: ['ENDED', 'UNRESOLVED', 'NONE'],
      nullable: true,
      description:
        'Outcome of the latest REMOVE, BLOCK or media revoke; null if never removed or blocked.',
    },
  },
};

function toError(status: 'not_found' | 'not_owner') {
  return status === 'not_found'
    ? new NotFoundException(fail('NOT_FOUND'))
    : new ForbiddenException(fail('ACCESS_DENIED'));
}

/**
 * The owning teacher reads who is in a class (T16.01) and one participant
 * (T16.02). The browser's identity reference is never returned.
 */
@ApiTags('Participants')
@ApiCookieAuth('staff_access')
@ApiBadRequestResponse({ schema: errorBody('INVALID_REQUEST') })
@ApiUnauthorizedResponse({ description: 'No valid staff session.' })
@ApiForbiddenResponse({
  description: 'Not a teacher, or the class belongs to another teacher.',
})
@ApiNotFoundResponse({ schema: errorBody('NOT_FOUND') })
@Controller('sessions')
export class ParticipantDirectoryController {
  constructor(private readonly directory: ParticipantDirectoryService) {}

  @ApiOperation({ summary: 'List the participants of a class' })
  @ApiOkResponse({
    description: 'Every participant, oldest request first.',
    schema: {
      type: 'object',
      required: ['participants'],
      properties: { participants: { type: 'array', items: SUMMARY_SCHEMA } },
    },
  })
  @Get(':id/participants')
  @RequireStaffRole('TCH')
  async list(
    @Param('id', uuid) classroomSessionId: string,
    @Req() request: StaffRequest,
  ): Promise<ParticipantListResponse> {
    const result = await this.directory.list({
      teacherId: request.user.id,
      classroomSessionId,
    });
    if (result.status !== 'ok') throw toError(result.status);
    return { participants: result.participants };
  }

  @ApiOperation({ summary: 'Read one participant of a class' })
  @ApiOkResponse({ schema: SUMMARY_SCHEMA })
  @Get(':id/participants/:pid')
  @RequireStaffRole('TCH')
  async get(
    @Param('id', uuid) classroomSessionId: string,
    @Param('pid', uuid) participantId: string,
    @Req() request: StaffRequest,
  ): Promise<ParticipantSummary> {
    const result = await this.directory.get({
      teacherId: request.user.id,
      classroomSessionId,
      participantId,
    });
    if (result.status !== 'ok') throw toError(result.status);
    return result.participant;
  }
}
