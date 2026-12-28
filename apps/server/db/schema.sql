-- Aguro Games — schema consolidado (PostgreSQL 15+). Idempotente: se puede re-ejecutar.
CREATE EXTENSION IF NOT EXISTS pgcrypto;

DO $$ BEGIN
  CREATE TYPE rarity AS ENUM ('common','uncommon','rare','epic','legendary','mythic');
  CREATE TYPE duel_mode AS ENUM ('casual','bet');
  CREATE TYPE duel_status AS ENUM ('pending_confirm','active','settled','cancelled');
  CREATE TYPE bet_status AS ENUM ('open','matched','cancelled','expired');
  CREATE TYPE sub_tier AS ENUM ('pass','pass_plus');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- ───────── Usuarios y sesiones ─────────
CREATE TABLE IF NOT EXISTS users (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  discord_id       text NOT NULL UNIQUE,
  username         text NOT NULL,
  avatar_url       text,
  packs            int  NOT NULL DEFAULT 0 CHECK (packs >= 0),
  packs_anchor     timestamptz NOT NULL DEFAULT now(),   -- ancla del reloj de recarga (autoritativo)
  legendary_packs  int  NOT NULL DEFAULT 0 CHECK (legendary_packs >= 0),  -- sobres legendarios: no se recargan, se obtienen por premios
  casual_completed int  NOT NULL DEFAULT 0 CHECK (casual_completed >= 0),
  silver_trophies  int  NOT NULL DEFAULT 0 CHECK (silver_trophies >= 0),
  gold_trophies    int  NOT NULL DEFAULT 0 CHECK (gold_trophies >= 0),
  profile_bg       text,                                  -- cosmético equipado
  tazo_frame       text,                                  -- cosmético equipado
  created_at       timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash text PRIMARY KEY,                            -- sha256(token); el token vive solo en la cookie HttpOnly
  user_id    uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at timestamptz NOT NULL
);
CREATE INDEX IF NOT EXISTS sessions_user_idx ON sessions(user_id);

-- Libro de sobres: toda variación de `users.packs` deja una fila. (user,reason,ref) UNIQUE => idempotencia.
CREATE TABLE IF NOT EXISTS pack_ledger (
  id         bigserial PRIMARY KEY,
  user_id    uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  delta      int  NOT NULL CHECK (delta <> 0),
  reason     text NOT NULL,          -- welcome | ad | purchase | pass_reward | open
  ref        text NOT NULL,          -- discord_id | ad_intent_id | order_id | tier | idempotency key
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, reason, ref)
);

-- Demo de invitado: 1 sobre por guest_id firmado en cookie.
CREATE TABLE IF NOT EXISTS guest_demos (
  guest_id  text PRIMARY KEY,
  opened_at timestamptz NOT NULL DEFAULT now()
);

-- ───────── Catálogo e inventario ─────────
CREATE TABLE IF NOT EXISTS tazo_defs (
  id        text PRIMARY KEY,
  name      text NOT NULL,
  series    text NOT NULL,
  rarity    rarity NOT NULL,
  weight    int  NOT NULL DEFAULT 1 CHECK (weight >= 0),  -- peso dentro de su rareza (0 = retirado: no sale en sobres pero lo conservan quienes ya lo tienen)
  image_url text NOT NULL,                                -- imagen del tazo (local o remota)
  meta      jsonb NOT NULL DEFAULT '{}'                   -- info extra del personaje (kanji, favoritos, bio, apariciones, fuente)
);
ALTER TABLE tazo_defs ADD COLUMN IF NOT EXISTS meta jsonb NOT NULL DEFAULT '{}';
DO $$ BEGIN
  ALTER TABLE tazo_defs DROP CONSTRAINT IF EXISTS tazo_defs_weight_check;
  ALTER TABLE tazo_defs ADD CONSTRAINT tazo_defs_weight_nonneg CHECK (weight >= 0);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
CREATE INDEX IF NOT EXISTS tazo_defs_rarity_idx ON tazo_defs(rarity);

