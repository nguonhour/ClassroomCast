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
  constructor(private readonly classrooms: ClassroomManagementService) {}

  @Get('scopes')
  scopes(@Req() req: StaffRequest) {
    return this.classrooms.scopes(req.user.id);
  }

  @Get('policy-profiles')
  profiles() {
    return this.classrooms.profiles();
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
  create(@Req() req: StaffRequest, @Body() body: unknown) {
    return this.classrooms.create(req.user.id, parse(createSchema, body));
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
  start(@Req() req: StaffRequest, @Param('id', ParseUUIDPipe) id: string) {
    return this.classrooms.start(req.user.id, id);
  }

  @Post('sessions/:id/end')
  @HttpCode(200)
  end(@Req() req: StaffRequest, @Param('id', ParseUUIDPipe) id: string) {
    return this.classrooms.end(req.user, id);
  }

  @Delete('sessions/:id')
  @HttpCode(204)
  cancel(@Req() req: StaffRequest, @Param('id', ParseUUIDPipe) id: string) {
    return this.classrooms.cancel(req.user.id, id);
  }

  @Post('sessions/:id/join-code/rotate')
  @HttpCode(200)
  rotate(@Req() req: StaffRequest, @Param('id', ParseUUIDPipe) id: string) {
    return this.classrooms.rotate(req.user.id, id);
  }
}
