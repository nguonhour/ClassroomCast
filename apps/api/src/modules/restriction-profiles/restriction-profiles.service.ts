import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type {
  CreatePolicyProfileRequest,
  PolicyDefaultMode,
  PolicyProfileDetailResponse,
  PolicyProfileRecord,
  PolicyProfileRuleContent,
  PolicyProfileStatus,
  PolicyProfileVersionRecord,
  UpdatePolicyProfileRequest,
} from '@classroomcast/shared';
import type { Prisma } from '@prisma/client';
import { PrismaService } from '../../common/database/prisma.service';
import {
  extractProtectedHosts,
  validatePolicyRules,
} from './policy-rule-validator';

const MAX_NAME_LENGTH = 200;

interface VersionRow {
  id: string;
  versionNumber: number;
  content: Prisma.JsonValue;
  createdAt: Date;
}

interface ProfileWithVersionsRow {
  id: string;
  name: string;
  description: string | null;
  status: string;
  createdAt: Date;
  updatedAt: Date;
  versions: VersionRow[];
}

function authorizedScope(userId: string): Prisma.EnforcementScopeWhereInput {
  return { status: 'ACTIVE', grants: { some: { userId, revokedAt: null } } };
}

function profileAccess(
  userId: string,
  roles: readonly string[],
): Prisma.PolicyProfileWhereInput[] {
  const scope = authorizedScope(userId);
  const paths: Prisma.PolicyProfileWhereInput[] = [];
  if (roles.includes('SYS')) {
    paths.push({ scopes: { some: {}, every: { scope } } });
  }
  if (roles.includes('NET')) {
    paths.push({ scopes: { some: { scope } } });
  }
  return paths;
}

function parseRuleContent(raw: Prisma.JsonValue): PolicyProfileRuleContent {
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    const obj = raw as Record<string, unknown>;
    const defaultMode: PolicyDefaultMode =
      obj.defaultMode === 'BLOCK_ALL' ? 'BLOCK_ALL' : 'ALLOW_ALL';
    const blockedDomains = Array.isArray(obj.blockedDomains)
      ? obj.blockedDomains.filter((v): v is string => typeof v === 'string')
      : [];
    const allowedDomains = Array.isArray(obj.allowedDomains)
      ? obj.allowedDomains.filter((v): v is string => typeof v === 'string')
      : [];
    return { defaultMode, blockedDomains, allowedDomains };
  }
  return { defaultMode: 'ALLOW_ALL', blockedDomains: [], allowedDomains: [] };
}

function toVersionRecord(row: VersionRow): PolicyProfileVersionRecord {
  return {
    id: row.id,
    versionNumber: row.versionNumber,
    content: parseRuleContent(row.content),
    createdAt: row.createdAt.toISOString(),
  };
}

function toProfileRecord(row: ProfileWithVersionsRow): PolicyProfileRecord {
  const latest = row.versions[0];
  const status: PolicyProfileStatus =
    row.status === 'INACTIVE' ? 'INACTIVE' : 'ACTIVE';
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    summary: row.description ?? '',
    status,
    archived: status === 'INACTIVE',
    versionNumber: latest.versionNumber,
    latestVersion: toVersionRecord(latest),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function normalizeName(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > MAX_NAME_LENGTH) {
    throw new BadRequestException({
      code: 'INVALID_REQUEST',
      message: `Profile name must be 1 to ${MAX_NAME_LENGTH} characters`,
    });
  }
  return trimmed;
}

function normalizeDescription(raw: string | null | undefined): string | null {
  if (raw === undefined || raw === null) return null;
  const trimmed = raw.trim();
  return trimmed.length > 0 ? trimmed : null;
}

/**
 * Manages versioned website restriction profiles (`PolicyProfile` and immutable
 * `PolicyVersion` rows) per workflow F09, business rules BR09/BR13, and
 * decisions D07/D15/D24/D28.
 *
 * Saving, editing, or archiving a profile never mutates live network filtering
 * (BR09). Edits always insert a new `PolicyVersion` row so active `PolicyLease`
 * records stay pinned to their applied version. Archiving sets `status` to
 * `INACTIVE` rather than deleting rows (D24).
 */
@Injectable()
export class RestrictionProfilesService {
  private readonly protectedHosts: string[];

