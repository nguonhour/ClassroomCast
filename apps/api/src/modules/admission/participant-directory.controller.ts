import {
  BadRequestException,
  Controller,
  ForbiddenException,
  Get,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Query,
  Req,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiCookieAuth,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiQuery,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import type {
  ParticipantListResponse,
  ParticipantReadErrorCode,
  ParticipantSummary,
} from '@classroomcast/shared';
import Joi from 'joi';
import type { StaffRequest } from '../auth/staff-auth.guard';
import { RequireStaffRole } from '../auth/staff-role.guard';
import { errorBody } from '../../common/openapi/error-body';
import { PAGE_API_QUERIES, pageQuery } from '../../common/pagination/page';
import {
  ParticipantDirectoryService,
  type ParticipantQuery,
} from './participant-directory.service';

const ADMISSION_STATES = [
  'PENDING',
  'ADMITTED',
  'REJECTED',
  'REMOVED',
  'BLOCKED',
];
const CONNECTION_STATES = ['CONNECTED', 'DISCONNECTED'];

const listSchema = pageQuery<
  Pick<ParticipantQuery, 'admissionState' | 'connectionState'>
>({
  admissionState: Joi.string().valid(...ADMISSION_STATES),
  connectionState: Joi.string().valid(...CONNECTION_STATES),
});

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
      enum: ADMISSION_STATES,
    },
    connectionState: { type: 'string', enum: CONNECTION_STATES },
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
    description: 'One page of participants, oldest request first.',
    schema: {
      type: 'object',
      required: ['participants', 'total', 'nextCursor'],
      properties: {
        participants: { type: 'array', items: SUMMARY_SCHEMA },
        total: { type: 'integer', minimum: 0 },
        nextCursor: { type: 'string', format: 'uuid', nullable: true },
      },
    },
  })
  @ApiQuery({
    name: 'q',
    required: false,
    description: 'Part of the name, in any letter case.',
    schema: { type: 'string' },
  })
  @ApiQuery({
    name: 'admissionState',
    required: false,
    schema: { type: 'string', enum: ADMISSION_STATES },
  })
  @ApiQuery({
    name: 'connectionState',
    required: false,
    schema: { type: 'string', enum: CONNECTION_STATES },
  })
  @ApiQuery(PAGE_API_QUERIES[0])
  @ApiQuery(PAGE_API_QUERIES[1])
  @Get(':id/participants')
  @RequireStaffRole('TCH')
  async list(
    @Param('id', uuid) classroomSessionId: string,
    @Query() query: unknown,
    @Req() request: StaffRequest,
  ): Promise<ParticipantListResponse> {
    const search = listSchema.validate(query);
    if (search.error) {
      throw new BadRequestException({
        ...fail('INVALID_REQUEST'),
        message: search.error.message,
      });
    }
    const result = await this.directory.list({
      teacherId: request.user.id,
      classroomSessionId,
      query: search.value,
    });
    if (result.status !== 'ok') throw toError(result.status);
    const { participants, total, nextCursor } = result;
    return { participants, total, nextCursor };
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
