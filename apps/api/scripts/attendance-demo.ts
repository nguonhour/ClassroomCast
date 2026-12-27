// Attendance demo (T18.05): a sample roster and sample guests taken through
// matching, Present/Late, finalising and corrections, over HTTP against a
// running API.
//
//   1. Start the services and the API (see participant-management-demo.ts).
//   2. In another terminal:
//        pnpm --filter @classroomcast/api demo:attendance
//      Add `-- --keep` to leave the demo data in the database afterwards.
//
// So nobody waits 15 minutes for a late student, the script moves the class
// start and each guest's request time in the database. Everything else goes
// through the API. Development databases only.

import type {
  AttendanceResponse,
  ClassroomRecord,
  JoinResponse,
} from '@classroomcast/shared';
import { must, runDemo, show, step } from './demo-support';

const MINUTE = 60_000;

const ROSTER = `name,student_ref
Bopha Heng,WPA-001
Vuthy Seng,WPA-002
Kanha Prak,WPA-003
Rithy Sok,WPA-004
Narin Hout,WPA-005
No Dash,53`;

/** Minutes after the class start when each guest asked to join. */
const GUESTS = [
  { name: 'Bopha', reference: 'wpa001', minutes: 1 },
  { name: 'vuthy seng', reference: undefined, minutes: 15 },
  { name: 'Rithy Sok', reference: undefined, minutes: 19 },
  { name: 'Lina', reference: undefined, minutes: 4 },
];

function table({ students, unmatched }: AttendanceResponse) {
  const print = (cells: string[]) =>
    console.log(
      '  ' +
        cells.map((cell, i) => cell.padEnd([13, 11, 13, 11, 11][i])).join(''),
    );
  print(['Student', 'Reference', 'Joined as', 'Automatic', 'Status']);
  for (const s of students) {
    print([
      s.name,
      s.studentReference ?? '—',
      s.joinedAs ?? '—',
      s.automaticStatus,
      s.status + (s.correction ? ' (corrected)' : ''),
    ]);
  }
  const names = unmatched.map((guest) => guest.displayName).join(', ');
  console.log(`  Joined, but not on the list: ${names || 'nobody'}`);
}

runDemo(1, async ({ prisma, demo, scopeIds, browser }) => {
  const teacher = browser();

  step('1. Teacher signs in, and creates and starts a class');
  must(
    await teacher.call('POST', '/auth/login', {
      username: demo.username,
      password: demo.password,
    }),
  );
  const { id, joinCode } = must<ClassroomRecord>(
    await teacher.call('POST', '/sessions', {
      title: 'Web Programming Group A',
      capacity: 60,
      scopeId: scopeIds[0],
      policyProfileId: null,
      admissionMode: 'MANUAL',
    }),
  );
  must(await teacher.call('POST', `/sessions/${id}/start`));
  const openedAt = new Date(Date.now() - 30 * MINUTE);
  await prisma.classroomSession.update({ where: { id }, data: { openedAt } });
  console.log('  class is open; its start is moved back 30 minutes');

  const attendance = `/sessions/${id}/attendance`;
  const list = async () =>
    must<AttendanceResponse>(await teacher.call('GET', attendance));
  const student = async (name: string) =>
    `${attendance}/${(await list()).students.find((s) => s.name === name)!.rosterEntryId}`;

  step('2. Teacher imports the expected students from a CSV file');
  const form = new FormData();
  form.set('mode', 'ADD');
  form.set('file', new Blob([ROSTER]), 'roster.csv');
  const imported = must<{ added: number; invalid: number }>(
    await teacher.call('POST', `/sessions/${id}/roster/import`, form),
  );
  console.log(`  ${imported.added} added, ${imported.invalid} invalid row`);
  table(await list());

  step('3. Four guests ask to join, and the teacher lets them in');
  for (const guest of GUESTS) {
    const { participantId } = must<JoinResponse>(
      await browser().call('POST', '/sessions/join', {
        code: joinCode,
        displayName: guest.name,
        studentReference: guest.reference,
      }),
    );
    await prisma.participant.update({
      where: { id: participantId },
      data: {
        requestedAt: new Date(openedAt.getTime() + guest.minutes * MINUTE),
      },
    });
    must(
      await teacher.call(
        'POST',
        `/sessions/${id}/participants/${participantId}/actions`,
        { action: 'APPROVE' },
      ),
    );
    console.log(
      `  ${guest.name.padEnd(11)} asked ${guest.minutes}:00 after the start` +
        (guest.reference ? `, with reference ${guest.reference}` : ''),
    );
  }

  step('4. Matched by reference or name; exactly 15:00 is Present');
  const matched = await list();
  table(matched);

  step('5. Teacher matches Lina to Kanha Prak');
  must(
    await teacher.call('POST', `${await student('Kanha Prak')}/match`, {
      participantId: matched.unmatched[0].participantId,
    }),
  );
  table(await list());

  step('6. Attendance is finalised only after the class has ended');
  show('finalise now:', await teacher.call('POST', `${attendance}/finalise`));
  const ended = must<ClassroomRecord>(
    await teacher.call('POST', `/sessions/${id}/end`),
  );
  console.log(`  teacher ends the class -> ${ended.classroomState}`);
  table(
    must<AttendanceResponse>(
      await teacher.call('POST', `${attendance}/finalise`),
    ),
  );

  step('7. Teacher corrects Rithy; the automatic result is kept');
  const rithy = `${await student('Rithy Sok')}/correction`;
  show(
    'with a reason that is too short:',
    await teacher.call('PUT', rithy, { status: 'PRESENT', reason: 'late' }),
  );
  show(
    'with a reason:',
    await teacher.call('PUT', rithy, {
      status: 'PRESENT',
      reason: 'Was in the room; the Wi-Fi was down',
    }),
  );
  table(await list());

  step('8. The expected list is locked');
  show(
    'add a student:',
    await teacher.call('POST', `/sessions/${id}/roster`, { name: 'New' }),
  );

  step('9. Audit events');
  const events = await prisma.auditEvent.findMany({
    where: { classroomSessionId: id },
    orderBy: { occurredAt: 'asc' },
  });
  for (const event of events) console.log(`  ${event.action}`);
});
