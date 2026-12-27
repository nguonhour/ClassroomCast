import {
  BadRequestException,
  Controller,
  Get,
  Query,
  Req,
} from '@nestjs/common';
import { ApiCookieAuth, ApiQuery, ApiTags } from '@nestjs/swagger';
import Joi from 'joi';
import type { StaffRequest } from '../auth/staff-auth.guard';
import { RequireStaffRole } from '../auth/staff-role.guard';
import { AuditLogService } from './audit-log.service';

const querySchema = Joi.object<{ limit: number; cursor?: string }>({
  limit: Joi.number().integer().min(1).max(100).default(50),
  cursor: Joi.string().guid(),
});

@ApiTags('Audit')
@ApiCookieAuth('staff_access')
@Controller('audit-logs')
export class AuditLogController {
  constructor(private readonly auditLog: AuditLogService) {}

  @Get()
  @RequireStaffRole('SYS', 'TCH', 'NET')
  @ApiQuery({ name: 'limit', required: false, type: Number })
  @ApiQuery({ name: 'cursor', required: false, type: String })
  list(@Req() request: StaffRequest, @Query() query: unknown) {
    const result = querySchema.validate(query);
    if (result.error) {
      throw new BadRequestException({
        code: 'INVALID_REQUEST',
        message:
          'limit is 1 to 100, and cursor is the nextCursor of the previous page.',
      });
    }
    return this.auditLog.list(request.user, result.value);
  }
}
