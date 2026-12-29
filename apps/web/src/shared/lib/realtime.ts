import { io, type Socket } from 'socket.io-client';
import type { RealtimeEvents, RealtimeHandshake } from '@classroomcast/shared';
import { apiUrl } from '../config/env';

export function connectRealtime(
  scope: RealtimeHandshake,
  handlers: Partial<RealtimeEvents> = {},
) {
  if (!apiUrl) return;
  const url = new URL(apiUrl, window.location.origin);
  const socket: Socket<RealtimeEvents> = io(url.origin, {
    path: url.pathname.replace(/\/+$/, '') + '/sessions/socket.io',
    auth: scope,
    withCredentials: true,
    transports: ['websocket'],
    forceNew: true,
    autoConnect: false,
  });
  if (handlers['session:expired'])
    socket.on('session:expired', handlers['session:expired']);
  if (handlers['session:ready'])
    socket.on('session:ready', handlers['session:ready']);
  if (handlers['admission:approved'])
    socket.on('admission:approved', handlers['admission:approved']);
  if (handlers['admission:rejected'])
    socket.on('admission:rejected', handlers['admission:rejected']);
  if (handlers['admission:requested'])
    socket.on('admission:requested', handlers['admission:requested']);
  if (handlers['broadcast:state'])
    socket.on('broadcast:state', handlers['broadcast:state']);
  if (handlers['policy:probe-requested'])
    socket.on('policy:probe-requested', handlers['policy:probe-requested']);
  if (handlers['attendance:changed'])
    socket.on('attendance:changed', handlers['attendance:changed']);
  socket.connect();
  return () => {
    socket.removeAllListeners();
    socket.disconnect();
  };
}
