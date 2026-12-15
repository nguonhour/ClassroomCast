import { io, type Socket } from 'socket.io-client';
import type { RealtimeEvents, RealtimeHandshake } from '@classroomcast/shared';
import { apiUrl } from '../config/env';

export function connectRealtime(
  scope: RealtimeHandshake,
  onExpired?: () => void,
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
  if (onExpired) socket.on('session:expired', onExpired);
  socket.connect();
  return () => {
    socket.removeAllListeners();
    socket.disconnect();
  };
}
