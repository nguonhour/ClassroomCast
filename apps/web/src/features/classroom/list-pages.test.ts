import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { staffApiFetch } from '@/shared/lib/api-client';
import { listClassroomsApi } from './classroom-api';
import { listParticipantsApi } from './participant-api';

vi.mock('@/shared/lib/api-client', () => ({ staffApiFetch: vi.fn() }));
const fetchMock = vi.mocked(staffApiFetch);

/** Answers each path once, and fails on any other request. */
function serve(pages: Record<string, unknown>) {
  fetchMock.mockImplementation((path) => {
    const body = pages[String(path)];
    delete pages[String(path)];
    return Promise.resolve(
      body
        ? new Response(JSON.stringify(body))
        : new Response('{}', { status: 500 }),
    );
  });
}

beforeEach(() => fetchMock.mockReset());
afterEach(() => vi.clearAllMocks());

it('loads the classes of every page (T21.03)', async () => {
  serve({
    '/sessions': { sessions: [{ id: 'a' }, { id: 'b' }], nextCursor: 'b' },
    '/sessions?cursor=b': { sessions: [{ id: 'c' }], nextCursor: null },
  });
  expect(await listClassroomsApi()).toEqual({
    status: 'ok',
    classrooms: [{ id: 'a' }, { id: 'b' }, { id: 'c' }],
  });
});

it('loads the participants of every page, each once (T21.03)', async () => {
  serve({
    '/sessions/x/participants': {
      participants: [{ participantId: 'a' }, { participantId: 'b' }],
      nextCursor: 'b',
    },
    '/sessions/x/participants?cursor=b': {
      participants: [{ participantId: 'a' }, { participantId: 'c' }],
      nextCursor: null,
    },
  });
  expect(await listParticipantsApi('x')).toEqual({
    status: 'ok',
    participants: [
      { participantId: 'a' },
      { participantId: 'b' },
      { participantId: 'c' },
    ],
  });
});

it('reports an error and not a partial list when a later page fails', async () => {
  serve({
    '/sessions': { sessions: [{ id: 'a' }], nextCursor: 'a' },
    '/sessions/x/participants': {
      participants: [{ participantId: 'a' }],
      nextCursor: 'a',
    },
  });
  expect(await listClassroomsApi()).toEqual({ status: 'error' });
  expect(await listParticipantsApi('x')).toEqual({ status: 'error' });
});
