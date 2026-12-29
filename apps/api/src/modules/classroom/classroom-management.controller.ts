import { NetworkScopesService } from '../network-scopes/network-scopes.service';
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
} from '@nestjs/common';
import { ApiBody, ApiCookieAuth, ApiTags } from '@nestjs/swagger';
import Joi from 'joi';
import type {
  CreateClassroomRequest,
  UpdateClassroomRequest,
} from '@classroomcast/shared';
import { RequireStaffRole } from '../auth/staff-role.guard';
import type { StaffRequest } from '../auth/staff-auth.guard';
import { RealtimeServer } from '../realtime/realtime.server';
import { ClassroomManagementService } from './classroom-management.service';

const fields = {
  title: Joi.string().trim().max(200),
  description: Joi.string().trim().allow('', null),
  capacity: Joi.number().integer().min(1).max(150),
  admissionMode: Joi.string().valid('AUTO', 'MANUAL'),
  policyProfileId: Joi.string().uuid().allow(null),
};
const createSchema = Joi.object<CreateClassroomRequest>({
  ...fields,
  title: fields.title.required(),
  capacity: fields.capacity.required(),
  admissionMode: fields.admissionMode.required(),
  scopeId: Joi.string().uuid().required(),
});
const editSchema = Joi.object<UpdateClassroomRequest>(fields).min(1);

function parse<T>(schema: Joi.ObjectSchema<T>, body: unknown): T {
  if (!body || typeof body !== 'object' || Array.isArray(body))
    throw new BadRequestException('Expected a classroom object');
  const result = schema.validate(body, { convert: false });
  if (result.error) throw new BadRequestException(result.error.message);
  return result.value;
}

const properties = {
  title: { type: 'string' as const, maxLength: 200 },
  capacity: { type: 'integer' as const, minimum: 1, maximum: 150 },
  description: { type: 'string' as const, nullable: true },
  admissionMode: { type: 'string' as const, enum: ['MANUAL', 'AUTO'] },
  policyProfileId: { type: 'string' as const, format: 'uuid', nullable: true },
};

@ApiTags('Teacher classrooms')
@ApiCookieAuth('staff_access')
@RequireStaffRole('TCH')
@Controller()
export class ClassroomManagementController {
  constructor(
    private readonly networkScopes: NetworkScopesService,
    private readonly classrooms: ClassroomManagementService,
    private readonly realtime: RealtimeServer,
  ) {}

  @Get('scopes')
  scopes(@Req() req: StaffRequest) {
    return this.networkScopes.scopes(req.user.id);
  }

  @Post('sessions')
  @ApiBody({
    schema: {
      type: 'object',
      required: ['title', 'scopeId', 'capacity', 'admissionMode'],
      properties: {
        ...properties,
        scopeId: { type: 'string', format: 'uuid' },
      },
    },
  })
  async create(@Req() req: StaffRequest, @Body() body: unknown) {
    const result = await this.classrooms.create(
      req.user.id,
      parse(createSchema, body),
    );
    await this.realtime.refreshTeacherRooms(req.user.id);
    return result;
  }

  @Get('sessions')
  list(@Req() req: StaffRequest) {
    return this.classrooms.list(req.user.id);
  }

  @Get('sessions/:id')
  detail(@Req() req: StaffRequest, @Param('id', ParseUUIDPipe) id: string) {
    return this.classrooms.detail(req.user.id, id);
  }

  @Patch('sessions/:id')
  @ApiBody({
    schema: {
      type: 'object',
      minProperties: 1,
      additionalProperties: false,
      properties,
    },
  })
  edit(
    @Req() req: StaffRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: unknown,
  ) {
    return this.classrooms.edit(req.user.id, id, parse(editSchema, body));
  }

  @Post('sessions/:id/start')
  @HttpCode(200)
  async start(
    @Req() req: StaffRequest,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    try {
      return await this.classrooms.start(req.user.id, id);
    } finally {
      // A started class, or a restricted Start that ended in a cancellation,
      // changes which classroom rooms the teacher's sockets belong to.
      await this.realtime.refreshTeacherRooms(req.user.id);
    }
  }

  @Post('sessions/:id/end')
  @HttpCode(200)
  async end(@Req() req: StaffRequest, @Param('id', ParseUUIDPipe) id: string) {
    try {
      return await this.classrooms.end(req.user, id);
    } finally {
      await this.realtime.refreshTeacherRooms(req.user.id);
    }
  }

  @Delete('sessions/:id')
  @HttpCode(204)
  async cancel(
    @Req() req: StaffRequest,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    const result = await this.classrooms.cancel(req.user.id, id);
    await this.realtime.refreshTeacherRooms(req.user.id);
    return result;
  }

  @Post('sessions/:id/join-code/rotate')
  @HttpCode(200)
  rotate(@Req() req: StaffRequest, @Param('id', ParseUUIDPipe) id: string) {
    return this.classrooms.rotate(req.user.id, id);
  }
}
