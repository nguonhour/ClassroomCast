import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { RequestOriginGuard } from '../../common/guards/request-origin.guard';
import { StaffAuthGuard } from '../auth/staff-auth.guard';
import { StaffRoleGuard } from '../auth/staff-role.guard';
import { RealtimeServer } from '../realtime/realtime.server';
import { AdmissionApprovalService } from './admission-approval.service';
import { ParticipantActionController } from './participant-action.controller';
import { ParticipantRemovalService } from './participant-removal.service';

type Schema = {
  oneOf?: Schema[];
  required?: string[];
  properties?: Record<string, { enum?: string[] }>;
};

describe('ParticipantActionController OpenAPI', () => {
  let app: INestApplication;

  beforeAll(async () => {
    const allow = { canActivate: () => true };
    const moduleRef = await Test.createTestingModule({
      controllers: [ParticipantActionController],
      providers: [
        { provide: RealtimeServer, useValue: {} },
        { provide: AdmissionApprovalService, useValue: {} },
        { provide: ParticipantRemovalService, useValue: {} },
      ],
    })
      .overrideGuard(RequestOriginGuard)
      .useValue(allow)
      .overrideGuard(StaffAuthGuard)
      .useValue(allow)
      .overrideGuard(StaffRoleGuard)
      .useValue(allow)
      .compile();
    app = moduleRef.createNestApplication();
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  it('documents one 200 shape per resulting admission state', () => {
    const document = SwaggerModule.createDocument(
      app,
      new DocumentBuilder().build(),
    );
    const responses = document.paths[
      '/sessions/{id}/participants/{pid}/actions'
    ].post?.responses as unknown as Record<
      string,
      { content: { 'application/json': { schema: Schema } } }
    >;
    const schema = responses['200'].content['application/json'].schema;

    const variants = (schema.oneOf ?? []).map((variant) => ({
      state: variant.properties?.admissionState?.enum,
      required: [...(variant.required ?? [])].sort(),
    }));
    expect(variants).toEqual([
      {
        state: ['ADMITTED'],
        required: ['admissionState', 'admittedAt', 'participantId'],
      },
      {
        state: ['REJECTED'],
        required: ['admissionState', 'participantId', 'rejectedAt'],
      },
      {
        state: ['REMOVED'],
        required: [
          'admissionState',
          'mediaAccess',
          'operationId',
          'participantId',
          'removedAt',
        ],
      },
      {
        state: ['BLOCKED'],
        required: [
          'admissionState',
          'blockedAt',
          'mediaAccess',
          'operationId',
          'participantId',
        ],
      },
    ]);
  });
});
