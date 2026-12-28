// Participant management demo (T16.01–T16.05), driven over HTTP against a
// running API, the way the teacher's and students' browsers would use it.
//
//   1. Start the services and the API:
//        docker compose --env-file infrastructure/docker/.env \
//          -f infrastructure/docker/docker-compose.yml up -d
//        pnpm --filter @classroomcast/api dev
//   2. In another terminal:
//        pnpm --filter @classroomcast/api demo:participants
//      Add `-- --keep` to leave the demo data in the database afterwards.
//
// The script makes a throwaway teacher (random password, never printed), two
// test network scopes and their grants, and removes all of it, with the
// classes it created, when it finishes. Development databases only.

import type {
  ClassroomRecord,
  JoinResponse,
  ParticipantListResponse,
  ParticipantSummary,
} from '@classroomcast/shared';
import {
  must,
  runDemo,
  show,
  step,
  type Browser,
  type Json,
} from './demo-support';

function table(rows: ParticipantSummary[]) {
  const time = (value: string | null) => (value ? value.slice(11, 19) : '—');
  const line = (cells: string[], widths: number[]) =>
    '  ' + cells.map((cell, i) => cell.padEnd(widths[i])).join('');
  const widths = [10, 11, 14, 11, 10, 10, 12];
  console.log(
    line(
      [
        'Name',
        'Admission',
        'Connection',
        'Requested',
        'Removed',
        'Blocked',
        'Video access',
      ],
      widths,
    ),
  );
  for (const row of rows) {
    console.log(
      line(
        [
          row.displayName ?? '—',
          row.admissionState,
          row.connectionState,
          time(row.requestedAt),
          time(row.removedAt),
          time(row.blockedAt),
          row.mediaAccess ?? '—',
        ],
        widths,
      ),
    );
  }
}

