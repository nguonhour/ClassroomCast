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
  UnauthorizedException,
  UseGuards,
} from '@nestjs/common';
import { ApiCookieAuth, ApiTags } from '@nestjs/swagger';
import type {
  AffectedClientProbeOutcome,
  IssuePolicyProbeRequest,
  PolicyProbeChallengeResponse,
  PolicyProbeResultRequest,
  PolicyProbeResultResponse,
  PolicyProbeRoundResponse,
  StartPolicyProbeRoundRequest,
} from '@classroomcast/shared';
import Joi from 'joi';
import { RequestOriginGuard } from '../../common/guards/request-origin.guard';
import { StaffAuthGuard } from '../auth/staff-auth.guard';
import {
  TeacherSessionGuard,
  type RequestWithTeacher,
} from '../auth/teacher-session.guard';
import {
  AdmittedParticipantGuard,
  type RequestWithParticipant,
} from '../participants/admitted-participant.guard';
import { AffectedClientProbeService } from './affected-client-probe.service';

const CLIENT_OUTCOMES: AffectedClientProbeOutcome[] = [
  'UNREACHABLE',
  'TIMED_OUT',
  'REACHABLE',
  'NOT_RUN',
];

const startRoundSchema = Joi.object<StartPolicyProbeRoundRequest>({
  domain: Joi.string()
    .max(253)
    .pattern(/^[A-Za-z0-9](?:[A-Za-z0-9.-]*[A-Za-z0-9])?$/),
});
const issueProbeSchema = Joi.object<IssuePolicyProbeRequest>({
  roundId: Joi.string().uuid().required(),
});
const resultSchema = Joi.object<PolicyProbeResultRequest>({
  clientOutcome: Joi.string()
    .valid(...CLIENT_OUTCOMES)
    .required(),
  elapsedMs: Joi.number().integer().min(0).max(60_000).required(),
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
 * Affected-client probe (T16.82 Phase 2): checks restrictions from admitted
 * student devices. A separate evidence channel from the API-host checks; it
 * never changes lease or operation state.
 *
 * - `POST /api/sessions/:id/policy-probe-rounds` (owning teacher)
 * - `GET  /api/sessions/:id/policy-probe-rounds/latest` (owning teacher)
 * - `POST /api/sessions/:id/policy-probes` (selected admitted student)
 * - `POST /api/sessions/:id/policy-probes/:probeId/result` (same student)
 */
@ApiTags('Policy enforcement')
@Controller('sessions')
@UseGuards(RequestOriginGuard)
export class AffectedClientProbeController {
  constructor(private readonly probes: AffectedClientProbeService) {}

  @Post(':id/policy-probe-rounds')
  @HttpCode(HttpStatus.CREATED)
  @ApiCookieAuth('staff_access')
  @UseGuards(StaffAuthGuard, TeacherSessionGuard)
  startRound(
    @Param('id', new ParseUUIDPipe()) classroomSessionId: string,
    @Req() request: RequestWithTeacher,
    @Body() body: unknown,
  ): Promise<PolicyProbeRoundResponse> {
    if (!request.teacher) {
      throw new UnauthorizedException('Teacher login required');
    }
    return this.probes.startRound(
      request.teacher.userId,
      classroomSessionId,
      parseBody(startRoundSchema, body, true),
    );
  }

  @Get(':id/policy-probe-rounds/latest')
  @ApiCookieAuth('staff_access')
  @UseGuards(StaffAuthGuard, TeacherSessionGuard)
  latestRound(
    @Param('id', new ParseUUIDPipe()) classroomSessionId: string,
    @Req() request: RequestWithTeacher,
  ): Promise<PolicyProbeRoundResponse> {
    if (!request.teacher) {
      throw new UnauthorizedException('Teacher login required');
    }
    return this.probes.latestRound(request.teacher.userId, classroomSessionId);
  }

  @Post(':id/policy-probes')
  @HttpCode(HttpStatus.CREATED)
  @ApiCookieAuth('student_session')
  @UseGuards(AdmittedParticipantGuard)
  issueChallenge(
    @Param('id', new ParseUUIDPipe()) classroomSessionId: string,
    @Req() request: RequestWithParticipant,
    @Body() body: unknown,
  ): Promise<PolicyProbeChallengeResponse> {
    if (!request.admittedParticipant) {
      throw new UnauthorizedException('Student classroom session required');
    }
    const { roundId } = parseBody(issueProbeSchema, body);
    return this.probes.issueChallenge(
      request.admittedParticipant,
      classroomSessionId,
      roundId,
    );
  }

  @Post(':id/policy-probes/:probeId/result')
  @HttpCode(HttpStatus.ACCEPTED)
  @ApiCookieAuth('student_session')
  @UseGuards(AdmittedParticipantGuard)
  recordResult(
    @Param('id', new ParseUUIDPipe()) classroomSessionId: string,
    @Param('probeId', new ParseUUIDPipe()) probeId: string,
    @Req() request: RequestWithParticipant,
    @Body() body: unknown,
  ): Promise<PolicyProbeResultResponse> {
    if (!request.admittedParticipant) {
      throw new UnauthorizedException('Student classroom session required');
    }
    return this.probes.recordResult(
      request.admittedParticipant,
      classroomSessionId,
      probeId,
      parseBody(resultSchema, body),
    );
  }
}
