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
import type { StaffRequest } from '../auth/staff-auth.guard';
import { RequireStaffRole } from '../auth/staff-role.guard';
import { errorBody } from '../../common/openapi/error-body';

const ACTIONS: readonly ParticipantAction[] = ['APPROVE', 'REJECT'];

const CONFLICT_CODES: readonly ParticipantActionErrorCode[] = [
  'NOT_PENDING',
  'CLASS_NOT_OPEN',
  'CLASS_FULL',
  'CODE_EXPIRED',
  'BLOCKED',
];

const fail = (code: ParticipantActionErrorCode) => ({ code });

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

/**
 * The owning teacher approves (T13.44) or rejects (T13.45) a waiting
 * student. Route from docs/architecture/05-api-design.md ("Admit/remove
 * participant"); remove and block will be further actions.
 *
 * RequireStaffRole checks the request origin, authenticates the staff session,
 * and checks the active role. AdmissionApprovalService enforces classroom
 * ownership and admission rules.
 */
@ApiTags('Admission')
@Controller('sessions')
export class ParticipantActionController {
  constructor(
    private readonly realtime: RealtimeServer,
    private readonly decisions: AdmissionApprovalService,
  ) {}

  @ApiOperation({ summary: 'Approve or reject a waiting student' })
  @ApiCookieAuth('staff_access')
  @ApiBody({
    schema: {
      type: 'object',
      required: ['action'],
      properties: { action: { type: 'string', enum: [...ACTIONS] } },
    },
  })
  @ApiOkResponse({
    description:
      'The new admission state: `admittedAt` after APPROVE, `rejectedAt` after REJECT.',
    schema: {
      type: 'object',
      required: ['participantId', 'admissionState'],
      properties: {
        participantId: { type: 'string', format: 'uuid' },
        admissionState: { type: 'string', enum: ['ADMITTED', 'REJECTED'] },
        admittedAt: { type: 'string', format: 'date-time' },
        rejectedAt: { type: 'string', format: 'date-time' },
      },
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

    if (parseAction(body) === 'APPROVE') {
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
}

function toError(
  status:
    | 'not_found'
    | 'not_owner'
    | 'not_pending'
    | 'class_not_open'
    | 'class_full'
    | 'code_expired'
    | 'blocked',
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
  }
}
