import { io, type Socket } from 'socket.io-client';
import type { ClientToServer, ServerToClient } from '@aguro/shared';
export type AguroSocket = Socket<ServerToClient, ClientToServer>;
let s: AguroSocket | null = null;
/** Un solo socket por pestaña; la cookie HttpOnly de sesión viaja en el handshake. */
export const getSocket = (): AguroSocket => (s ??= io({ withCredentials: true, autoConnect: true }));