  constructor(
    private readonly db: PrismaService,
    @Optional() config?: ConfigService,
  ) {
    this.protectedHosts = extractProtectedHosts({
      webOrigin: config?.get<string>('WEB_ORIGIN'),
      livekitUrl: config?.get<string>('LIVEKIT_URL'),
      extraProtectedDomains: config?.get<string>('PROTECTED_DOMAINS'),
    });
  }

  async checkProfile(
    tx: Prisma.TransactionClient,
    id: string | null | undefined,
    scopeId: string,
    teacherId: string,
  ) {
    if (
      id &&
      !(await tx.policyVersionApproval.count({
        where: {
          profileId: id,
          scopeId,
          assignment: {
            profile: { status: 'ACTIVE' },
            scope: authorizedScope(teacherId),
          },
        },
      }))
    ) {
      throw new BadRequestException(
        'Select a profile approved for this network scope',
      );
    }
  }

  async listForStaff(params: {
    userId: string;
    roles: readonly string[];
    statusFilter?: PolicyProfileStatus;
    scopeId?: string;
  }): Promise<PolicyProfileRecord[]> {
    const { where, versions } = this.readAccess(params);
    const rows = await this.db.policyProfile.findMany({
      where,
      orderBy: [{ status: 'asc' }, { name: 'asc' }],
      select: {
        id: true,
        name: true,
        description: true,
        status: true,
        createdAt: true,
        updatedAt: true,
        versions: {
          where: versions,
          orderBy: { versionNumber: 'desc' },
          take: 1,
          select: {
            id: true,
            versionNumber: true,
            content: true,
            createdAt: true,
          },
        },
      },
    });

    return rows.flatMap((row) =>
      row.versions.length ? [toProfileRecord(row)] : [],
    );
  }

  /** Returns one profile and its immutable version history. */
  async getById(params: {
    id: string;
    userId: string;
    roles: readonly string[];
    scopeId?: string;
  }): Promise<PolicyProfileDetailResponse> {
    const { where, versions } = this.readAccess(params);
    const row = await this.db.policyProfile.findFirst({
      where: { ...where, id: params.id },
      select: {
        id: true,
        name: true,
        description: true,
        status: true,
        createdAt: true,
        updatedAt: true,
        versions: {
          where: versions,
          orderBy: { versionNumber: 'desc' },
          select: {
            id: true,
            versionNumber: true,
            content: true,
            createdAt: true,
          },
        },
      },
    });

    if (!row || row.versions.length === 0) {
      throw new NotFoundException({ code: 'NOT_FOUND' });
    }

    return {
      ...toProfileRecord(row),
      versions: row.versions.map(toVersionRecord),
    };
  }

  private readAccess(params: {
    userId: string;
    roles: readonly string[];
    statusFilter?: PolicyProfileStatus;
    scopeId?: string;
  }) {
    const administrative = profileAccess(params.userId, params.roles);
    const approved: Prisma.PolicyVersionWhereInput = {
      approvals: {
        some: {
          scopeId: params.scopeId,
          assignment: { scope: authorizedScope(params.userId) },
        },
      },
    };
    const teacher: Prisma.PolicyProfileWhereInput = {
      status: 'ACTIVE',
      versions: { some: approved },
    };
    const teacherAccess = params.roles.includes('TCH');
    return {
      where: {
        OR: [...administrative, ...(teacherAccess ? [teacher] : [])],
        status: administrative.length ? params.statusFilter : undefined,
      },
      versions: {
        OR: [
          { profile: { OR: administrative } },
          ...(teacherAccess
            ? [{ ...approved, profile: { status: 'ACTIVE' } }]
            : []),
        ],
      } satisfies Prisma.PolicyVersionWhereInput,
    };
  }

  async approve(
    actorUserId: string,
    profileId: string,
    scopeId: string,
    versionId: string,
  ) {
    await this.db.$transaction(async (tx) => {
      const assignment = await tx.policyProfileScope.findFirst({
        where: {
          profileId,
          scopeId,
          scope: authorizedScope(actorUserId),
          profile: { status: 'ACTIVE', versions: { some: { id: versionId } } },
        },
      });
      if (!assignment) throw new NotFoundException({ code: 'NOT_FOUND' });
      await tx.policyVersionApproval.upsert({
        where: {
          profileId_scopeId_versionId: { profileId, scopeId, versionId },
        },
        create: { profileId, scopeId, versionId },
        update: {},
      });
    });
  }

