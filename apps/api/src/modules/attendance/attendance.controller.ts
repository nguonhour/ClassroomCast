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
  Query,
  Req,
  Res,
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
  ApiProduces,
  ApiQuery,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import type {
  AttendanceResponse,
  AttendanceSummary,
  CorrectAttendanceRequest,
  MatchAttendanceRequest,
  StudentAttendance,
} from '@classroomcast/shared';
import type { Response } from 'express';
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

/** An IANA name such as `Asia/Phnom_Penh`, as browsers report it. */
const exportSchema = Joi.object<{ timeZone: string }>({
  timeZone: Joi.string()
    .max(64)
    .default('UTC')
    .custom((value: string) => {
      new Intl.DateTimeFormat('en', { timeZone: value });
      return value;
    }),
});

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

const count = { type: 'integer', minimum: 0 };
const SUMMARY_PROPERTIES = {
  classState: ATTENDANCE_PROPERTIES.classState,
  openedAt: nullableTime,
  onTimeUntil: nullableTime,
  finalisedAt: nullableTime,
  expected: count,
  present: count,
  late: count,
  pending: count,
  absent: count,
  attendedPercent: { ...count, maximum: 100 },
  corrected: count,
  unmatched: count,
};
const ATTENDANCE_SUMMARY_SCHEMA = {
  type: 'object',
  required: Object.keys(SUMMARY_PROPERTIES),
  properties: SUMMARY_PROPERTIES,
};

/**
 * The owning teacher's attendance of one class (T16.25–T16.29) and its
 * reports (T21.04, T21.05).
 */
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

  @ApiOperation({ summary: 'Read the attendance totals of a class' })
  @ApiOkResponse({ schema: ATTENDANCE_SUMMARY_SCHEMA })
  @Get('summary')
  summary(
    @Param('id', uuid) classroomSessionId: string,
    @Req() request: StaffRequest,
  ): Promise<AttendanceSummary> {
    return this.attendance.summary({
      teacherId: request.user.id,
      classroomSessionId,
    });
  }

  @ApiOperation({
    summary: 'Download the attendance of a class as CSV',
    description:
      'The file name ends in `-provisional` until attendance is finalised.',
  })
  @ApiQuery({
    name: 'timeZone',
    required: false,
    description: 'IANA time zone of the times in the file. UTC by default.',
    schema: { type: 'string', example: 'Asia/Phnom_Penh' },
  })
  @ApiProduces('text/csv')
  @ApiOkResponse({ schema: { type: 'string', format: 'binary' } })
  @Get('export')
  async export(
    @Param('id', uuid) classroomSessionId: string,
    @Query() query: unknown,
    @Req() request: StaffRequest,
    @Res({ passthrough: true }) response: Response,
  ): Promise<string> {
    const { fileName, csv } = await this.attendance.export({
      teacherId: request.user.id,
      classroomSessionId,
      ...parse(exportSchema, query),
    });
    // Also sets the content type, from the extension.
    response.attachment(fileName);
    // Student names must not stay in a shared computer's cache.
    response.setHeader('Cache-Control', 'no-store');
    return csv;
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
