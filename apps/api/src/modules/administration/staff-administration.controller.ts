import {
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  Req,
} from '@nestjs/common';
import { ApiCookieAuth, ApiTags } from '@nestjs/swagger';
import type {
  AssignStaffRolesRequest,
  CreateStaffRequest,
  UpdateStaffRequest,
} from '@classroomcast/shared';
import Joi from 'joi';
import type { StaffRequest } from '../auth/staff-auth.guard';
import { RequireStaffRole } from '../auth/staff-role.guard';
import { StaffAdministrationService } from './staff-administration.service';

const createStaffSchema: Joi.ObjectSchema<CreateStaffRequest> =
  Joi.object<CreateStaffRequest>({
    username: Joi.string().trim().max(254).required(),
    fullName: Joi.string().trim().max(200).required(),
    email: Joi.string()
      .trim()
      .email({ tlds: { allow: false } })
      .max(254),
    password: Joi.string().min(12).max(128).required(),
    roles: Joi.array()
      .items(Joi.string().valid('TCH', 'NET'))
      .min(1)
      .unique()
      .required(),
  }).required();

const updateStaffSchema: Joi.ObjectSchema<UpdateStaffRequest> =
  Joi.object<UpdateStaffRequest>({
    fullName: Joi.string().trim().max(200),
    email: Joi.string()
      .trim()
      .email({ tlds: { allow: false } })
      .max(254)
      .allow(null),
  })
    .min(1)
    .required();

const assignRolesSchema: Joi.ObjectSchema<AssignStaffRolesRequest> =
  Joi.object<AssignStaffRolesRequest>({
    roles: Joi.array()
      .items(Joi.string().valid('TCH', 'NET'))
      .unique()
      .required(),
  }).required();

@ApiTags('Staff administration')
@ApiCookieAuth('staff_access')
@Controller('admin/staff')
export class StaffAdministrationController {
  constructor(private readonly staff: StaffAdministrationService) {}

  @Get()
  @RequireStaffRole('SYS')
  list() {
    return this.staff.list();
  }

  @Post()
  @RequireStaffRole('SYS')
  create(@Req() request: StaffRequest, @Body() body: unknown) {
    const result = createStaffSchema.validate(body, {
      convert: false,
    });
    if (result.error) {
      throw new BadRequestException({
        code: 'INVALID_REQUEST',
        message:
          'Provide a username, full name, password of 12 to 128 characters, and one or both of TCH and NET. Email is optional.',
      });
    }

    return this.staff.create(request.user.id, result.value);
  }

  @Patch(':id')
  @RequireStaffRole('SYS')
  update(
    @Req() request: StaffRequest,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() body: unknown,
  ) {
    const result = updateStaffSchema.validate(body, { convert: false });
    if (result.error) {
      throw new BadRequestException({
        code: 'INVALID_REQUEST',
        message:
          'Provide a full name, an email, or both. A null email removes it. No other field can be edited.',
      });
    }

    return this.staff.update(request.user.id, id, result.value);
  }

  @Post(':id/disable')
  @HttpCode(200)
  @RequireStaffRole('SYS')
  disable(
    @Req() request: StaffRequest,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return this.staff.disable(request.user.id, id);
  }

  @Put(':id/roles')
  @RequireStaffRole('SYS')
  assignRoles(
    @Req() request: StaffRequest,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() body: unknown,
  ) {
    const result = assignRolesSchema.validate(body, { convert: false });
    if (result.error) {
      throw new BadRequestException({
        code: 'INVALID_REQUEST',
        message:
          'Provide roles as a list of TCH, NET, both or neither. SYS cannot be assigned here.',
      });
    }

    return this.staff.assignRoles(request.user.id, id, result.value.roles);
  }
}
