import { randomUUID } from 'node:crypto';
import { JoinCodeService } from '../../src/modules/classroom/join-code.service';
import { PrismaService } from '../../src/common/database/prisma.service';

// Rows for database tests. Every row hangs off throwaway teachers and
// scopes, so cleanup() removes everything a test file created.
export class ClassroomFixtures {
  private readonly teacherIds: string[] = [];
  private readonly scopeIds: string[] = [];

  constructor(
    private readonly prisma: PrismaService,
    private readonly joinCodes: JoinCodeService,
  ) {}

  async createTeacher(): Promise<string> {
    const user = await this.prisma.user.create({
      data: {
        username: `e2e-classroom-${randomUUID()}`,
        fullName: 'Classroom test teacher',
        accountStatus: 'ACTIVE',
      },
    });
    this.teacherIds.push(user.id);
    return user.id;
  }

  async createScope(): Promise<string> {
    const scope = await this.prisma.enforcementScope.create({
      data: {
        name: `e2e-scope-${randomUUID()}`,
        adapterType: 'TEST',
        networkSelector: 'e2e',
        status: 'ACTIVE',
      },
    });
    this.scopeIds.push(scope.id);
    return scope.id;
  }

  /**
   * A classroom on its own new scope unless `scopeId` is given: a scope
   * holds only one active class.
   */
  async createClassroom(options: {
    teacherId: string;
    issuedAt: Date;
    scopeId?: string;
    capacity?: number;
    state?: string;
    admissionMode?: string;
    validityMinutes?: number;
  }): Promise<{ id: string; code: string }> {
    const issued = this.joinCodes.issue(
      options.issuedAt,
      options.validityMinutes,
    );
    const classroom = await this.prisma.classroomSession.create({
      data: {
        teacherId: options.teacherId,
        title: 'Test class',
        capacity: options.capacity ?? 60,
        scopeId: options.scopeId ?? (await this.createScope()),
        joinCodeHash: issued.hash,
        joinCodeExpiresAt: issued.expiresAt,
        classroomState: options.state ?? 'OPEN',
        admissionMode: options.admissionMode ?? 'MANUAL',
      },
    });
    return { id: classroom.id, code: issued.code };
  }

  async createParticipant(options: {
    classroomSessionId: string;
    identityReference: string;
    admissionState: string;
    requestedAt: Date;
  }): Promise<string> {
    const participant = await this.prisma.participant.create({
      data: {
        ...options,
        displayName: 'Test student',
        connectionState: 'DISCONNECTED',
      },
    });
    return participant.id;
  }

  async cleanup(): Promise<void> {
    const teacherId = { in: this.teacherIds };
    await this.prisma.auditEvent.deleteMany({
      where: { classroomSession: { teacherId } },
    });
    await this.prisma.mediaGrant.deleteMany({
      where: { classroomSession: { teacherId } },
    });
    await this.prisma.classOperation.deleteMany({
      where: { classroomSession: { teacherId } },
    });
    await this.prisma.participant.deleteMany({
      where: { classroomSession: { teacherId } },
    });
    await this.prisma.broadcastSession.deleteMany({
      where: { classroomSession: { teacherId } },
    });
    await this.prisma.classroomSession.deleteMany({ where: { teacherId } });
    await this.prisma.enforcementScope.deleteMany({
      where: { id: { in: this.scopeIds } },
    });
    await this.prisma.user.deleteMany({ where: { id: teacherId } });
  }
}
