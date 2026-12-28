import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Req,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBody,
  ApiConflictResponse,
  ApiCookieAuth,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import type {
  AttendanceResponse,
  CorrectAttendanceRequest,
  MatchAttendanceRequest,
  StudentAttendance,
} from '@classroomcast/shared';
import Joi from 'joi';
import type { StaffRequest } from '../auth/staff-auth.guard';
import { RequireStaffRole } from '../auth/staff-role.guard';
import { attendanceError, AttendanceService } from './attendance.service';

/** UI22: a correction needs a reason of at least 10 characters. */
const MIN_REASON_LENGTH = 10;
const MAX_REASON_LENGTH = 500;
const CORRECTED = ['PRESENT', 'LATE', 'ABSENT'];
const STATUSES = ['PRESENT', 'LATE', 'PENDING', 'ABSENT'];

const matchSchema = Joi.object<MatchAttendanceRequest>({
  participantId: Joi.string().uuid().required(),
}).required();
const correctSchema = Joi.object<CorrectAttendanceRequest>({
  status: Joi.string()
    .valid(...CORRECTED)
    .required(),
  reason: Joi.string()
    .trim()
    .min(MIN_REASON_LENGTH)
    .max(MAX_REASON_LENGTH)
    // No control characters except line breaks and tabs: PostgreSQL text
    // cannot hold NUL.
    .pattern(/^[\P{Cc}\s]*$/u)
    .required(),
}).required();

function parse<T>(schema: Joi.ObjectSchema<T>, body: unknown): T {
  const result = schema.validate(body);
  if (result.error) {
    throw new BadRequestException(
      attendanceError('INVALID_REQUEST', result.error.message),
    );
  }
  return result.value;
}

const uuid = new ParseUUIDPipe({
  exceptionFactory: () =>
    new BadRequestException(attendanceError('INVALID_REQUEST')),
});

const text = { type: 'string' };
const nullableText = { type: 'string', nullable: true };
const id = { type: 'string', format: 'uuid' };
const time = { type: 'string', format: 'date-time' };
const nullableTime = { ...time, nullable: true };

const STUDENT_PROPERTIES = {
  rosterEntryId: id,
  name: text,
  studentReference: nullableText,
  status: { type: 'string', enum: STATUSES },
  automaticStatus: { type: 'string', enum: STATUSES },
  correction: {
    type: 'object',
    nullable: true,
    required: ['status', 'reason', 'correctedBy', 'correctedAt'],
    properties: {
      status: { type: 'string', enum: CORRECTED },
      reason: text,
      correctedBy: text,
      correctedAt: time,
    },
  },
  participantId: { ...id, nullable: true },
  joinedAs: nullableText,
  firstRequestedAt: nullableTime,
  waiting: { type: 'boolean' },
};
const STUDENT_SCHEMA = {
  type: 'object',
  required: Object.keys(STUDENT_PROPERTIES),
  properties: STUDENT_PROPERTIES,
};

const GUEST_PROPERTIES = {
  participantId: id,
  displayName: nullableText,
  studentReference: nullableText,
  requestedAt: time,
};
const ATTENDANCE_PROPERTIES = {
  classState: { type: 'string', enum: ['NOT_STARTED', 'OPEN', 'ENDED'] },
  openedAt: nullableTime,
  onTimeUntil: nullableTime,
  finalisedAt: nullableTime,
  students: { type: 'array', items: STUDENT_SCHEMA },
  unmatched: {
    type: 'array',
    items: {
      type: 'object',
      required: Object.keys(GUEST_PROPERTIES),
      properties: GUEST_PROPERTIES,
    },
  },
};
const ATTENDANCE_SCHEMA = {
  type: 'object',
  required: Object.keys(ATTENDANCE_PROPERTIES),
  properties: ATTENDANCE_PROPERTIES,
};

