import Fastify from 'fastify';
import cookie from '@fastify/cookie';
import cors from '@fastify/cors';
import { ZodError } from 'zod';
import { env } from './env.js';
import { HttpError } from './db.js';
import { apiRoutes } from './routes/api.js';
import { webhookRoutes } from './routes/webhooks.js';
import { attachRealtime, broadcastBets } from './realtime.js';
import { expireBets } from './services/duels.js';

const app = Fastify({ logger: true });
await app.register(cors, { origin: env.webOrigin, credentials: true });
await app.register(cookie);
app.setErrorHandler((err, _req, reply) => {
  if (err instanceof HttpError) return reply.code(err.status).send({ error: err.code, message: err.message, ...err.extra });
  if (err instanceof ZodError) return reply.code(400).send({ error: 'bad_request', issues: err.issues });
  app.log.error(err); return reply.code(500).send({ error: 'internal' });
});
await app.register(apiRoutes, { prefix: '/api' });
await app.register(webhookRoutes, { prefix: '/api' });

await app.listen({ port: env.port, host: '0.0.0.0' });
attachRealtime(app.server);
setInterval(() => expireBets().then((n) => { if (n) void broadcastBets(); }).catch((err) => app.log.error(err)), 60_000);
