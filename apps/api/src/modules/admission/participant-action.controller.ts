import { randomUUID } from 'node:crypto';
import { RealtimeServer } from '../realtime/realtime.server';
import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  ForbiddenException,
  HttpCode,
  HttpStatus,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Post,
  Req,
} from '@nestjs/common';
import {
  ApiBody,
  ApiConflictResponse,
  ApiCookieAuth,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiUnauthorizedResponse,
  ApiBadRequestResponse,
} from '@nestjs/swagger';
import type {
  ParticipantAction,
  ParticipantActionErrorCode,
  ParticipantActionResponse,
} from '@classroomcast/shared';
import { AdmissionApprovalService } from './admission-approval.service';
import {
  ParticipantRemovalService,
  type RemovalAction,
} from './participant-removal.service';
import type { StaffRequest } from '../auth/staff-auth.guard';
import { RequireStaffRole } from '../auth/staff-role.guard';
import { errorBody } from '../../common/openapi/error-body';

const ACTIONS: readonly ParticipantAction[] = [
  'APPROVE',
  'REJECT',
  'REMOVE',
  'BLOCK',
];

const MAX_OPERATION_ID_LENGTH = 128;

const CONFLICT_CODES: readonly ParticipantActionErrorCode[] = [
  'NOT_PENDING',
  'CLASS_NOT_OPEN',
  'CLASS_FULL',
  'CODE_EXPIRED',
  'BLOCKED',
  'NOT_ALLOWED',
  'OPERATION_ID_REUSED',
];

const fail = (code: ParticipantActionErrorCode) => ({ code });

const time = { type: 'string', format: 'date-time' };

/** 200 body after APPROVE or REJECT. */
function decisionResult(state: string, timeField: string) {
  return {
    type: 'object',
    required: ['participantId', 'admissionState', timeField],
    properties: {
      participantId: { type: 'string', format: 'uuid' },
      admissionState: { type: 'string', enum: [state] },
      [timeField]: time,
    },
  };
}

/** 200 body after REMOVE or BLOCK. */
function removalResult(state: string, timeField: string) {
  return {
    type: 'object',
    required: [
      'participantId',
      'admissionState',
      timeField,
      'mediaAccess',
      'operationId',
    ],
    properties: {
      participantId: { type: 'string', format: 'uuid' },
      admissionState: { type: 'string', enum: [state] },
      [timeField]: time,
      mediaAccess: { type: 'string', enum: ['ENDED', 'UNRESOLVED', 'NONE'] },
      operationId: { type: 'string' },
    },
  };
}

const uuid = new ParseUUIDPipe({
  exceptionFactory: () => new BadRequestException(fail('INVALID_REQUEST')),
});

function parseAction(body: unknown): ParticipantAction {
  const action =
    body && typeof body === 'object'
      ? (body as Record<string, unknown>).action
      : undefined;
  if (!ACTIONS.includes(action as ParticipantAction)) {
    throw new BadRequestException(fail('INVALID_REQUEST'));
  }
  return action as ParticipantAction;
}

/** REMOVE/BLOCK idempotency key: 1–128 characters, generated when absent. */
function parseOperationId(body: unknown): string {
  const value =
    body && typeof body === 'object'
      ? (body as Record<string, unknown>).operationId
      : undefined;
  if (value === undefined) return randomUUID();
  const trimmed = typeof value === 'string' ? value.trim() : '';
  if (!trimmed || trimmed.length > MAX_OPERATION_ID_LENGTH) {
    throw new BadRequestException(fail('INVALID_REQUEST'));
  }
  return trimmed;
}

/**
 * The owning teacher approves (T13.44) or rejects (T13.45) a waiting
 * student, or removes (T16.03) or blocks (T16.04) a participant. Route from
 * docs/architecture/05-api-design.md ("Admit/remove participant").
 *
 * RequireStaffRole checks the request origin, authenticates the staff session,
 * and checks the active role. AdmissionApprovalService and
 * ParticipantRemovalService enforce classroom ownership and state rules.
 */
@ApiTags('Admission')
@Controller('sessions')
export class ParticipantActionController {
  constructor(
    private readonly realtime: RealtimeServer,
    private readonly decisions: AdmissionApprovalService,
    private readonly removals: ParticipantRemovalService,
  ) {}

