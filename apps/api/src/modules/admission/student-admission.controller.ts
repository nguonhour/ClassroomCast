import { RealtimeServer } from '../realtime/realtime.server';
import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Get,
  Header,
  Headers,
  HttpCode,
  HttpException,
  HttpStatus,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Post,
  Res,
  UnauthorizedException,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBody,
  ApiConflictResponse,
  ApiCookieAuth,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiTooManyRequestsResponse,
  ApiServiceUnavailableResponse,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import type {
  AdmissionStatusResponse,
  JoinApiErrorCode,
  JoinResponse,
  ParticipantSessionResponse,
  StudentAdmissionErrorCode,
} from '@classroomcast/shared';
import { ConfigService } from '@nestjs/config';
import { RedisService } from '../../common/database/redis.service';
import type { Response } from 'express';
import { errorBody } from '../../common/openapi/error-body';
import { RequestOriginGuard } from '../../common/guards/request-origin.guard';
import {
  PENDING_COOKIE,
  SESSION_COOKIE,
  isRequestKey,
  pendingCredentialFrom,
  studentCookie,
} from '../participants/participant-credential';
import { SESSION_SECONDS } from '../participants/participant-session.service';
import { StudentAdmissionService } from './student-admission.service';
import { StudentJoinService } from './student-join.service';

const ADMISSION_STATES = [
  'PENDING',
  'ADMITTED',
  'REJECTED',
  'REMOVED',
  'BLOCKED',
];
const CLASS_STATES = ['NOT_STARTED', 'OPEN', 'ENDED'];

const fail = (code: JoinApiErrorCode | StudentAdmissionErrorCode) => ({ code });

const uuid = new ParseUUIDPipe({
  exceptionFactory: () => new BadRequestException(fail('INVALID_REQUEST')),
});

function parseJoin(body: unknown): {
  code: string;
  displayName: string;
  studentReference?: string | null;
  requestKey?: string;
} {
  const fields =
    body && typeof body === 'object'
      ? (body as Record<string, unknown>)
      : undefined;
  if (
    typeof fields?.code !== 'string' ||
    typeof fields.displayName !== 'string' ||
    (fields.studentReference != null &&
      typeof fields.studentReference !== 'string') ||
    (fields.requestKey !== undefined && !isRequestKey(fields.requestKey))
  ) {
    throw new BadRequestException(fail('INVALID_REQUEST'));
  }
  return {
    code: fields.code,
    displayName: fields.displayName,
    studentReference: fields.studentReference,
    requestKey: fields.requestKey,
  };
}

function requireCredential(cookies: string | undefined): string {
  const credential = pendingCredentialFrom(cookies);
  if (!credential) {
    throw new UnauthorizedException(fail('CREDENTIAL_REQUIRED'));
  }
  return credential;
}

/**
 * The student side of admission. A student asks to join with the class
 * code (`POST /api/sessions/join`, route from docs/architecture/
 * 05-api-design.md) and gets a pending credential in an HttpOnly cookie
 * (T13.46). With it the browser reads its own admission status (T13.48)
 * and, once admitted, exchanges it for the participant session the media
 * routes accept (T13.47). Asking again from the same browser returns the
 * same participant (T13.49).
 *
 * TODO(D03): provisional, not approved; see participant-credential.ts.
 */
@ApiTags('Student admission')
@UseGuards(RequestOriginGuard)
@Controller('sessions')
export class StudentAdmissionController {
  constructor(
    private readonly realtime: RealtimeServer,
    private readonly config: ConfigService,
    private readonly redis: RedisService,
    private readonly joins: StudentJoinService,
    private readonly admission: StudentAdmissionService,
  ) {}

