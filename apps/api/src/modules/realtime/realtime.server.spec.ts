import type { BroadcastStateNotice } from '@classroomcast/shared';
import { RealtimeServer } from './realtime.server';

describe('broadcast realtime notices', () => {
  const notice: BroadcastStateNotice = {
    classroomSessionId: 'class-1',
    broadcastId: 'broadcast-1',
    state: 'PAUSED',
    publicationVersion: 2,
    occurredAt: '2026-12-26T00:00:00.000Z',
  };

  it('sends only the allowlisted notice to admitted guests and the authorized owner', async () => {
    const ownerEmit = jest.fn();
    const emitToGuests = jest.fn();
    const owner = {
      data: {
        scope: { kind: 'staff' },
        sessionId: 'session',
        subjectId: 'teacher',
        expiresAt: Date.now() + 60000,
      },
      connected: true,
      rooms: new Set(['teacher:class-1']),
      emit: ownerEmit,
      disconnect: jest.fn(),
      join: jest.fn(),
    };
    const findFirst = jest
      .fn()
      .mockResolvedValue({ user: { classroomSessions: [{ id: 'class-1' }] } });
    const server = new RealtimeServer(
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      { authSession: { findFirst } } as never,
    );
    const to = jest.fn().mockReturnValue({ emit: emitToGuests });
    Object.assign(server, {
      io: {
        to,
        sockets: {
          adapter: {
            rooms: new Map([['teacher:class-1', new Set(['owner'])]]),
          },
          sockets: new Map([['owner', owner]]),
        },
      },
    });
    await server.notifyBroadcastState({
      ...notice,
      secret: 'do not send',
    } as BroadcastStateNotice);
    expect(to).toHaveBeenCalledWith('classroom:class-1');
    expect(emitToGuests).toHaveBeenCalledWith('broadcast:state', notice);
    expect(ownerEmit).toHaveBeenCalledWith('broadcast:state', notice);
    const calls = findFirst.mock.calls as unknown as [
      { where: { id: string; userId: string; revokedAt: null } },
    ][];
    const query = calls[0][0];
    expect(query.where).toMatchObject({
      id: 'session',
      userId: 'teacher',
      revokedAt: null,
    });
  });

  it('does not deliver to an expired staff session', async () => {
    const owner = {
      data: {
        scope: { kind: 'staff' },
        sessionId: 'session',
        subjectId: 'teacher',
        expiresAt: Date.now() - 1,
      },
      connected: true,
      rooms: new Set(['teacher:class-1']),
      emit: jest.fn(),
      disconnect: jest.fn(function (this: { connected: boolean }) {
        this.connected = false;
      }),
    };
    const findFirst = jest.fn();
    const server = new RealtimeServer(
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      { authSession: { findFirst } } as never,
    );
    Object.assign(server, {
      io: {
        to: jest.fn().mockReturnValue({ emit: jest.fn() }),
        sockets: {
          adapter: {
            rooms: new Map([['teacher:class-1', new Set(['owner'])]]),
          },
          sockets: new Map([['owner', owner]]),
        },
      },
    });
    await server.notifyBroadcastState(notice);
    expect(owner.emit).not.toHaveBeenCalled();
    expect(owner.disconnect).toHaveBeenCalledWith(true);
    expect(findFirst).not.toHaveBeenCalled();
  });
});

describe('affected-client probe requests (T16.82)', () => {
  function guest(subjectId: string, kind = 'guest', connected = true) {
    return {
      data: { scope: { kind, classroomId: 'class-1' }, subjectId },
      connected,
      emit: jest.fn(),
    };
  }

  function serverWith(peers: Record<string, ReturnType<typeof guest>>) {
    const server = new RealtimeServer(
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    );
    Object.assign(server, {
      io: {
        sockets: {
          adapter: {
            rooms: new Map([
              ['classroom:class-1', new Set(Object.keys(peers))],
              ['teacher:class-1', new Set(['teacher'])],
            ]),
          },
          sockets: new Map(Object.entries(peers)),
        },
      },
    });
    return server;
  }

  it('lists each connected guest once', () => {
    const server = serverWith({
      a1: guest('student-a'),
      a2: guest('student-a'),
      b: guest('student-b'),
      gone: guest('student-c', 'guest', false),
    });
    expect(server.connectedAdmittedParticipants('class-1').sort()).toEqual([
      'student-a',
      'student-b',
    ]);
    expect(server.connectedAdmittedParticipants('class-2')).toEqual([]);
  });

  it('sends the notice only to the selected participants, on every socket they have', () => {
    const peers = {
      a1: guest('student-a'),
      a2: guest('student-a'),
      b: guest('student-b'),
      staff: guest('student-b', 'staff'),
    };
    const server = serverWith(peers);
    const notice = {
      classroomSessionId: 'class-1',
      roundId: 'round-1',
      expiresAt: '2026-12-28T10:02:00.000Z',
    };
    server.requestPolicyProbe(['student-a'], {
      ...notice,
      domain: 'example.com',
    } as typeof notice);
    expect(peers.a1.emit).toHaveBeenCalledWith(
      'policy:probe-requested',
      notice,
    );
    expect(peers.a2.emit).toHaveBeenCalledWith(
      'policy:probe-requested',
      notice,
    );
    expect(peers.b.emit).not.toHaveBeenCalled();
    expect(peers.staff.emit).not.toHaveBeenCalled();
  });
});

describe('attendance realtime notices', () => {
  it('delivers the class ID to both owner tabs and filters other sessions', async () => {
    const socket = (
      kind: string,
      sessionId: string,
      expiresAt = Date.now() + 60000,
    ) => ({
      connected: true,
      data: { scope: { kind }, sessionId, expiresAt },
      emit: jest.fn(),
    });
    const peers = [
      socket('staff', 'owner'),
      socket('staff', 'owner'),
      socket('staff', 'other'),
      socket('staff', 'owner', 0),
      socket('guest', 'owner'),
      socket('pending', 'owner'),
    ];
    const findMany = jest.fn().mockResolvedValue([{ id: 'owner' }]);
    const server = new RealtimeServer(
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      { authSession: { findMany } } as never,
    );
    Object.assign(server, {
      io: { sockets: { sockets: new Map(peers.entries()) } },
    });
    await server.notifyAttendance('class-1');
    expect(findMany.mock.calls[0]).toMatchObject([
      {
        where: {
          revokedAt: null,
          user: {
            accountStatus: 'ACTIVE',
            classroomSessions: { some: { id: 'class-1' } },
            roleAssignments: {
              some: {
                revokedAt: null,
                role: { code: 'TCH', status: 'ACTIVE' },
              },
            },
          },
        },
      },
    ]);
    for (const peer of peers.slice(0, 2))
      expect(peer.emit).toHaveBeenCalledWith('attendance:changed', {
        classroomSessionId: 'class-1',
      });
    for (const peer of peers.slice(2)) expect(peer.emit).not.toHaveBeenCalled();
  });
});
