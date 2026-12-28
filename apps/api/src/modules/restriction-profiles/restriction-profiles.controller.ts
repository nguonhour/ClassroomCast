import {
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  Req,
} from '@nestjs/common';
import { ApiBody, ApiCookieAuth, ApiQuery, ApiTags } from '@nestjs/swagger';
import type {
  CreatePolicyProfileRequest,
  PolicyProfileDetailResponse,
  PolicyProfileRecord,
  PolicyProfileStatus,
  UpdatePolicyProfileRequest,
} from '@classroomcast/shared';
import Joi from 'joi';
import type { StaffRequest } from '../auth/staff-auth.guard';
import { RequireStaffRole } from '../auth/staff-role.guard';
import { RestrictionProfilesService } from './restriction-profiles.service';

const domainListSchema = Joi.array().items(Joi.string().max(300)).max(500);
const defaultModeSchema = Joi.string().valid('ALLOW_ALL', 'BLOCK_ALL');

const createSchema = Joi.object<CreatePolicyProfileRequest>({
  scopeIds: Joi.array().items(Joi.string().uuid()).min(1).unique().required(),
  name: Joi.string().trim().min(1).max(200).required(),
  description: Joi.string().trim().max(1000).allow('', null),
  defaultMode: defaultModeSchema,
  blockedDomains: domainListSchema.required(),
  allowedDomains: domainListSchema,
});

const updateSchema = Joi.object<UpdatePolicyProfileRequest>({
  name: Joi.string().trim().min(1).max(200),
  description: Joi.string().trim().max(1000).allow('', null),
  defaultMode: defaultModeSchema,
  blockedDomains: domainListSchema,
  allowedDomains: domainListSchema,
}).min(1);

function parseBody<T>(schema: Joi.ObjectSchema<T>, body: unknown): T {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new BadRequestException({
      code: 'INVALID_REQUEST',
      message: 'Expected a restriction profile JSON object',
    });
  }
  const result = schema.validate(body, { convert: false });
  if (result.error) {
    throw new BadRequestException({
      code: 'INVALID_REQUEST',
      message: result.error.message,
    });
  }
  return result.value;
}

function parseStatusQuery(raw?: string): PolicyProfileStatus | undefined {
  if (raw === undefined || raw === '') return undefined;
  const upper = raw.trim().toUpperCase();
  if (upper === 'ACTIVE' || upper === 'INACTIVE') {
    return upper;
  }
  throw new BadRequestException({
    code: 'INVALID_REQUEST',
    message: 'status query parameter must be ACTIVE or INACTIVE',
  });
}

/**
 * Canonical `/api/policy-profiles` endpoints (docs/architecture/05-api-design.md,
 * F09, T16.57–T16.60).
 *
 */
@ApiTags('Restriction profiles')
@ApiCookieAuth('staff_access')
@Controller('policy-profiles')
export class RestrictionProfilesController {
  constructor(private readonly profiles: RestrictionProfilesService) {}

  @Get()
  @RequireStaffRole('SYS', 'NET', 'TCH')
  @ApiQuery({
    name: 'status',
    required: false,
    enum: ['ACTIVE', 'INACTIVE'],
    description:
      'Optional status filter for SYS/NET administrators (teachers always receive ACTIVE profiles).',
  })
  list(
    @Req() req: StaffRequest,
    @Query('status') status?: string,
    @Query('scopeId', new ParseUUIDPipe({ optional: true })) scopeId?: string,
  ): Promise<PolicyProfileRecord[]> {
    return this.profiles.listForStaff({
      roles: req.user.roles,
      userId: req.user.id,
      scopeId,
      statusFilter: parseStatusQuery(status),
    });
  }

  @Get(':id')
  @RequireStaffRole('SYS', 'NET', 'TCH')
  detail(
    @Req() req: StaffRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Query('scopeId', new ParseUUIDPipe({ optional: true })) scopeId?: string,
  ): Promise<PolicyProfileDetailResponse> {
    return this.profiles.getById({
      id,
      roles: req.user.roles,
      userId: req.user.id,
      scopeId,
    });
  }

  @Post()
  @HttpCode(HttpStatus.CREATED)
  @RequireStaffRole('SYS')
  @ApiBody({
    schema: {
      type: 'object',
      required: ['name', 'blockedDomains', 'scopeIds'],
      properties: {
        scopeIds: {
          type: 'array',
          items: { type: 'string', format: 'uuid' },
          minItems: 1,
        },
        name: { type: 'string', maxLength: 200 },
        description: { type: 'string', nullable: true },
        defaultMode: { type: 'string', enum: ['ALLOW_ALL', 'BLOCK_ALL'] },
        blockedDomains: { type: 'array', items: { type: 'string' } },
        allowedDomains: { type: 'array', items: { type: 'string' } },
      },
    },
  })
  create(
    @Req() req: StaffRequest,
    @Body() body: unknown,
  ): Promise<PolicyProfileRecord> {
    return this.profiles.create({
      actorUserId: req.user.id,
      input: parseBody(createSchema, body),
    });
  }

  @Patch(':id')
  @HttpCode(HttpStatus.OK)
  @RequireStaffRole('SYS')
  @ApiBody({
    schema: {
      type: 'object',
      minProperties: 1,
      properties: {
        name: { type: 'string', maxLength: 200 },
        description: { type: 'string', nullable: true },
        defaultMode: { type: 'string', enum: ['ALLOW_ALL', 'BLOCK_ALL'] },
        blockedDomains: { type: 'array', items: { type: 'string' } },
        allowedDomains: { type: 'array', items: { type: 'string' } },
      },
    },
  })
  update(
    @Req() req: StaffRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: unknown,
  ): Promise<PolicyProfileRecord> {
    return this.profiles.update({
      id,
      actorUserId: req.user.id,
      input: parseBody(updateSchema, body),
    });
  }

  @Post(':id/archive')
  @HttpCode(HttpStatus.OK)
  @RequireStaffRole('SYS')
  archive(
    @Req() req: StaffRequest,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<PolicyProfileRecord> {
    return this.profiles.archive({ id, actorUserId: req.user.id });
  }
  @Post(':id/scopes/:scopeId/versions/:versionId/approve')
  @HttpCode(HttpStatus.NO_CONTENT)
  @RequireStaffRole('NET')
  approve(
    @Req() req: StaffRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('scopeId', ParseUUIDPipe) scopeId: string,
    @Param('versionId', ParseUUIDPipe) versionId: string,
  ): Promise<void> {
    return this.profiles.approve(req.user.id, id, scopeId, versionId);
  }
}
