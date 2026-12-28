import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Patch,
  Req,
} from '@nestjs/common';
import { ApiCookieAuth, ApiTags } from '@nestjs/swagger';
import type { UpdateAppSettingsRequest } from '@classroomcast/shared';
import Joi from 'joi';
import type { StaffRequest } from '../auth/staff-auth.guard';
import { RequireStaffRole } from '../auth/staff-role.guard';
import { SettingsService } from './settings.service';

const updateSchema: Joi.ObjectSchema<UpdateAppSettingsRequest> =
  Joi.object<UpdateAppSettingsRequest>({
    defaultCapacity: Joi.number().integer().min(1).max(150),
    defaultAdmissionMode: Joi.string().valid('AUTO', 'MANUAL'),
    askStudentReference: Joi.boolean(),
  })
    .min(1)
    .required();

@ApiTags('Application settings')
@ApiCookieAuth('staff_access')
@Controller('settings')
export class SettingsController {
  constructor(private readonly settings: SettingsService) {}

  @Get()
  @RequireStaffRole('SYS')
  read() {
    return this.settings.read();
  }

  @Patch()
  @RequireStaffRole('SYS')
  update(@Req() request: StaffRequest, @Body() body: unknown) {
    const result = updateSchema.validate(body, { convert: false });
    if (result.error) {
      throw new BadRequestException({
        code: 'INVALID_REQUEST',
        message:
          'Provide at least one of defaultCapacity (1 to 150), defaultAdmissionMode (AUTO or MANUAL) and askStudentReference (true or false).',
      });
    }
    return this.settings.update(request.user.id, result.value);
  }
}
