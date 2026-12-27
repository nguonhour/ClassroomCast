import { Injectable } from '@nestjs/common';
import type {
  AppSettingsResponse,
  UpdateAppSettingsRequest,
} from '@classroomcast/shared';
import type { Prisma } from '@prisma/client';
import { PrismaService } from '../../common/database/prisma.service';
import { recordAudit } from '../audit/audit.service';

/** The migration creates this one row, so it always exists. */
const ONLY_ROW = { id: 1 };

const SETTINGS = {
  defaultCapacity: true,
  defaultAdmissionMode: true,
  askStudentReference: true,
  updatedAt: true,
  updatedByUser: { select: { id: true, fullName: true } },
} satisfies Prisma.SystemSettingSelect;

function toResponse({
  defaultAdmissionMode,
  updatedAt,
  updatedByUser,
  ...settings
}: Prisma.SystemSettingGetPayload<{
  select: typeof SETTINGS;
}>): AppSettingsResponse {
  return {
    ...settings,
    defaultAdmissionMode:
      defaultAdmissionMode as AppSettingsResponse['defaultAdmissionMode'],
    updatedAt: updatedAt.toISOString(),
    updatedBy: updatedByUser,
  };
}

@Injectable()
export class SettingsService {
  constructor(private readonly db: PrismaService) {}

  async read(): Promise<AppSettingsResponse> {
    return toResponse(
      await this.db.systemSetting.findUniqueOrThrow({
        where: ONLY_ROW,
        select: SETTINGS,
      }),
    );
  }

  /** Changes apply to classes created afterwards. */
  async update(
    actorUserId: string,
    input: UpdateAppSettingsRequest,
  ): Promise<AppSettingsResponse> {
    return this.db.$transaction(async (tx) => {
      // One change at a time, so an unchanged request is judged correctly.
      await tx.$queryRaw`SELECT id FROM system_settings WHERE id = 1 FOR UPDATE`;
      const current = await tx.systemSetting.findUniqueOrThrow({
        where: ONLY_ROW,
        select: SETTINGS,
      });
      const changed = Object.entries(input).some(
        ([key, value]) =>
          value !== current[key as keyof UpdateAppSettingsRequest],
      );
      if (!changed) return toResponse(current);

      const updated = await tx.systemSetting.update({
        where: ONLY_ROW,
        data: { ...input, updatedBy: actorUserId },
        select: SETTINGS,
      });
      await recordAudit(tx, { actorUserId, action: 'UPDATE_SETTINGS' });
      return toResponse(updated);
    });
  }
}