/** The owning teacher's attendance of one class (T16.25–T16.29). */
@ApiTags('Attendance')
@ApiCookieAuth('staff_access')
@ApiBadRequestResponse({ description: '`INVALID_REQUEST`' })
@ApiUnauthorizedResponse({ description: 'No valid staff session.' })
@ApiForbiddenResponse({
  description: 'Not a teacher, or the class belongs to another teacher.',
})
@ApiNotFoundResponse({ description: '`NOT_FOUND`' })
@RequireStaffRole('TCH')
@Controller('sessions/:id/attendance')
export class AttendanceController {
  constructor(private readonly attendance: AttendanceService) {}

  @ApiOperation({ summary: 'List the attendance of a class' })
  @ApiOkResponse({ schema: ATTENDANCE_SCHEMA })
  @Get()
  list(
    @Param('id', uuid) classroomSessionId: string,
    @Req() request: StaffRequest,
  ): Promise<AttendanceResponse> {
    return this.attendance.list({
      teacherId: request.user.id,
      classroomSessionId,
    });
  }

  @ApiOperation({
    summary: 'Finalise attendance',
    description:
      'Pending students become Absent and the expected list is locked. Matches and corrections stay possible. Asking again changes nothing.',
  })
  @ApiOkResponse({ schema: ATTENDANCE_SCHEMA })
  @ApiConflictResponse({
    description: '`CLASS_NOT_ENDED` or `CLASS_CANCELLED`',
  })
  @Post('finalise')
  @HttpCode(200)
  finalise(
    @Param('id', uuid) classroomSessionId: string,
    @Req() request: StaffRequest,
  ): Promise<AttendanceResponse> {
    return this.attendance.finalise({
      teacherId: request.user.id,
      classroomSessionId,
    });
  }

  @ApiOperation({ summary: 'Match a guest to an expected student' })
  @ApiBody({
    schema: {
      type: 'object',
      required: ['participantId'],
      properties: { participantId: { type: 'string', format: 'uuid' } },
    },
  })
  @ApiOkResponse({ schema: STUDENT_SCHEMA })
  @ApiConflictResponse({ description: '`NOT_ADMITTED` or `ALREADY_MATCHED`' })
  @Post(':entryId/match')
  @HttpCode(200)
  match(
    @Param('id', uuid) classroomSessionId: string,
    @Param('entryId', uuid) rosterEntryId: string,
    @Req() request: StaffRequest,
    @Body() body: unknown,
  ): Promise<StudentAttendance> {
    return this.attendance.match({
      teacherId: request.user.id,
      classroomSessionId,
      rosterEntryId,
      ...parse(matchSchema, body),
    });
  }

  @ApiOperation({
    summary: "Correct a student's attendance",
    description: 'The automatic result is kept beside the correction.',
  })
  @ApiBody({
    schema: {
      type: 'object',
      required: ['status', 'reason'],
      properties: {
        status: { type: 'string', enum: CORRECTED },
        reason: {
          type: 'string',
          minLength: MIN_REASON_LENGTH,
          maxLength: MAX_REASON_LENGTH,
        },
      },
    },
  })
  @ApiOkResponse({ schema: STUDENT_SCHEMA })
  @ApiConflictResponse({ description: '`STATUS_UNCHANGED`' })
  @Put(':entryId/correction')
  correct(
    @Param('id', uuid) classroomSessionId: string,
    @Param('entryId', uuid) rosterEntryId: string,
    @Req() request: StaffRequest,
    @Body() body: unknown,
  ): Promise<StudentAttendance> {
    return this.attendance.correct({
      teacherId: request.user.id,
      classroomSessionId,
      rosterEntryId,
      input: parse(correctSchema, body),
    });
  }

  @ApiOperation({ summary: 'Go back to the automatic result' })
  @ApiOkResponse({ schema: STUDENT_SCHEMA })
  @Delete(':entryId/correction')
  undoCorrection(
    @Param('id', uuid) classroomSessionId: string,
    @Param('entryId', uuid) rosterEntryId: string,
    @Req() request: StaffRequest,
  ): Promise<StudentAttendance> {
    return this.attendance.undoCorrection({
      teacherId: request.user.id,
      classroomSessionId,
      rosterEntryId,
    });
  }
}
