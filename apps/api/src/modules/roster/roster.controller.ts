import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Req,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import {
  ApiBadRequestResponse,
  ApiBody,
  ApiConflictResponse,
  ApiConsumes,
  ApiCookieAuth,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiPayloadTooLargeResponse,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import type {
  AddRosterEntryRequest,
  EditRosterEntryRequest,
  RosterEntry,
  RosterImportMode,
  RosterImportResponse,
  RosterListResponse,
} from '@classroomcast/shared';
import Joi from 'joi';
import type { StaffRequest } from '../auth/staff-auth.guard';
import { RequireStaffRole } from '../auth/staff-role.guard';
import {
  MAX_ROSTER_NAME_LENGTH,
  NAME_CHARACTERS,
  STUDENT_REFERENCE,
} from './roster-rules';
import { rosterError, RosterService } from './roster.service';

/** UI21: a class list over 200 KB is refused. */
const MAX_CSV_BYTES = 200_000;

const name = Joi.string()
  .trim()
  .max(MAX_ROSTER_NAME_LENGTH)
  .pattern(NAME_CHARACTERS);
const studentReference = Joi.string()
  .trim()
  .uppercase()
  .pattern(STUDENT_REFERENCE)
  .allow('', null);

const addSchema = Joi.object<AddRosterEntryRequest>({
  name: name.required(),
  studentReference,
}).required();
const editSchema = Joi.object<EditRosterEntryRequest>({
  name,
  studentReference,
})
  .min(1)
  .required();
const importSchema = Joi.object<{ mode: RosterImportMode; dryRun: boolean }>({
  mode: Joi.string().valid('ADD', 'REPLACE').required(),
  dryRun: Joi.boolean().default(false),
}).required();

function parse<T>(schema: Joi.ObjectSchema<T>, body: unknown): T {
  const result = schema.validate(body);
  if (result.error) {
    throw new BadRequestException(
      rosterError('INVALID_REQUEST', result.error.message),
    );
  }
  return result.value;
}

const uuid = new ParseUUIDPipe({
  exceptionFactory: () =>
    new BadRequestException(rosterError('INVALID_REQUEST')),
});

const ENTRY_SCHEMA = {
  type: 'object',
  required: [
    'rosterEntryId',
    'name',
    'studentReference',
    'source',
    'createdAt',
    'updatedAt',
  ],
  properties: {
    rosterEntryId: { type: 'string', format: 'uuid' },
    name: { type: 'string' },
    studentReference: { type: 'string', nullable: true, example: 'WPA-051' },
    source: { type: 'string', enum: ['MANUAL', 'CSV'] },
    createdAt: { type: 'string', format: 'date-time' },
    updatedAt: { type: 'string', format: 'date-time' },
  },
};

const INPUT_PROPERTIES = {
  name: { type: 'string' as const, maxLength: MAX_ROSTER_NAME_LENGTH },
  studentReference: {
    type: 'string' as const,
    nullable: true,
    example: 'WPA-051',
  },
};

const count = { type: 'integer' };
const IMPORT_SCHEMA = {
  type: 'object',
  required: ['dryRun', 'added', 'alreadyListed', 'invalid', 'removed', 'rows'],
  properties: {
    dryRun: { type: 'boolean' },
    added: count,
    alreadyListed: count,
    invalid: count,
    removed: count,
    rows: {
      type: 'array',
      items: {
        type: 'object',
        required: ['line', 'name', 'studentReference', 'result', 'error'],
        properties: {
          line: count,
          name: { type: 'string' },
          studentReference: { type: 'string', nullable: true },
          result: {
            type: 'string',
            enum: ['NEW', 'ALREADY_LISTED', 'INVALID'],
          },
          error: {
            type: 'string',
            nullable: true,
            enum: [
              'NAME_REQUIRED',
              'INVALID_NAME',
              'INVALID_REFERENCE',
              'REPEATED_IN_FILE',
            ],
          },
        },
      },
    },
  },
};

const CONFLICT = {
  description:
    '`DUPLICATE_REFERENCE`: another student on the list has this reference. `NAME_NEEDS_REFERENCE`: the name is already on the list. `ATTENDANCE_FINALISED`: the list is locked.',
};

/**
 * The owning teacher keeps the expected roster of a class (T16.20–T16.24).
 * The list is only for attendance; it gives no access to the class.
 */
@ApiTags('Expected roster')
@ApiCookieAuth('staff_access')
@ApiBadRequestResponse({ description: '`INVALID_REQUEST`' })
@ApiUnauthorizedResponse({ description: 'No valid staff session.' })
@ApiForbiddenResponse({
  description: 'Not a teacher, or the class belongs to another teacher.',
})
@ApiNotFoundResponse({ description: '`NOT_FOUND`' })
@RequireStaffRole('TCH')
@Controller('sessions/:id/roster')
export class RosterController {
  constructor(private readonly roster: RosterService) {}

  @ApiOperation({ summary: 'List the students expected in a class' })
  @ApiOkResponse({
    schema: {
      type: 'object',
      required: ['entries'],
      properties: { entries: { type: 'array', items: ENTRY_SCHEMA } },
    },
  })
  @Get()
  async list(
    @Param('id', uuid) classroomSessionId: string,
    @Req() request: StaffRequest,
  ): Promise<RosterListResponse> {
    return {
      entries: await this.roster.list({
        teacherId: request.user.id,
        classroomSessionId,
      }),
    };
  }

  @ApiOperation({ summary: 'Add one expected student' })
  @ApiBody({
    schema: {
      type: 'object',
      required: ['name'],
      properties: INPUT_PROPERTIES,
    },
  })
  @ApiCreatedResponse({ schema: ENTRY_SCHEMA })
  @ApiConflictResponse(CONFLICT)
  @Post()
  add(
    @Param('id', uuid) classroomSessionId: string,
    @Req() request: StaffRequest,
    @Body() body: unknown,
  ): Promise<RosterEntry> {
    return this.roster.add({
      teacherId: request.user.id,
      classroomSessionId,
      input: parse(addSchema, body),
    });
  }

  @ApiOperation({ summary: 'Correct an expected student' })
  @ApiBody({
    schema: { type: 'object', minProperties: 1, properties: INPUT_PROPERTIES },
  })
  @ApiOkResponse({ schema: ENTRY_SCHEMA })
  @ApiConflictResponse(CONFLICT)
  @Patch(':entryId')
  edit(
    @Param('id', uuid) classroomSessionId: string,
    @Param('entryId', uuid) rosterEntryId: string,
    @Req() request: StaffRequest,
    @Body() body: unknown,
  ): Promise<RosterEntry> {
    return this.roster.edit({
      teacherId: request.user.id,
      classroomSessionId,
      rosterEntryId,
      input: parse(editSchema, body),
    });
  }

  @ApiOperation({
    summary: 'Take a student off the list',
    description:
      'Their attendance leaves the class list too, but the saved record is kept. Their join request is not affected.',
  })
  @ApiNoContentResponse()
  @Delete(':entryId')
  @HttpCode(204)
  remove(
    @Param('id', uuid) classroomSessionId: string,
    @Param('entryId', uuid) rosterEntryId: string,
    @Req() request: StaffRequest,
  ): Promise<void> {
    return this.roster.remove({
      teacherId: request.user.id,
      classroomSessionId,
      rosterEntryId,
    });
  }

  @ApiOperation({
    summary: 'Import expected students from a CSV file',
    description:
      'Columns: name, then an optional student reference. A header row may name them (`name`, `student_ref`) in any order. Invalid rows are reported and skipped.',
  })
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      required: ['file', 'mode'],
      properties: {
        file: { type: 'string', format: 'binary' },
        mode: { type: 'string', enum: ['ADD', 'REPLACE'] },
        dryRun: { type: 'boolean', default: false },
      },
    },
  })
  @ApiOkResponse({ schema: IMPORT_SCHEMA })
  @ApiBadRequestResponse({
    description: '`INVALID_REQUEST`, `INVALID_CSV` or `NO_VALID_ROWS`',
  })
  @ApiPayloadTooLargeResponse({ description: 'The file is over 200 KB.' })
  @Post('import')
  @HttpCode(200)
  @UseInterceptors(
    FileInterceptor('file', { limits: { fileSize: MAX_CSV_BYTES } }),
  )
  importCsv(
    @Param('id', uuid) classroomSessionId: string,
    @Req() request: StaffRequest,
    @Body() body: unknown,
    @UploadedFile() file?: { buffer: Buffer },
  ): Promise<RosterImportResponse> {
    const options = parse(importSchema, body);
    if (!file) {
      throw new BadRequestException(
        rosterError('INVALID_REQUEST', 'Expected a CSV file in "file"'),
      );
    }
    return this.roster.importCsv({
      teacherId: request.user.id,
      classroomSessionId,
      file: file.buffer,
      ...options,
    });
  }
}
