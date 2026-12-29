import type { Server as HttpServer } from 'node:http';
import { Server, type Socket } from 'socket.io';
import { CFG, type ClientToServer, type ServerToClient } from '@aguro/shared';
import { env } from './env.js';
import { userFromToken, SESSION_COOKIE } from './services/auth.js';
import { cancelPending, confirmDuel, createCasualDuel, duelParticipants, openBets, tazoById, userTrophies } from './services/duels.js';
import { getRoom } from './duel/room.js';

let io: Server<ClientToServer, ServerToClient>;
const queue: { userId: string; socket: Socket }[] = [];
const pendingTimers = new Map<string, NodeJS.Timeout>();

const cookieOf = (h: string | undefined, name: string) => h?.split(/;\s*/).map((p) => p.split('=') as [string, string]).find(([k]) => k === name)?.[1];

export async function broadcastBets() { io.to('lobby').emit('bets:update', { open: await openBets() }); }

export async function notifyPending(duelId: string) {
  const d = await duelParticipants(duelId);
  const deadline = Date.now() + CFG.bet.confirmWindowMs;
  const [t1, t2] = [await tazoById(d.p1_tazo_id), await tazoById(d.p2_tazo_id)];
  const [u1, u2] = [await userTrophies(d.p1_id), await userTrophies(d.p2_id)];
  io.to(`user:${d.p1_id}`).emit('duel:pending', { duelId, mode: 'bet', deadline, opponent: { name: u2.username, trophies: u2.gold_trophies }, yours: t1, theirs: t2 });
  io.to(`user:${d.p2_id}`).emit('duel:pending', { duelId, mode: 'bet', deadline, opponent: { name: u1.username, trophies: u1.gold_trophies }, yours: t2, theirs: t1 });
  pendingTimers.set(duelId, setTimeout(async () => {
    pendingTimers.delete(duelId);
    if (await cancelPending(duelId, null, 'timeout')) { io.to(`user:${d.p1_id}`).to(`user:${d.p2_id}`).emit('duel:cancelled', { duelId, reason: 'timeout' }); void broadcastBets(); }
  }, CFG.bet.confirmWindowMs));
}

export function attachRealtime(http: HttpServer) {
  io = new Server(http, { cors: { origin: env.webOrigin, credentials: true } });

  io.use(async (socket, next) => { // auth por cookie HttpOnly de sesión
    const u = await userFromToken(cookieOf(socket.handshake.headers.cookie, SESSION_COOKIE));
    if (!u) return next(new Error('unauthorized'));
    socket.data.user = u; next();
  });

  io.on('connection', (socket) => {
    const user = socket.data.user as { id: string };
    socket.join(`user:${user.id}`);

    socket.on('lobby:watch', async () => { socket.join('lobby'); socket.emit('bets:update', { open: await openBets() }); });

    socket.on('casual:queue', async () => {
      if (queue.some((q) => q.userId === user.id)) return;
      const other = queue.findIndex((q) => q.socket.connected && q.userId !== user.id);
      if (other === -1) { queue.push({ userId: user.id, socket }); return; }
      const [m] = queue.splice(other, 1);
      const duelId = await createCasualDuel(m!.userId, user.id);
      io.to(`user:${m!.userId}`).to(`user:${user.id}`).emit('duel:room', { duelId });
    });
    socket.on('casual:leave', () => { const i = queue.findIndex((q) => q.userId === user.id); if (i >= 0) queue.splice(i, 1); });
    socket.on('disconnect', () => { const i = queue.findIndex((q) => q.socket === socket); if (i >= 0) queue.splice(i, 1); });

    socket.on('duel:confirm', async ({ duelId }) => {
      try {
        if ((await confirmDuel(user.id, duelId)) === 'active') {
          clearTimeout(pendingTimers.get(duelId)); pendingTimers.delete(duelId);
          const d = await duelParticipants(duelId);
          io.to(`user:${d.p1_id}`).to(`user:${d.p2_id}`).emit('duel:room', { duelId });
          void broadcastBets();
        }
      } catch (e: any) {
        socket.emit('error:msg', { code: e.code ?? 'confirm_failed', message: e.message });
        if (e.code === 'daily_limit') { await cancelPending(duelId, null, 'daily_limit'); io.to(`user:${user.id}`).emit('duel:cancelled', { duelId, reason: 'daily_limit' }); }
      }
    });
    socket.on('duel:decline', async ({ duelId }) => {
      const d = await duelParticipants(duelId);
      if (!d || ![d.p1_id, d.p2_id].includes(user.id)) return;
      clearTimeout(pendingTimers.get(duelId)); pendingTimers.delete(duelId);
      if (await cancelPending(duelId, user.id, 'declined')) { io.to(`user:${d.p1_id}`).to(`user:${d.p2_id}`).emit('duel:cancelled', { duelId, reason: 'declined' }); void broadcastBets(); }
    });

    socket.on('duel:join', async ({ duelId }, ack) => {
      const room = await getRoom(io, duelId);
      if (!socket.connected) return;
      const side = room?.join(user.id, socket);
      if (!room || side == null) return ack({ ok: false, error: 'room_unavailable' });
      ack({ ok: true, snapshot: await room.snapshot(side) });
    });
    socket.on('duel:preview', async ({ duelId, preview, seq }) => { (await getRoom(io, duelId))?.onPreview(user.id, preview, seq, socket); });
    socket.on('duel:throw', async ({ duelId, seq, input }) => { try { await (await getRoom(io, duelId))?.onThrow(user.id, seq, input, socket); } catch (e) { console.error('[duel:throw]', duelId, e); } });
  });
  return io;
}