CREATE TABLE IF NOT EXISTS tazos (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id       uuid NOT NULL REFERENCES users(id),
  def_id         text NOT NULL REFERENCES tazo_defs(id),
  is_main        boolean NOT NULL DEFAULT false,
  locked_in_duel uuid,                                    -- id de la apuesta/duelo que lo retiene (NULL = libre)
  obtained_at    timestamptz NOT NULL DEFAULT now(),
  CHECK (NOT (is_main AND locked_in_duel IS NOT NULL))    -- el principal jamás se apuesta
);
CREATE INDEX IF NOT EXISTS tazos_owner_idx ON tazos(owner_id);
CREATE UNIQUE INDEX IF NOT EXISTS tazos_one_main_per_user ON tazos(owner_id) WHERE is_main;

CREATE TABLE IF NOT EXISTS pack_opens (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id         uuid NOT NULL REFERENCES users(id),
  idempotency_key text NOT NULL,
  opened_at       timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, idempotency_key)                       -- doble click / retry no gasta dos sobres
);
CREATE TABLE IF NOT EXISTS pack_drops (
  pack_open_id uuid NOT NULL REFERENCES pack_opens(id) ON DELETE CASCADE,
  slot         smallint NOT NULL,
  tazo_id      uuid NOT NULL REFERENCES tazos(id),
  rarity       rarity NOT NULL,
  PRIMARY KEY (pack_open_id, slot)
);
ALTER TABLE users ADD COLUMN IF NOT EXISTS legendary_packs int NOT NULL DEFAULT 0 CHECK (legendary_packs >= 0);
ALTER TABLE pack_opens ADD COLUMN IF NOT EXISTS kind text NOT NULL DEFAULT 'normal' CHECK (kind IN ('normal','legendary'));
CREATE INDEX IF NOT EXISTS pack_drops_feed_idx ON pack_drops(rarity, pack_open_id) WHERE rarity IN ('epic','legendary','mythic');

-- ───────── Apuestas, duelos ─────────
CREATE TABLE IF NOT EXISTS bets (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  creator_id       uuid NOT NULL REFERENCES users(id),
  tazo_id          uuid NOT NULL REFERENCES tazos(id),
  rarity           rarity NOT NULL,
  status           bet_status NOT NULL DEFAULT 'open',
  acceptor_id      uuid REFERENCES users(id),
  acceptor_tazo_id uuid REFERENCES tazos(id),
  created_at       timestamptz NOT NULL DEFAULT now(),
  expires_at       timestamptz NOT NULL,
  CHECK (acceptor_id IS NULL OR acceptor_id <> creator_id)
);
CREATE UNIQUE INDEX IF NOT EXISTS bets_one_open_per_tazo ON bets(tazo_id) WHERE status IN ('open','matched');
CREATE INDEX IF NOT EXISTS bets_board_idx ON bets(rarity, created_at DESC) WHERE status = 'open';

