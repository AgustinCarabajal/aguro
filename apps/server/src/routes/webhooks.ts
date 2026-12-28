import type { FastifyInstance } from 'fastify';
import { normalize, processWebhook, verifySignature } from '../services/webhooks.js';

/** Plugin encapsulado: aquí el body JSON llega como Buffer crudo (necesario para verificar la firma). */
export async function webhookRoutes(app: FastifyInstance) {
  app.addContentTypeParser('application/json', { parseAs: 'buffer' }, (_req, body, done) => done(null, body));
  app.post('/webhooks/:provider', async (req, reply) => {
    const provider = (req.params as { provider: string }).provider;
    const raw = req.body as Buffer;
    verifySignature(provider, raw, req.headers['x-signature'] as string | undefined);
    const result = await processWebhook(provider, normalize(provider, JSON.parse(raw.toString('utf8'))));
    return reply.code(200).send({ received: true, result }); // 200 también en duplicados: el proveedor deja de reintentar
  });
}
