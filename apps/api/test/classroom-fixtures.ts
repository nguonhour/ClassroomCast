import { randomUUID } from 'node:crypto';
import { JoinCodeService } from '../src/classroom/join-code.service';
import { PrismaService } from '../src/prisma.service';

// Rows for database tests. Every row hangs off throwaway teachers, so
// cleanup() removes everything a test file created.
export class ClassroomFixtures {
  private readonly teacherIds: string[] = [];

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

  async createClassroom(options: {
    teacherId: string;
    issuedAt: Date;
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
  }): Promise<void> {
    await this.prisma.participant.create({
      data: { ...options, connectionState: 'DISCONNECTED' },
    });
  }

  async cleanup(): Promise<void> {
    const teacherId = { in: this.teacherIds };
    await this.prisma.participant.deleteMany({
      where: { classroomSession: { teacherId } },
    });
    await this.prisma.classroomSession.deleteMany({ where: { teacherId } });
    await this.prisma.user.deleteMany({ where: { id: teacherId } });
  }
}
