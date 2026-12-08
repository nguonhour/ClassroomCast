import { randomUUID } from 'node:crypto';
import { ConfigModule } from '@nestjs/config';
import { Test, TestingModule } from '@nestjs/testing';
import { ClassroomCodeService } from '../src/classroom/classroom-code.service';
import { JoinCodeService } from '../src/classroom/join-code.service';
import { PrismaService } from '../src/prisma.service';

// Runs against the development database (docker compose up, migrations
// applied). Every row it creates belongs to two throwaway teachers and is
// deleted in afterAll.
describe('ClassroomCodeService (database)', () => {
  let moduleRef: TestingModule;
  let prisma: PrismaService;
  let joinCodes: JoinCodeService;
  let service: ClassroomCodeService;
  let teacherId: string;
  let otherTeacherId: string;

  const now = new Date('2026-12-08T08:00:00.000Z');
  const minutes = (n: number) => new Date(now.getTime() + n * 60_000);

  async function createTeacher(): Promise<string> {
    const user = await prisma.user.create({
      data: {
        username: `e2e-join-code-${randomUUID()}`,
        fullName: 'Join code test teacher',
        accountStatus: 'ACTIVE',
      },
    });
    return user.id;
  }

  async function createClassroom(options: {
    state?: string;
    issuedAt?: Date;
    validityMinutes?: number;
  }): Promise<{ id: string; code: string }> {
    const issued = joinCodes.issue(
      options.issuedAt ?? now,
      options.validityMinutes,
    );
    const classroom = await prisma.classroomSession.create({
      data: {
        teacherId,
        joinCodeHash: issued.hash,
        joinCodeExpiresAt: issued.expiresAt,
        classroomState: options.state ?? 'OPEN',
        admissionMode: 'MANUAL',
      },
    });
    return { id: classroom.id, code: issued.code };
  }

  async function storedCode(id: string) {
    return prisma.classroomSession.findUniqueOrThrow({
      where: { id },
      select: { joinCodeHash: true, joinCodeExpiresAt: true },
    });
  }

  beforeAll(async () => {
    moduleRef = await Test.createTestingModule({
      imports: [ConfigModule.forRoot({ isGlobal: true })],
      providers: [PrismaService, JoinCodeService, ClassroomCodeService],
    }).compile();
    await moduleRef.init();
    prisma = moduleRef.get(PrismaService);
    joinCodes = moduleRef.get(JoinCodeService);
    service = moduleRef.get(ClassroomCodeService);
    teacherId = await createTeacher();
    otherTeacherId = await createTeacher();
  });

  afterAll(async () => {
    const teachers = [teacherId, otherTeacherId].filter(Boolean);
    await prisma.classroomSession.deleteMany({
      where: { teacherId: { in: teachers } },
    });
    await prisma.user.deleteMany({ where: { id: { in: teachers } } });
    await moduleRef.close();
  });

  describe('findByCode (T88: codes expire)', () => {
    it('finds an open class by a code that has not expired', async () => {
      const classroom = await createClassroom({});

      await expect(service.findByCode(classroom.code, now)).resolves.toEqual({
        status: 'found',
        classroomSessionId: classroom.id,
        admissionMode: 'MANUAL',
      });
    });

    it('ignores case and separators in what the student typed', async () => {
      const classroom = await createClassroom({});
      const typed = classroom.code.toLowerCase().replace('-', ' ');

      await expect(service.findByCode(typed, now)).resolves.toMatchObject({
        status: 'found',
        classroomSessionId: classroom.id,
      });
    });

    it('reports expired once the validity period has passed', async () => {
      const classroom = await createClassroom({ validityMinutes: 30 });

      await expect(
        service.findByCode(classroom.code, minutes(31)),
      ).resolves.toEqual({ status: 'expired' });
    });

    it('treats the exact expiry instant as expired', async () => {
      const classroom = await createClassroom({ validityMinutes: 30 });

      await expect(
        service.findByCode(classroom.code, minutes(30)),
      ).resolves.toEqual({ status: 'expired' });
    });

    it('still accepts the code one second before expiry', async () => {
      const classroom = await createClassroom({ validityMinutes: 30 });
      const justBefore = new Date(minutes(30).getTime() - 1000);

      await expect(
        service.findByCode(classroom.code, justBefore),
      ).resolves.toMatchObject({ status: 'found' });
    });

    it('reports closed for a class that has ended', async () => {
      const classroom = await createClassroom({ state: 'ENDED' });

      await expect(service.findByCode(classroom.code, now)).resolves.toEqual({
        status: 'closed',
      });
    });

    it('reports invalid for a code no class uses', async () => {
      const unused = joinCodes.generate();

      await expect(service.findByCode(unused, now)).resolves.toEqual({
        status: 'invalid',
      });
    });

    it('reports invalid for input that cannot be a code', async () => {
      await expect(service.findByCode('hello!', now)).resolves.toEqual({
        status: 'invalid',
      });
    });
  });

  describe('rotate (T89: replace a code)', () => {
    it('gives a new working code and the old one stops working at once', async () => {
      const classroom = await createClassroom({});

      const result = await service.rotate({
        classroomSessionId: classroom.id,
        teacherId,
        now,
      });

      expect(result.status).toBe('rotated');
      if (result.status !== 'rotated') return;
      expect(result.code).not.toBe(classroom.code);
      await expect(service.findByCode(result.code, now)).resolves.toMatchObject(
        { status: 'found', classroomSessionId: classroom.id },
      );
      await expect(service.findByCode(classroom.code, now)).resolves.toEqual({
        status: 'invalid',
      });
    });

    it('stores only the verifier of the new code', async () => {
      const classroom = await createClassroom({});

      const result = await service.rotate({
        classroomSessionId: classroom.id,
        teacherId,
        now,
      });

      if (result.status !== 'rotated') throw new Error(result.status);
      const stored = await storedCode(classroom.id);
      expect(stored.joinCodeHash).toBe(joinCodes.hash(result.code));
      expect(stored.joinCodeHash).not.toContain(result.code.replace('-', ''));
    });

    it('restarts the default 120-minute validity from the rotation time', async () => {
      const classroom = await createClassroom({ validityMinutes: 10 });
      const later = minutes(50);

      const result = await service.rotate({
        classroomSessionId: classroom.id,
        teacherId,
        now: later,
      });

      const expected = new Date(later.getTime() + 120 * 60_000);
      expect(result).toMatchObject({ status: 'rotated', expiresAt: expected });
      expect((await storedCode(classroom.id)).joinCodeExpiresAt).toEqual(
        expected,
      );
    });

    it('uses the validity period the teacher chose', async () => {
      const classroom = await createClassroom({});

      const result = await service.rotate({
        classroomSessionId: classroom.id,
        teacherId,
        validityMinutes: 30,
        now,
      });

      expect(result).toMatchObject({
        status: 'rotated',
        expiresAt: minutes(30),
      });
    });

    it('lets the teacher replace a code that has already expired', async () => {
      const classroom = await createClassroom({ validityMinutes: 10 });
      const later = minutes(60);

      const result = await service.rotate({
        classroomSessionId: classroom.id,
        teacherId,
        now: later,
      });

      if (result.status !== 'rotated') throw new Error(result.status);
      await expect(
        service.findByCode(result.code, later),
      ).resolves.toMatchObject({ status: 'found' });
    });

    it('refuses a teacher who does not own the class and keeps the code', async () => {
      const classroom = await createClassroom({});
      const before = await storedCode(classroom.id);

      await expect(
        service.rotate({
          classroomSessionId: classroom.id,
          teacherId: otherTeacherId,
          now,
        }),
      ).resolves.toEqual({ status: 'not_found' });
      expect(await storedCode(classroom.id)).toEqual(before);
    });

    it('reports not_found for a class that does not exist', async () => {
      await expect(
        service.rotate({ classroomSessionId: randomUUID(), teacherId, now }),
      ).resolves.toEqual({ status: 'not_found' });
    });

    it.each(['ENDING', 'ENDED'])(
      'refuses to rotate the code of a class that is %s',
      async (state) => {
        const classroom = await createClassroom({ state });
        const before = await storedCode(classroom.id);

        await expect(
          service.rotate({ classroomSessionId: classroom.id, teacherId, now }),
        ).resolves.toEqual({ status: 'closed' });
        expect(await storedCode(classroom.id)).toEqual(before);
      },
    );

    it('rejects a validity period outside 1 to 1440 minutes and keeps the code', async () => {
      const classroom = await createClassroom({});
      const before = await storedCode(classroom.id);

      await expect(
        service.rotate({
          classroomSessionId: classroom.id,
          teacherId,
          validityMinutes: 0,
          now,
        }),
      ).rejects.toThrow(RangeError);
      expect(await storedCode(classroom.id)).toEqual(before);
    });
  });
});
