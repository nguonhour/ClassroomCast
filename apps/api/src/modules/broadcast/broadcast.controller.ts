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
import type {
  BroadcastAction,
  BroadcastActionResponse,
  BroadcastStatusResponse,
  BroadcastVerificationResponse,
} from '@classroomcast/shared';
import { RequestOriginGuard } from '../../common/guards/request-origin.guard';
import { StaffAuthGuard } from '../auth/staff-auth.guard';
import { BroadcastService, VALID_BROADCAST_ACTIONS } from './broadcast.service';
import {
  TeacherSessionGuard,
  type RequestWithTeacher,
} from '../auth/teacher-session.guard';

interface ParsedBroadcastActionBody {
  operationId: string;
  action: BroadcastAction;
  expectedVersion?: number;
  publicationReference?: string;
}

function parseActionBody(body: unknown): ParsedBroadcastActionBody {
  if (!body || typeof body !== 'object') {
    throw new BadRequestException('Request body must be a JSON object');
  }

  const record = body as Record<string, unknown>;
  const operationId = record.operationId;
  if (typeof operationId !== 'string' || !operationId.trim()) {
    throw new BadRequestException('operationId must be a non-empty string');
  }

  const action = record.action;
  if (
    typeof action !== 'string' ||
    !VALID_BROADCAST_ACTIONS.includes(action as BroadcastAction)
  ) {
    throw new BadRequestException(
      `action must be one of: ${VALID_BROADCAST_ACTIONS.join(', ')}`,
    );
  }

  let expectedVersion: number | undefined;
  if (record.expectedVersion !== undefined) {
    if (
      typeof record.expectedVersion !== 'number' ||
      !Number.isInteger(record.expectedVersion) ||
      record.expectedVersion < 1
    ) {
      throw new BadRequestException(
        'expectedVersion must be a positive integer',
      );
    }
    expectedVersion = record.expectedVersion;
  }

  let publicationReference: string | undefined;
  if (record.publicationReference !== undefined) {
    if (typeof record.publicationReference !== 'string') {
      throw new BadRequestException('publicationReference must be a string');
    }
    publicationReference = record.publicationReference;
  }

  return {
    operationId,
    action: action as BroadcastAction,
    expectedVersion,
    publicationReference,
  };
}

interface ParsedStopBroadcastBody {
  operationId: string;
  expectedVersion?: number;
}

function parseStopBody(body: unknown): ParsedStopBroadcastBody {
  if (!body || typeof body !== 'object') {
    throw new BadRequestException('Request body must be a JSON object');
  }

  const record = body as Record<string, unknown>;
  const operationId = record.operationId;
  if (typeof operationId !== 'string' || !operationId.trim()) {
    throw new BadRequestException('operationId must be a non-empty string');
  }

  let expectedVersion: number | undefined;
  if (record.expectedVersion !== undefined) {
    if (
      typeof record.expectedVersion !== 'number' ||
      !Number.isInteger(record.expectedVersion) ||
      record.expectedVersion < 1
    ) {
      throw new BadRequestException(
        'expectedVersion must be a positive integer',
      );
    }
    expectedVersion = record.expectedVersion;
  }

  return { operationId, expectedVersion };
}

/**
 * Controls and reads teacher screen/audio broadcast state for a classroom.
 *
 * Canonical routes from docs/architecture/05-api-design.md:
 * - `POST /api/sessions/:id/actions` (start, pause, resume, stop broadcast)
 * - `POST /api/sessions/:id/broadcast/stop` (F07 verified stop broadcast)
 * - `GET /api/sessions/:id/broadcast` (current active broadcast status)
 * - `GET /api/sessions/:id/broadcast/verify` (LiveKit SFU publication check)
 */
@Controller('sessions')
export class BroadcastController {
  constructor(private readonly broadcasts: BroadcastService) {}

  @Post(':id/actions')
  @HttpCode(HttpStatus.OK)
  @UseGuards(RequestOriginGuard, StaffAuthGuard, TeacherSessionGuard)
  async applyBroadcastAction(
    @Param('id', new ParseUUIDPipe()) classroomSessionId: string,
    @Body() body: unknown,
    @Req() request: RequestWithTeacher,
  ): Promise<BroadcastActionResponse> {
    if (!request.teacher) {
      throw new UnauthorizedException('Teacher login required');
    }

    const parsed = parseActionBody(body);
    return this.broadcasts.applyAction({
      classroomSessionId,
      teacher: request.teacher,
      operationId: parsed.operationId,
      action: parsed.action,
      expectedVersion: parsed.expectedVersion,
      publicationReference: parsed.publicationReference,
    });
  }

  @Post(':id/broadcast/stop')
  @HttpCode(HttpStatus.OK)
  @UseGuards(RequestOriginGuard, StaffAuthGuard, TeacherSessionGuard)
  async stopBroadcast(
    @Param('id', new ParseUUIDPipe()) classroomSessionId: string,
    @Body() body: unknown,
    @Req() request: RequestWithTeacher,
  ): Promise<BroadcastActionResponse> {
    if (!request.teacher) {
      throw new UnauthorizedException('Teacher login required');
    }

    const parsed = parseStopBody(body);
    return this.broadcasts.stopBroadcast({
      classroomSessionId,
      teacher: request.teacher,
      operationId: parsed.operationId,
      expectedVersion: parsed.expectedVersion,
    });
  }

  @Get(':id/broadcast')
  @UseGuards(StaffAuthGuard, TeacherSessionGuard)
  async getBroadcastStatus(
    @Param('id', new ParseUUIDPipe()) classroomSessionId: string,
    @Req() request: RequestWithTeacher,
  ): Promise<BroadcastStatusResponse> {
    if (!request.teacher) {
      throw new UnauthorizedException('Teacher login required');
    }

    return this.broadcasts.getBroadcastStatus({
      classroomSessionId,
      teacher: request.teacher,
    });
  }

  @Get(':id/broadcast/verify')
  @UseGuards(StaffAuthGuard, TeacherSessionGuard)
  async verifyBroadcastPublication(
    @Param('id', new ParseUUIDPipe()) classroomSessionId: string,
    @Req() request: RequestWithTeacher,
  ): Promise<BroadcastVerificationResponse> {
    if (!request.teacher) {
      throw new UnauthorizedException('Teacher login required');
    }

    return this.broadcasts.verifyBroadcastPublication({
      classroomSessionId,
      teacher: request.teacher,
    });
  }
}