runDemo(2, async ({ prisma, demo, scopeIds, browser }) => {
  const teacher = browser();

  step('1. Teacher signs in');
  const me = must<{ fullName: string }>(
    await teacher.call('POST', '/auth/login', {
      username: demo.username,
      password: demo.password,
    }),
  );
  console.log(`  signed in as ${me.fullName}`);

  const newClass = async (title: string, scopeId: string) => {
    const created = must<ClassroomRecord>(
      await teacher.call('POST', '/sessions', {
        title,
        capacity: 60,
        scopeId,
        policyProfileId: null,
        admissionMode: 'MANUAL',
      }),
    );
    const opened = must<ClassroomRecord>(
      await teacher.call('POST', `/sessions/${created.id}/start`),
    );
    return {
      id: created.id,
      code: created.joinCode,
      state: opened.classroomState,
    };
  };

  step("2. Teacher creates and starts 'Web Programming Group A'");
  const group = await newClass('Web Programming Group A', scopeIds[0]);
  console.log(`  class is ${group.state}, join code ${group.code}`);

  step('3. Four students join from their own browsers');
  const names = ['Bopha', 'Chanthy', 'Mony', 'Dara'] as const;
  type Name = (typeof names)[number];
  const students = {} as Record<Name, Browser>;
  const ids = {} as Record<Name, string>;
  for (const name of names) {
    students[name] = browser();
    const joined = must<JoinResponse>(
      await students[name].call('POST', '/sessions/join', {
        code: group.code,
        displayName: name,
      }),
    );
    ids[name] = joined.participantId;
    console.log(`  ${name.padEnd(8)} -> ${joined.admissionState}`);
  }

  const act = (name: Name, body: Json) =>
    teacher.call(
      'POST',
      `/sessions/${group.id}/participants/${ids[name]}/actions`,
      body,
    );
  const list = async () =>
    must<ParticipantListResponse>(
      await teacher.call('GET', `/sessions/${group.id}/participants`),
    ).participants;

  step('4. Teacher lets in Bopha, Chanthy and Mony, and declines Dara');
  for (const name of ['Bopha', 'Chanthy', 'Mony'] as const) {
    const decided = must<Json>(await act(name, { action: 'APPROVE' }));
    console.log(`  ${name.padEnd(8)} -> ${String(decided.admissionState)}`);
  }
  const declined = must<Json>(await act('Dara', { action: 'REJECT' }));
  console.log(`  ${'Dara'.padEnd(8)} -> ${String(declined.admissionState)}`);
  must(
    await students.Mony.call(
      'POST',
      `/sessions/${group.id}/participant-session`,
    ),
  );
  console.log(
    '  Mony opens the lesson: her browser now holds a student session',
  );

  step('5. GET /sessions/:id/participants (T16.01)');
  table(await list());
  show(
    'someone who is not signed in asks for the list:',
    await browser().call('GET', `/sessions/${group.id}/participants`),
  );

  step('6. GET /sessions/:id/participants/:pid (T16.02)');
  show(
    'Mony:',
    await teacher.call('GET', `/sessions/${group.id}/participants/${ids.Mony}`),
  );

  step('7. REMOVE Chanthy (T16.03): LiveKit is asked to disconnect her');
  const remove = { action: 'REMOVE', operationId: 'demo-remove-chanthy' };
  show(
    'REMOVE with operationId "demo-remove-chanthy":',
    await act('Chanthy', remove),
  );
  show(
    'the screen retries the same request: same answer, no second disconnect',
    await act('Chanthy', remove),
  );
  show(
    'teacher clicks Remove again (a new request):',
    await act('Chanthy', { action: 'REMOVE' }),
  );

  step('8. BLOCK (T16.04)');
  show(
    'BLOCK Mony while she is in class:',
    await act('Mony', { action: 'BLOCK' }),
  );
  show(
    'BLOCK Dara, who was declined and never had video:',
    await act('Dara', { action: 'BLOCK' }),
  );
  show(
    'REMOVE Dara (she was never let in):',
    await act('Dara', { action: 'REMOVE' }),
  );

  step("9. The block holds (T16.05): Mony's browser tries to get back in");
  show(
    'asks to join again with the code:',
    await students.Mony.call('POST', '/sessions/join', {
      code: group.code,
      displayName: 'Mony again',
    }),
  );
  show(
    'her old lesson session asks for a video token:',
    await students.Mony.call(
      'POST',
      `/sessions/${group.id}/media-token/subscribe`,
    ),
  );
  show(
    'tries to reopen the lesson session:',
    await students.Mony.call(
      'POST',
      `/sessions/${group.id}/participant-session`,
    ),
  );

  step('10. Removed is not blocked: Chanthy can ask again');
  show(
    'Chanthy asks to join again:',
    await students.Chanthy.call('POST', '/sessions/join', {
      code: group.code,
      displayName: 'Chanthy',
    }),
  );

  step(
    "11. The block is for this class only: Mony's browser joins another class",
  );
  const other = await newClass('Databases Group B', scopeIds[1]);
  show(
    'Mony joins Databases Group B:',
    await students.Mony.call('POST', '/sessions/join', {
      code: other.code,
      displayName: 'Mony',
    }),
  );

  step('12. Final participant list for Web Programming Group A');
  table(await list());

  step('13. What the API recorded (class operations and audit events)');
  const operations = await prisma.classOperation.findMany({
    where: { classroomSessionId: group.id },
    orderBy: { startedAt: 'asc' },
    include: { participant: { select: { displayName: true } } },
  });
  for (const operation of operations) {
    console.log(
      `  ${operation.action.padEnd(19)} ${(operation.participant?.displayName ?? '').padEnd(8)} ` +
        `${operation.progressState.padEnd(10)} ${operation.resultState.padEnd(10)} ` +
        (operation.externalOperationReference ?? ''),
    );
  }
  const audit = await prisma.auditEvent.findMany({
    where: { classroomSessionId: group.id },
    orderBy: { occurredAt: 'asc' },
  });
  for (const event of audit) {
    console.log(`  audit ${event.action.padEnd(19)} ${event.outcome}`);
  }
});
