import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Post,
  Req,
} from '@nestjs/common';
import { ApiCookieAuth, ApiTags } from '@nestjs/swagger';
import type { CreateStaffRequest } from '@classroomcast/shared';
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
}
