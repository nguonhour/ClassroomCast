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
import {
  PolicyRecoveryService,
  type RecoveryAttestations,
} from './policy-recovery.service';
import { PolicyRecoveryInspectionService } from './policy-recovery-inspection.service';
import {
  PolicyRecoveryDecisionService,
  type RecoveryDecisionInput,
} from './policy-recovery-decision.service';
import { PolicyRecoveryPreflightService } from './policy-recovery-preflight.service';
import { PolicyRecoveryExecutionService } from './policy-recovery-execution.service';
import { PolicyRecoveryVerificationService } from './policy-recovery-verification.service';
import { PolicyRecoveryFinalizationService } from './policy-recovery-finalization.service';
import {
  PolicyRecoveryFenceService,
  type WriteFenceInput,
} from './policy-recovery-fence.service';
import {
  PolicyRecoverySupersessionService,
  type SupersessionInput,
} from './policy-recovery-supersession.service';
import {
  PolicyTargetTakeoverService,
  type TargetTakeoverInput,
} from './policy-target-takeover.service';

const operationIdSchema = Joi.string().trim().min(1).max(128);
const domainSchema = Joi.string().trim().min(1).max(253);
const recoverySchema = Joi.object<RecoveryAttestations>({
  previousWorkersStopped: Joi.boolean().valid(true).required(),
  adguardStoppedAndRestarted: Joi.boolean().valid(true).required(),
});
const recoveryFenceSchema = Joi.object<WriteFenceInput>({
  executionId: Joi.string().uuid().required(),
  previousWorkersStopped: Joi.boolean().valid(true).required(),
  adguardStoppedAndRestarted: Joi.boolean().valid(true).required(),
});
const recoverySupersessionSchema = Joi.object<SupersessionInput>({
  reason: Joi.string().trim().min(1).max(500).required(),
  previousWorkersStopped: Joi.boolean().valid(true).required(),
  adguardStoppedAndRestarted: Joi.boolean().valid(true).required(),
});
const targetTakeoverSchema = Joi.object<TargetTakeoverInput>({
  reason: Joi.string().trim().min(1).max(500).required(),
  previousWorkersStopped: Joi.boolean().valid(true).required(),
  adguardStoppedAndRestarted: Joi.boolean().valid(true).required(),
  workersStoppedBeforeAdguardRestart: Joi.boolean().valid(true).required(),
  classroomNoLongerRelyingOnPolicy: Joi.boolean().valid(true).required(),
});
const recoveryDecisionSchema = Joi.object<RecoveryDecisionInput>({
  inspectionRevision: Joi.number().integer().min(1).required(),
  decision: Joi.string()
    .valid('KEEP', 'REMOVE', 'UNABLE_TO_DETERMINE')
    .required(),
  reason: Joi.string().trim().min(1).max(1000).required(),
});
const recoveryPreflightSchema = Joi.object<{ inspectionRevision: number }>({
  inspectionRevision: Joi.number().integer().min(1).required(),
});
const recoveryExecutionSchema = Joi.object<{ planId: string }>({
  planId: Joi.string().uuid().required(),
});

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
    private readonly recovery: PolicyRecoveryService,
    private readonly recoveryInspection: PolicyRecoveryInspectionService,
    private readonly recoveryDecision: PolicyRecoveryDecisionService,
    private readonly recoveryPreflight: PolicyRecoveryPreflightService,
    private readonly recoveryExecution: PolicyRecoveryExecutionService,
    private readonly recoveryVerification: PolicyRecoveryVerificationService,
    private readonly recoveryFinalization: PolicyRecoveryFinalizationService,
    private readonly recoveryFence: PolicyRecoveryFenceService,
    private readonly recoverySupersession: PolicyRecoverySupersessionService,
    private readonly targetTakeover: PolicyTargetTakeoverService,
  ) {}

  /**
   * Supervised takeover of an orphaned ACTIVE target: quarantines the only
   * active lease and its pending operations and starts a recovery attempt,
   * atomically. Never releases the target.
   */
  @Post('scopes/:scopeId/target-takeover')
  @HttpCode(HttpStatus.CREATED)
  @RequireStaffRole('NET')
  takeOverTarget(
    @Req() req: StaffRequest,
    @Param('scopeId', ParseUUIDPipe) scopeId: string,
    @Body() body: unknown,
  ) {
    return this.targetTakeover.takeOver(
      req.user,
      scopeId,
      parseBody(targetTakeoverSchema, body),
    );
  }

  /** Executes approved removals only; verification and release are separate. */
  @Post('scopes/:scopeId/recovery-attempts/:attemptId/execute')
  @HttpCode(HttpStatus.OK)
  @RequireStaffRole('NET')
  executeRecovery(
    @Req() req: StaffRequest,
    @Param('scopeId', ParseUUIDPipe) scopeId: string,
    @Param('attemptId', ParseUUIDPipe) attemptId: string,
    @Body() body: unknown,
  ) {
    const input = parseBody(recoveryExecutionSchema, body);
    return this.recoveryExecution.execute(
      req.user,
      scopeId,
      attemptId,
      input.planId,
    );
  }

  /**
   * Read-only check that AdGuard holds the executed plan's expected
   * configuration. It never writes to AdGuard, releases or finalizes.
   */
  @Post('scopes/:scopeId/recovery-attempts/:attemptId/verify')
  @HttpCode(HttpStatus.OK)
  @RequireStaffRole('NET')
  verifyRecovery(
    @Req() req: StaffRequest,
    @Param('scopeId', ParseUUIDPipe) scopeId: string,
    @Param('attemptId', ParseUUIDPipe) attemptId: string,
    @Body() body: unknown,
  ) {
    const input = parseBody(recoveryExecutionSchema, body);
    return this.recoveryVerification.verify(
      req.user,
      scopeId,
      attemptId,
      input.planId,
    );
  }

  /**
   * Owner-checked finalization: a fresh read-only AdGuard check, then one
   * transaction restores the lease, completes the attempt and releases the
   * target. Requires the latest verification to have passed.
   */
  @Post('scopes/:scopeId/recovery-attempts/:attemptId/finalize')
  @HttpCode(HttpStatus.OK)
  @RequireStaffRole('NET')
  finalizeRecovery(
    @Req() req: StaffRequest,
    @Param('scopeId', ParseUUIDPipe) scopeId: string,
    @Param('attemptId', ParseUUIDPipe) attemptId: string,
    @Body() body: unknown,
  ) {
    const input = parseBody(recoveryExecutionSchema, body);
    return this.recoveryFinalization.finalize(
      req.user,
      scopeId,
      attemptId,
      input.planId,
    );
  }

  /**
   * H1 write fence after an uncertain execution: attests that API workers
   * stopped and AdGuard was stopped and restarted. Records evidence only.
   */
  @Post('scopes/:scopeId/recovery-attempts/:attemptId/write-fence')
  @HttpCode(HttpStatus.CREATED)
  @RequireStaffRole('NET')
  fenceRecoveryWrite(
    @Req() req: StaffRequest,
    @Param('scopeId', ParseUUIDPipe) scopeId: string,
    @Param('attemptId', ParseUUIDPipe) attemptId: string,
    @Body() body: unknown,
  ) {
    return this.recoveryFence.fence(
      req.user,
      scopeId,
      attemptId,
      parseBody(recoveryFenceSchema, body),
    );
  }

  /**
   * Supervised supersession of an attempt blocked by an interrupted
   * execution. The target stays quarantined; a new initiation is required.
   */
  @Post('scopes/:scopeId/recovery-attempts/:attemptId/supersede')
  @HttpCode(HttpStatus.OK)
  @RequireStaffRole('NET')
  supersedeRecovery(
    @Req() req: StaffRequest,
    @Param('scopeId', ParseUUIDPipe) scopeId: string,
    @Param('attemptId', ParseUUIDPipe) attemptId: string,
    @Body() body: unknown,
  ) {
    return this.recoverySupersession.supersede(
      req.user,
      scopeId,
      attemptId,
      parseBody(recoverySupersessionSchema, body),
    );
  }

  @Post('scopes/:scopeId/recovery-attempts/:attemptId/preflight')
  @HttpCode(HttpStatus.CREATED)
  @RequireStaffRole('NET')
  preflightRecovery(
    @Req() req: StaffRequest,
    @Param('scopeId', ParseUUIDPipe) scopeId: string,
    @Param('attemptId', ParseUUIDPipe) attemptId: string,
    @Body() body: unknown,
  ) {
    const input = parseBody(recoveryPreflightSchema, body);
    return this.recoveryPreflight.preflight(
      req.user,
      scopeId,
      attemptId,
      input.inspectionRevision,
    );
  }

  @Post(
    'scopes/:scopeId/recovery-attempts/:attemptId/findings/:findingId/decisions',
  )
  @HttpCode(HttpStatus.CREATED)
  @RequireStaffRole('NET')
  recordRecoveryDecision(
    @Req() req: StaffRequest,
    @Param('scopeId', ParseUUIDPipe) scopeId: string,
    @Param('attemptId', ParseUUIDPipe) attemptId: string,
    @Param('findingId', ParseUUIDPipe) findingId: string,
    @Body() body: unknown,
  ) {
    return this.recoveryDecision.record(
      req.user,
      scopeId,
      attemptId,
      findingId,
      parseBody(recoveryDecisionSchema, body),
    );
  }

  @Post('scopes/:scopeId/recovery-attempts/:attemptId/inspect')
  @HttpCode(HttpStatus.OK)
  @RequireStaffRole('NET')
  inspectRecovery(
    @Req() req: StaffRequest,
    @Param('scopeId', ParseUUIDPipe) scopeId: string,
    @Param('attemptId', ParseUUIDPipe) attemptId: string,
  ) {
    return this.recoveryInspection.inspect(req.user, scopeId, attemptId);
  }

  @Post('scopes/:scopeId/recovery-attempts')
  @HttpCode(HttpStatus.CREATED)
  @RequireStaffRole('NET')
  initiateRecovery(
    @Req() req: StaffRequest,
    @Param('scopeId', ParseUUIDPipe) scopeId: string,
    @Body() body: unknown,
  ) {
    return this.recovery.initiate(
      req.user,
      scopeId,
      parseBody(recoverySchema, body),
    );
  }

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