  @ApiOperation({
    summary: 'Approve, reject, remove or block a participant',
    description:
      'REMOVE applies to an admitted student; BLOCK to an admitted, removed or declined one. Both then ask the media server to disconnect the student and report the outcome in `mediaAccess`.',
  })
  @ApiCookieAuth('staff_access')
  @ApiBody({
    schema: {
      type: 'object',
      required: ['action'],
      properties: {
        action: { type: 'string', enum: [...ACTIONS] },
        operationId: {
          type: 'string',
          minLength: 1,
          maxLength: MAX_OPERATION_ID_LENGTH,
          description:
            'REMOVE and BLOCK only. Repeat it to get the same result.',
        },
      },
    },
  })
  @ApiOkResponse({
    description:
      'The new admission state: `admittedAt` after APPROVE, `rejectedAt` after REJECT, `removedAt` or `blockedAt` with `mediaAccess` and `operationId` after REMOVE or BLOCK.',
    schema: {
      oneOf: [
        decisionResult('ADMITTED', 'admittedAt'),
        decisionResult('REJECTED', 'rejectedAt'),
        removalResult('REMOVED', 'removedAt'),
        removalResult('BLOCKED', 'blockedAt'),
      ],
    },
  })
  @ApiBadRequestResponse({ schema: errorBody('INVALID_REQUEST') })
  @ApiUnauthorizedResponse({ description: 'No valid staff session.' })
  @ApiForbiddenResponse({
    description: 'Not a teacher, or the class belongs to another teacher.',
  })
  @ApiNotFoundResponse({ schema: errorBody('NOT_FOUND') })
  @ApiConflictResponse({
    description: 'The decision no longer applies; nothing changed.',
    schema: {
      type: 'object',
      required: ['code'],
      properties: { code: { type: 'string', enum: [...CONFLICT_CODES] } },
    },
  })
  @Post(':id/participants/:pid/actions')
  @HttpCode(HttpStatus.OK)
  @RequireStaffRole('TCH')
  async decide(
    @Param('id', uuid) classroomSessionId: string,
    @Param('pid', uuid) participantId: string,
    @Body() body: unknown,
    @Req() request: StaffRequest,
  ): Promise<ParticipantActionResponse> {
    const decision = {
      teacherId: request.user.id,
      classroomSessionId,
      participantId,
    };

    const action = parseAction(body);
    if (action === 'REMOVE' || action === 'BLOCK') {
      return this.removeOrBlock(decision, action, parseOperationId(body));
    }

    if (action === 'APPROVE') {
      const result = await this.decisions.approve(decision);
      if (result.status === 'admitted') {
        await this.realtime.notifyAdmission('admission:approved', decision);
        return {
          participantId,
          admissionState: 'ADMITTED',
          admittedAt: result.admittedAt.toISOString(),
        };
      }
      throw toError(result.status);
    }

    const result = await this.decisions.reject(decision);
    if (result.status === 'rejected') {
      await this.realtime.notifyAdmission('admission:rejected', decision);
      return {
        participantId,
        admissionState: 'REJECTED',
        rejectedAt: result.rejectedAt.toISOString(),
      };
    }
    throw toError(result.status);
  }

  private async removeOrBlock(
    decision: {
      teacherId: string;
      classroomSessionId: string;
      participantId: string;
    },
    action: RemovalAction,
    operationId: string,
  ): Promise<ParticipantActionResponse> {
    const result = await this.removals.apply({
      ...decision,
      action,
      operationId,
    });
    if (result.status !== 'done') throw toError(result.status);

    await this.realtime.notifyParticipant(
      action === 'REMOVE' ? 'participant:removed' : 'participant:blocked',
      decision,
    );

    const common = {
      participantId: decision.participantId,
      mediaAccess: result.mediaAccess,
      operationId: result.operationId,
    };
    return result.admissionState === 'REMOVED'
      ? {
          ...common,
          admissionState: 'REMOVED',
          removedAt: result.at.toISOString(),
        }
      : {
          ...common,
          admissionState: 'BLOCKED',
          blockedAt: result.at.toISOString(),
        };
  }
}

function toError(
  status:
    | 'not_found'
    | 'not_owner'
    | 'not_pending'
    | 'class_not_open'
    | 'class_full'
    | 'code_expired'
    | 'blocked'
    | 'not_allowed'
    | 'operation_id_reused',
) {
  switch (status) {
    case 'not_found':
      return new NotFoundException(fail('NOT_FOUND'));
    case 'not_owner':
      return new ForbiddenException(fail('ACCESS_DENIED'));
    case 'not_pending':
      return new ConflictException(fail('NOT_PENDING'));
    case 'class_not_open':
      return new ConflictException(fail('CLASS_NOT_OPEN'));
    case 'class_full':
      return new ConflictException(fail('CLASS_FULL'));
    case 'code_expired':
      return new ConflictException(fail('CODE_EXPIRED'));
    case 'blocked':
      return new ConflictException(fail('BLOCKED'));
    case 'not_allowed':
      return new ConflictException(fail('NOT_ALLOWED'));
    case 'operation_id_reused':
      return new ConflictException(fail('OPERATION_ID_REUSED'));
  }
}