  private async requireProfileControl(
    tx: Prisma.TransactionClient,
    id: string,
    userId: string,
  ) {
    if (
      !(await tx.policyProfile.count({
        where: { id, OR: profileAccess(userId, ['SYS']) },
      }))
    ) {
      throw new NotFoundException({ code: 'NOT_FOUND' });
    }
  }

  /**
   * Creates a new restriction profile with its initial immutable version 1
   * after running syntax, protected-path, and conflict checks (T16.57, T16.61,
   * T16.62, T16.64).
   */
  async create(params: {
    actorUserId: string;
    input: CreatePolicyProfileRequest;
    now?: Date;
  }): Promise<PolicyProfileRecord> {
    const name = normalizeName(params.input.name);
    const description = normalizeDescription(params.input.description);
    const defaultMode: PolicyDefaultMode =
      params.input.defaultMode ?? 'ALLOW_ALL';

    const validated = validatePolicyRules({
      defaultMode,
      blockedDomains: params.input.blockedDomains,
      allowedDomains: params.input.allowedDomains ?? [],
      protectedHosts: this.protectedHosts,
    });

    if (!validated.ok) {
      throw new BadRequestException({
        code: 'INVALID_POLICY_RULES',
        message: validated.issues[0].message,
        issues: validated.issues,
      });
    }

    const now = params.now ?? new Date();
    const content = validated.content as unknown as Prisma.InputJsonValue;

    return this.db.$transaction(async (tx) => {
      const scopeIds = [...new Set(params.input.scopeIds)];
      if (
        !scopeIds.length ||
        (await tx.enforcementScope.count({
          where: {
            id: { in: scopeIds },
            ...authorizedScope(params.actorUserId),
          },
        })) !== scopeIds.length
      ) {
        throw new ForbiddenException(
          'An active grant is required for every profile scope',
        );
      }
      const profile = await tx.policyProfile.create({
        data: {
          name,
          description,
          status: 'ACTIVE',
          scopes: { create: scopeIds.map((scopeId) => ({ scopeId })) },
        },
        select: {
          id: true,
          name: true,
          description: true,
          status: true,
          createdAt: true,
          updatedAt: true,
        },
      });

      const version = await tx.policyVersion.create({
        data: {
          profileId: profile.id,
          versionNumber: 1,
          content,
        },
        select: {
          id: true,
          versionNumber: true,
          content: true,
          createdAt: true,
        },
      });

      // TODO(D27): policy profile audit action names are candidate values.
      await tx.auditEvent.create({
        data: {
          actorKind: 'USER',
          actorUserId: params.actorUserId,
          action: 'CREATE_POLICY_PROFILE',
          outcome: 'CONFIRMED',
          occurredAt: now,
        },
      });

      return toProfileRecord({
        ...profile,
        versions: [version],
      });
    });
  }