CREATE TABLE IF NOT EXISTS duels (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  mode          duel_mode NOT NULL,
  status        duel_status NOT NULL,
  bet_id        uuid UNIQUE REFERENCES bets(id),
  p1_id         uuid NOT NULL REFERENCES users(id),
  p2_id         uuid NOT NULL REFERENCES users(id),
  p1_tazo_id    uuid REFERENCES tazos(id),
  p2_tazo_id    uuid REFERENCES tazos(id),
  p1_confirmed  boolean NOT NULL DEFAULT false,
  p2_confirmed  boolean NOT NULL DEFAULT false,
  p1_score      int NOT NULL DEFAULT 0,
  p2_score      int NOT NULL DEFAULT 0,
  winner_id     uuid REFERENCES users(id),
  end_reason    text,                                      -- score | forfeit | disconnect | timeout | declined
  valid         boolean NOT NULL DEFAULT false,            -- cuenta para el desbloqueo de apuestas
  created_at    timestamptz NOT NULL DEFAULT now(),
  settled_at    timestamptz,
  CHECK (p1_id <> p2_id),
  CHECK (mode = 'casual' OR (bet_id IS NOT NULL AND p1_tazo_id IS NOT NULL AND p2_tazo_id IS NOT NULL)),
  CHECK (status <> 'settled' OR winner_id IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS duels_p1_idx ON duels(p1_id, created_at DESC);
CREATE INDEX IF NOT EXISTS duels_p2_idx ON duels(p2_id, created_at DESC);

-- Auditoría/replay: cada tirada con su seed e input validado.
CREATE TABLE IF NOT EXISTS duel_throws (
  duel_id   uuid NOT NULL REFERENCES duels(id) ON DELETE CASCADE,
  seq       int  NOT NULL,
  player_id uuid NOT NULL REFERENCES users(id),
  seed      bigint NOT NULL,
  input     jsonb NOT NULL,
  auto      boolean NOT NULL DEFAULT false,
  face_up   smallint NOT NULL CHECK (face_up BETWEEN 0 AND 5),
  points    smallint NOT NULL,
  PRIMARY KEY (duel_id, seq)
);

-- Anti-farm por pareja (user_lo < user_hi para tener una sola fila por par).
CREATE TABLE IF NOT EXISTS pair_cooldowns (
  user_lo        uuid NOT NULL REFERENCES users(id),
  user_hi        uuid NOT NULL REFERENCES users(id),
  window_duels   int  NOT NULL DEFAULT 0,
  cooldown_until timestamptz,
  PRIMARY KEY (user_lo, user_hi),
  CHECK (user_lo < user_hi)
);

CREATE TABLE IF NOT EXISTS daily_bet_usage (
  user_id uuid NOT NULL REFERENCES users(id),
  day     date NOT NULL,
  used    int NOT NULL DEFAULT 0 CHECK (used >= 0),
  bonus   int NOT NULL DEFAULT 0 CHECK (bonus >= 0),
  PRIMARY KEY (user_id, day)
);

-- Ranking semanal (denormalizado; se escribe en la misma tx de resolución).
CREATE TABLE IF NOT EXISTS weekly_stats (
  user_id    uuid NOT NULL REFERENCES users(id),
  week_start date NOT NULL,
  gold_wins  int NOT NULL DEFAULT 0,
  silver_wins int NOT NULL DEFAULT 0,
  PRIMARY KEY (user_id, week_start)
);
CREATE INDEX IF NOT EXISTS weekly_gold_idx   ON weekly_stats(week_start, gold_wins DESC);
CREATE INDEX IF NOT EXISTS weekly_silver_idx ON weekly_stats(week_start, silver_wins DESC);

-- ───────── Anuncios recompensados ─────────
CREATE TABLE IF NOT EXISTS ad_intents (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     uuid NOT NULL REFERENCES users(id),
  purpose     text NOT NULL CHECK (purpose IN ('pack','bet_slot')),
  nonce       text NOT NULL,
  status      text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','granted','expired')),
  created_at  timestamptz NOT NULL DEFAULT now(),
  expires_at  timestamptz NOT NULL,
  granted_at  timestamptz
);
CREATE INDEX IF NOT EXISTS ad_intents_user_day ON ad_intents(user_id, created_at);
CREATE TABLE IF NOT EXISTS ad_receipts (                  -- anti-replay del callback del proveedor
  provider       text NOT NULL,
  transaction_id text NOT NULL,
  intent_id      uuid NOT NULL REFERENCES ad_intents(id),
  PRIMARY KEY (provider, transaction_id)
);

-- ───────── Tienda, pagos, suscripción ─────────
CREATE TABLE IF NOT EXISTS store_items (
  id          text PRIMARY KEY,
  kind        text NOT NULL CHECK (kind IN ('tazo_frame','profile_bg','pack_bundle','subscription')),
  name        text NOT NULL,
  price_cents int  NOT NULL CHECK (price_cents >= 0),
  payload     jsonb NOT NULL DEFAULT '{}'                  -- p.ej. {"packs":5} o {"tier":"pass"}
);
CREATE TABLE IF NOT EXISTS orders (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id       uuid NOT NULL REFERENCES users(id),
  item_id       text NOT NULL REFERENCES store_items(id),
  provider      text NOT NULL,
  provider_ref  text NOT NULL,
  status        text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','paid','refunded')),
  created_at    timestamptz NOT NULL DEFAULT now(),
  UNIQUE (provider, provider_ref)
);
-- Cosméticos: compra individual, una sola vez por usuario.
CREATE TABLE IF NOT EXISTS user_cosmetics (
  user_id uuid NOT NULL REFERENCES users(id),
  item_id text NOT NULL REFERENCES store_items(id),
  order_id uuid REFERENCES orders(id),
  PRIMARY KEY (user_id, item_id)
);
CREATE TABLE IF NOT EXISTS subscriptions (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id            uuid NOT NULL REFERENCES users(id),
  tier               sub_tier NOT NULL,
  provider           text NOT NULL,
  provider_sub_id    text NOT NULL,
  status             text NOT NULL CHECK (status IN ('active','past_due','canceled')),
  current_period_end timestamptz NOT NULL,
  UNIQUE (provider, provider_sub_id)
);
CREATE INDEX IF NOT EXISTS subscriptions_user_idx ON subscriptions(user_id) WHERE status = 'active';

-- Idempotencia de webhooks: el evento se registra en la MISMA tx que aplica sus efectos.
CREATE TABLE IF NOT EXISTS webhook_events (
  provider     text NOT NULL,
  event_id     text NOT NULL,
  type         text NOT NULL,
  received_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (provider, event_id)
);

-- ───────── Pase de Batalla ─────────
CREATE TABLE IF NOT EXISTS seasons (
  id        serial PRIMARY KEY,
  name      text NOT NULL,
  starts_at timestamptz NOT NULL,
  ends_at   timestamptz NOT NULL CHECK (ends_at > starts_at)
);
CREATE TABLE IF NOT EXISTS pass_tiers (
  season_id   int NOT NULL REFERENCES seasons(id),
  tier_no     int NOT NULL CHECK (tier_no > 0),
  track       text NOT NULL CHECK (track IN ('free','premium')),
  wins_needed int NOT NULL CHECK (wins_needed > 0),
  reward_type text NOT NULL CHECK (reward_type IN ('packs','tazo','cosmetic')),
  reward_ref  text NOT NULL,                               -- cantidad, def_id o item_id
  PRIMARY KEY (season_id, tier_no, track)
);
CREATE TABLE IF NOT EXISTS season_wins (
  user_id   uuid NOT NULL REFERENCES users(id),
  season_id int  NOT NULL REFERENCES seasons(id),
  wins      int  NOT NULL DEFAULT 0 CHECK (wins >= 0),
  PRIMARY KEY (user_id, season_id)
);
CREATE TABLE IF NOT EXISTS pass_claims (                   -- UNIQUE => un reclamo por hito/track, retroactivo e idempotente
  user_id   uuid NOT NULL REFERENCES users(id),
  season_id int  NOT NULL,
  tier_no   int  NOT NULL,
  track     text NOT NULL,
  claimed_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, season_id, tier_no, track),
  FOREIGN KEY (season_id, tier_no, track) REFERENCES pass_tiers(season_id, tier_no, track)
);

-- ───────── Torre elegida por cada usuario (los 5 tazos que ve y golpea el rival) y loadout congelado por duelo ─────────
CREATE TABLE IF NOT EXISTS user_tower (
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  slot    smallint NOT NULL CHECK (slot BETWEEN 0 AND 4),
  tazo_id uuid NOT NULL REFERENCES tazos(id) ON DELETE CASCADE,
  PRIMARY KEY (user_id, slot),
  UNIQUE (tazo_id)
);
ALTER TABLE duels ADD COLUMN IF NOT EXISTS p1_loadout jsonb;   -- {slammer, tower[5]} tal como lo ven ambos; se congela al abrir la sala
ALTER TABLE duels ADD COLUMN IF NOT EXISTS p2_loadout jsonb;
