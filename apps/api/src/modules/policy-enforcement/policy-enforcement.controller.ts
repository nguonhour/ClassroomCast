import {
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Req,
  Res,
} from '@nestjs/common';
import { ApiBody, ApiCookieAuth, ApiTags } from '@nestjs/swagger';
import type {
  ApplyScopePolicyRequest,
  PolicyOperationStatusResponse,
  ReconcileScopePolicyRequest,
  RestoreScopePolicyRequest,
  ScopePolicyStatusResponse,
} from '@classroomcast/shared';
import type { Response } from 'express';
import Joi from 'joi';
import { AdGuardHealthService } from '../../adapters/adguard/adguard-health.service';
import type { StaffRequest } from '../auth/staff-auth.guard';
import { RequireStaffRole } from '../auth/staff-role.guard';
import { PolicyOperationService } from './policy-operation.service';

const operationIdSchema = Joi.string().trim().min(1).max(128);
const domainSchema = Joi.string().trim().min(1).max(253);

const applySchema = Joi.object<ApplyScopePolicyRequest>({
  classroomSessionId: Joi.string().uuid().required(),
  operationId: operationIdSchema,
  policyProfileId: Joi.string().uuid(),
  expiresAt: Joi.string().isoDate(),
  blockedVerifyDomain: domainSchema,
  allowedVerifyDomain: domainSchema,
});

const restoreSchema = Joi.object<RestoreScopePolicyRequest>({
  leaseId: Joi.string().uuid(),
  operationId: operationIdSchema,
  blockedVerifyDomain: domainSchema,
  allowedVerifyDomain: domainSchema,
});

const reconcileSchema = Joi.object<ReconcileScopePolicyRequest>({
  leaseId: Joi.string().uuid(),
  operationId: operationIdSchema,
  retry: Joi.boolean(),
  blockedVerifyDomain: domainSchema,
  allowedVerifyDomain: domainSchema,
});

function parseBody<T>(
  schema: Joi.ObjectSchema<T>,
  body: unknown,
  allowEmpty = false,
): T {
  const value = allowEmpty && (body === undefined || body === null) ? {} : body;
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new BadRequestException({
      code: 'INVALID_REQUEST',
      message: 'Expected a JSON object body',
    });
  }
  const result = schema.validate(value, { convert: false });
  if (result.error) {
    throw new BadRequestException({
      code: 'INVALID_REQUEST',
      message: result.error.message,
    });
  }
  return result.value;
}

/**
 * Policy apply, verify, status, restore, and reconciliation endpoints
 * (docs/architecture/05-api-design.md, F10/F13/F14/F15, T16.75, T16.80–T16.91).
 *
 * TODO(D15): exact SYS vs NET vs TCH permission rules for manual apply/restore
 * remain open under D15; every route enforces both staff role and an active
 * `UserScopeGrant` for the exact `EnforcementScope`.
 */
@ApiTags('Policy enforcement')
@ApiCookieAuth('staff_access')
@Controller()
export class PolicyEnforcementController {
  constructor(
    private readonly adguardHealth: AdGuardHealthService,
    private readonly policyOperations: PolicyOperationService,
  ) {}

  @Get('enforcement/health')
  @RequireStaffRole('SYS', 'NET', 'TCH')
  async enforcementHealth(
    @Res() response: Pick<Response, 'status' | 'json'>,
  ): Promise<void> {
    const health = await this.adguardHealth.check();
    response
      .status(
        health.status === 'up' ? HttpStatus.OK : HttpStatus.SERVICE_UNAVAILABLE,
      )
      .json(health);
  }

  @Get('scopes/:scopeId/status')
  @RequireStaffRole('SYS', 'NET', 'TCH')
  getScopeStatus(
    @Req() req: StaffRequest,
    @Param('scopeId', ParseUUIDPipe) scopeId: string,
  ): Promise<ScopePolicyStatusResponse> {
    return this.policyOperations.getScopeStatus(req.user.id, scopeId);
  }

  @Get('scopes/:scopeId/policy-operations/:operationId')
  @RequireStaffRole('SYS', 'NET', 'TCH')
  getOperationStatus(
    @Req() req: StaffRequest,
    @Param('scopeId', ParseUUIDPipe) scopeId: string,
    @Param('operationId') operationId: string,
  ): Promise<PolicyOperationStatusResponse> {
    if (!operationId?.trim() || operationId.length > 128) {
      throw new BadRequestException({
        code: 'INVALID_REQUEST',
        message: 'operationId must be between 1 and 128 characters',
      });
    }
    return this.policyOperations.getOperationStatus(
      req.user.id,
      scopeId,
      operationId.trim(),
    );
  }

  @Post('scopes/:scopeId/policy-operations')
  @HttpCode(HttpStatus.OK)
  @RequireStaffRole('SYS', 'NET', 'TCH')
  @ApiBody({
    schema: {
      type: 'object',
      required: ['classroomSessionId'],
      properties: {
        classroomSessionId: { type: 'string', format: 'uuid' },
        operationId: { type: 'string', maxLength: 128 },
        policyProfileId: { type: 'string', format: 'uuid' },
        expiresAt: { type: 'string', format: 'date-time' },
        blockedVerifyDomain: { type: 'string' },
        allowedVerifyDomain: { type: 'string' },
      },
    },
  })
  applyPolicy(
    @Req() req: StaffRequest,
    @Param('scopeId', ParseUUIDPipe) scopeId: string,
    @Body() body: unknown,
  ): Promise<PolicyOperationStatusResponse> {
    return this.policyOperations.applyPolicy(
      req.user.id,
      scopeId,
      parseBody(applySchema, body),
    );
  }

  @Post('scopes/:scopeId/restore')
  @HttpCode(HttpStatus.OK)
  @RequireStaffRole('SYS', 'NET', 'TCH')
  @ApiBody({
    required: false,
    schema: {
      type: 'object',
      properties: {
        leaseId: { type: 'string', format: 'uuid' },
        operationId: { type: 'string', maxLength: 128 },
        blockedVerifyDomain: { type: 'string' },
        allowedVerifyDomain: { type: 'string' },
      },
    },
  })
  restorePolicy(
    @Req() req: StaffRequest,
    @Param('scopeId', ParseUUIDPipe) scopeId: string,
    @Body() body?: unknown,
  ): Promise<PolicyOperationStatusResponse> {
    return this.policyOperations.restorePolicy(
      req.user.id,
      scopeId,
      parseBody(restoreSchema, body, true),
    );
  }

  @Post('scopes/:scopeId/reconcile')
  @HttpCode(HttpStatus.OK)
  @RequireStaffRole('SYS', 'NET', 'TCH')
  @ApiBody({
    required: false,
    schema: {
      type: 'object',
      properties: {
        leaseId: { type: 'string', format: 'uuid' },
        operationId: { type: 'string', maxLength: 128 },
        retry: { type: 'boolean' },
        blockedVerifyDomain: { type: 'string' },
        allowedVerifyDomain: { type: 'string' },
      },
    },
  })
  reconcilePolicy(
    @Req() req: StaffRequest,
    @Param('scopeId', ParseUUIDPipe) scopeId: string,
    @Body() body?: unknown,
  ): Promise<PolicyOperationStatusResponse> {
    return this.policyOperations.reconcilePolicy(
      req.user.id,
      scopeId,
      parseBody(reconcileSchema, body, true),
    );
  }
}