  @ApiOperation({ summary: 'Ask to join a class with its code' })
  @ApiBody({
    schema: {
      type: 'object',
      required: ['code', 'displayName'],
      properties: {
        code: { type: 'string', example: 'K7Q-42M' },
        displayName: { type: 'string', minLength: 2, maxLength: 200 },
        studentReference: {
          type: 'string',
          nullable: true,
          example: 'WPA-008',
          description:
            'Only used to match the expected roster. Leave it out to keep the one sent before; blank clears it.',
        },
        requestKey: {
          type: 'string',
          format: 'uuid',
          description:
            'Made by the browser before its first submit and sent again on every retry, so a retry whose first response was lost returns the same participant. Ignored when the request carries the `student_pending` cookie.',
        },
      },
    },
  })
  @ApiOkResponse({
    description:
      'Sets the Secure, HttpOnly, SameSite=Strict `student_pending` cookie. The same browser asking again gets the same participant back.',
    schema: {
      type: 'object',
      required: [
        'participantId',
        'classroomSessionId',
        'admissionState',
        'classState',
      ],
      properties: {
        participantId: { type: 'string', format: 'uuid' },
        classroomSessionId: { type: 'string', format: 'uuid' },
        admissionState: { type: 'string', enum: ['PENDING', 'ADMITTED'] },
        classState: { type: 'string', enum: ['NOT_STARTED', 'OPEN'] },
        requestedAt: { type: 'string', format: 'date-time' },
        admittedAt: { type: 'string', format: 'date-time' },
      },
    },
  })
  @ApiBadRequestResponse({
    schema: {
      type: 'object',
      required: ['code'],
      properties: {
        code: {
          type: 'string',
          enum: ['INVALID_REQUEST', 'INVALID_NAME', 'INVALID_REFERENCE'],
        },
      },
    },
  })
  @ApiNotFoundResponse({ schema: errorBody('CODE_NOT_FOUND') })
  @ApiConflictResponse({
    schema: {
      type: 'object',
      required: ['code'],
      properties: {
        code: {
          type: 'string',
          enum: ['CODE_EXPIRED', 'CLASS_ENDED', 'CLASS_FULL', 'BLOCKED'],
        },
      },
    },
  })
  @ApiTooManyRequestsResponse({
    description: 'Join attempt limit reached for this IP.',
    headers: {
      'Retry-After': {
        description: 'Seconds until another attempt is allowed.',
        schema: { type: 'integer', minimum: 1 },
      },
    },
    schema: errorBody('RATE_LIMITED'),
  })
  @ApiServiceUnavailableResponse({ schema: errorBody('ADMISSION_UNAVAILABLE') })
  @Post('join')
  @HttpCode(HttpStatus.OK)
  @Header('Cache-Control', 'no-store')
  async join(
    @Body() body: unknown,
    @Headers('cookie') cookies: string | undefined,
    @Res({ passthrough: true }) res: Response,
  ): Promise<JoinResponse> {
    // req.ip is the socket address unless TRUST_PROXY trusts the proxy that
    // sent the request; then it is the client address that proxy forwarded.
    const ip = res.req.ip ?? res.req.socket.remoteAddress ?? 'unknown';
    const delay = await this.redis.admissionRetryAfter(
      ip.replace(/^::ffff:/i, '').toLowerCase(),
      this.config.getOrThrow<number>('ADMISSION_MAX_ATTEMPTS'),
      this.config.getOrThrow<number>('ADMISSION_WINDOW_SECONDS'),
    );
    if (delay > 0) {
      res.setHeader('Retry-After', delay);
      throw new HttpException(
        fail('RATE_LIMITED'),
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
    const { requestKey, ...typed } = parseJoin(body);
    const result = await this.joins.join({
      ...typed,
      credential: pendingCredentialFrom(cookies),
      requestKey,
    });

    switch (result.status) {
      case 'pending':
        if (result.newlyPending)
          await this.realtime.notifyAdmission('admission:requested', result);
        res.cookie(PENDING_COOKIE, result.credential, studentCookie);
        return {
          participantId: result.participantId,
          classroomSessionId: result.classroomSessionId,
          admissionState: 'PENDING',
          classState: result.classStarted ? 'OPEN' : 'NOT_STARTED',
          requestedAt: result.requestedAt.toISOString(),
        };
      case 'admitted':
      case 'already_admitted':
        if (result.status === 'admitted') {
          await this.realtime.notifyAdmission('admission:approved', result);
          await this.realtime.notifyParticipant('participant:joined', result);
        }
        res.cookie(PENDING_COOKIE, result.credential, studentCookie);
        return {
          participantId: result.participantId,
          classroomSessionId: result.classroomSessionId,
          admissionState: 'ADMITTED',
          classState: 'OPEN',
          admittedAt: result.admittedAt.toISOString(),
        };
      case 'invalid_name':
        throw new BadRequestException(fail('INVALID_NAME'));
      case 'invalid_reference':
        throw new BadRequestException(fail('INVALID_REFERENCE'));
      case 'code_not_found':
        throw new NotFoundException(fail('CODE_NOT_FOUND'));
      case 'code_expired':
        throw new ConflictException(fail('CODE_EXPIRED'));
      case 'class_ended':
        throw new ConflictException(fail('CLASS_ENDED'));
      case 'class_full':
        throw new ConflictException(fail('CLASS_FULL'));
      case 'blocked':
        throw new ConflictException(fail('BLOCKED'));
    }
  }

  @ApiOperation({ summary: "Read this browser's admission status" })
  @ApiCookieAuth('student_pending')
  @ApiOkResponse({
    schema: {
      type: 'object',
      required: [
        'participantId',
        'admissionState',
        'classState',
        'requestedAt',
        'admittedAt',
      ],
      properties: {
        participantId: { type: 'string', format: 'uuid' },
        admissionState: { type: 'string', enum: ADMISSION_STATES },
        classState: { type: 'string', enum: CLASS_STATES },
        requestedAt: { type: 'string', format: 'date-time' },
        admittedAt: { type: 'string', format: 'date-time', nullable: true },
      },
    },
  })
  @ApiBadRequestResponse({ schema: errorBody('INVALID_REQUEST') })
  @ApiUnauthorizedResponse({ schema: errorBody('CREDENTIAL_REQUIRED') })
  @ApiNotFoundResponse({ schema: errorBody('NOT_FOUND') })
  @Get(':id/admission')
  @Header('Cache-Control', 'no-store')
  async status(
    @Param('id', uuid) classroomSessionId: string,
    @Headers('cookie') cookies: string | undefined,
  ): Promise<AdmissionStatusResponse> {
    const result = await this.admission.status({
      credential: requireCredential(cookies),
      classroomSessionId,
    });
    if (result.status === 'not_found') {
      throw new NotFoundException(fail('NOT_FOUND'));
    }
    return {
      participantId: result.participantId,
      admissionState: result.admissionState,
      classState: result.classState,
      requestedAt: result.requestedAt.toISOString(),
      admittedAt: result.admittedAt?.toISOString() ?? null,
    };
  }

  @ApiOperation({
    summary: 'Exchange the pending credential for an admitted session',
  })
  @ApiCookieAuth('student_pending')
  @ApiOkResponse({
    description: `Sets the Secure, HttpOnly, SameSite=Strict \`student_session\` cookie for ${SESSION_SECONDS / 60} minutes. Ask again before it ends, or after losing the connection, while still admitted and the class has not ended.`,
    schema: {
      type: 'object',
      required: ['participantId', 'classroomSessionId', 'expiresAt'],
      properties: {
        participantId: { type: 'string', format: 'uuid' },
        classroomSessionId: { type: 'string', format: 'uuid' },
        expiresAt: { type: 'string', format: 'date-time' },
      },
    },
  })
  @ApiBadRequestResponse({ schema: errorBody('INVALID_REQUEST') })
  @ApiUnauthorizedResponse({ schema: errorBody('CREDENTIAL_REQUIRED') })
  @ApiNotFoundResponse({ schema: errorBody('NOT_FOUND') })
  @ApiConflictResponse({
    schema: {
      type: 'object',
      required: ['code'],
      properties: {
        code: { type: 'string', enum: ['NOT_ADMITTED', 'CLASS_ENDED'] },
      },
    },
  })
  @Post(':id/participant-session')
  @HttpCode(HttpStatus.OK)
  @Header('Cache-Control', 'no-store')
  async exchange(
    @Param('id', uuid) classroomSessionId: string,
    @Headers('cookie') cookies: string | undefined,
    @Res({ passthrough: true }) res: Response,
  ): Promise<ParticipantSessionResponse> {
    const result = await this.admission.exchange({
      credential: requireCredential(cookies),
      classroomSessionId,
    });
    if (result.status === 'not_found') {
      throw new NotFoundException(fail('NOT_FOUND'));
    }
    if (result.status !== 'issued') {
      res.clearCookie(SESSION_COOKIE, studentCookie);
      throw new ConflictException(
        fail(result.status === 'class_ended' ? 'CLASS_ENDED' : 'NOT_ADMITTED'),
      );
    }
    res.cookie(SESSION_COOKIE, result.token, {
      ...studentCookie,
      expires: result.expiresAt,
    });
    return {
      participantId: result.participantId,
      classroomSessionId,
      expiresAt: result.expiresAt.toISOString(),
    };
  }
}
