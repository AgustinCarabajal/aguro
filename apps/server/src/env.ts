export const env = {
  port: Number(process.env.PORT ?? 3001),
  webOrigin: process.env.WEB_ORIGIN ?? 'http://localhost:5173',
  secret: process.env.SESSION_SECRET ?? 'dev-secret',
  prod: process.env.NODE_ENV === 'production',
  devLoginEnabled: process.env.DEV_LOGIN_ENABLED === 'true',
  discord: { id: process.env.DISCORD_CLIENT_ID ?? '', secret: process.env.DISCORD_CLIENT_SECRET ?? '', redirect: process.env.DISCORD_REDIRECT_URI ?? 'http://localhost:5173/api/auth/discord/callback' },
  webhookSecrets: { stripe: process.env.PAYMENT_WEBHOOK_SECRET_STRIPE ?? '', mercadopago: process.env.PAYMENT_WEBHOOK_SECRET_MERCADOPAGO ?? '' } as Record<string, string>,
  adSecret: process.env.AD_SSV_SECRET ?? '',
};