  /**
   * Updates a restriction profile by inserting a new immutable `PolicyVersion`
   * (`versionNumber = latest + 1`) under a row lock so active `PolicyLease`
   * rows stay pinned to their applied version (T16.59).
   */
  async update(params: {
    id: string;
    actorUserId: string;
    input: UpdatePolicyProfileRequest;
    now?: Date;
  }): Promise<PolicyProfileRecord> {
    const now = params.now ?? new Date();

    return this.db.$transaction(async (tx) => {
      const [locked] = await tx.$queryRaw<
        {
          id: string;
          name: string;
          description: string | null;
          status: string;
        }[]
      >`
        SELECT id, name, description, status
        FROM policy_profiles
        WHERE id = ${params.id}::uuid
        FOR UPDATE`;

      if (!locked) {
        throw new NotFoundException({ code: 'NOT_FOUND' });
      }
      await this.requireProfileControl(tx, locked.id, params.actorUserId);
      if (locked.status !== 'ACTIVE') {
        throw new ConflictException({
          code: 'PROFILE_ARCHIVED',
          message: 'Archived restriction profiles cannot be edited',
        });
      }

      const latestVersion = await tx.policyVersion.findFirst({
        where: { profileId: locked.id },
        orderBy: { versionNumber: 'desc' },
        select: {
          id: true,
          versionNumber: true,
          content: true,
          createdAt: true,
        },
      });

      const currentContent = latestVersion
        ? parseRuleContent(latestVersion.content)
        : {
            defaultMode: 'ALLOW_ALL' as PolicyDefaultMode,
            blockedDomains: [],
            allowedDomains: [],
          };

      const nextName =
        params.input.name !== undefined
          ? normalizeName(params.input.name)
          : locked.name;
      const nextDescription =
        params.input.description !== undefined
          ? normalizeDescription(params.input.description)
          : locked.description;

      const validated = validatePolicyRules({
        defaultMode: params.input.defaultMode ?? currentContent.defaultMode,
        blockedDomains:
          params.input.blockedDomains ?? currentContent.blockedDomains,
        allowedDomains:
          params.input.allowedDomains ?? currentContent.allowedDomains,
        protectedHosts: this.protectedHosts,
      });

      if (!validated.ok) {
        throw new BadRequestException({
          code: 'INVALID_POLICY_RULES',
          message: validated.issues[0].message,
          issues: validated.issues,
        });
      }

      const updatedProfile = await tx.policyProfile.update({
        where: { id: locked.id },
        data: {
          name: nextName,
          description: nextDescription,
        },
        select: {
          id: true,
          name: true,
          description: true,
          status: true,
          createdAt: true,
          updatedAt: true,
        },
      });

      const nextVersionNumber = (latestVersion?.versionNumber ?? 0) + 1;
      const nextVersion = await tx.policyVersion.create({
        data: {
          profileId: locked.id,
          versionNumber: nextVersionNumber,
          content: validated.content as unknown as Prisma.InputJsonValue,
        },
        select: {
          id: true,
          versionNumber: true,
          content: true,
          createdAt: true,
        },
      });

      // TODO(D27): policy profile audit action names are candidate values.
      await tx.auditEvent.create({
        data: {
          actorKind: 'USER',
          actorUserId: params.actorUserId,
          action: 'UPDATE_POLICY_PROFILE',
          outcome: 'CONFIRMED',
          occurredAt: now,
        },
      });

      return toProfileRecord({
        ...updatedProfile,
        versions: [nextVersion],
      });
    });
  }

  /**
   * Archives a restriction profile (`status = 'INACTIVE'`) so it can no longer
   * be selected for new classrooms while preserving all historical versions,
   * leases, and audit records (T16.60, D24).
   */
  async archive(params: {
    id: string;
    actorUserId: string;
    now?: Date;
  }): Promise<PolicyProfileRecord> {
    const now = params.now ?? new Date();

    return this.db.$transaction(async (tx) => {
      const [locked] = await tx.$queryRaw<{ id: string; status: string }[]>`
        SELECT id, status
        FROM policy_profiles
        WHERE id = ${params.id}::uuid
        FOR UPDATE`;

      if (!locked) {
        throw new NotFoundException({ code: 'NOT_FOUND' });
      }
      await this.requireProfileControl(tx, locked.id, params.actorUserId);
      if (locked.status === 'INACTIVE') {
        throw new ConflictException({
          code: 'ALREADY_ARCHIVED',
          message: 'Restriction profile is already archived',
        });
      }

      const archivedProfile = await tx.policyProfile.update({
        where: { id: locked.id },
        data: { status: 'INACTIVE' },
        select: {
          id: true,
          name: true,
          description: true,
          status: true,
          createdAt: true,
          updatedAt: true,
          versions: {
            orderBy: { versionNumber: 'desc' },
            take: 1,
            select: {
              id: true,
              versionNumber: true,
              content: true,
              createdAt: true,
            },
          },
        },
      });

      if (archivedProfile.versions.length === 0) {
        throw new ConflictException({
          code: 'INVALID_PROFILE_STATE',
          message: 'Restriction profile has no versions',
        });
      }

      // TODO(D27): policy profile audit action names are candidate values.
      await tx.auditEvent.create({
        data: {
          actorKind: 'USER',
          actorUserId: params.actorUserId,
          action: 'ARCHIVE_POLICY_PROFILE',
          outcome: 'CONFIRMED',
          occurredAt: now,
        },
      });

      return toProfileRecord(archivedProfile);
    });
  }
}
