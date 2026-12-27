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
    };
    const findFirst = jest.fn().mockResolvedValue({ id: 'session' });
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
      disconnect: jest.fn(),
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
