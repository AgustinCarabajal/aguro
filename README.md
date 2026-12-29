# Aguro Games

Tazos/pogs de anime. React + Vite + TS (UI) · **Phaser 3** solo dentro de `<DuelArena />` · Fastify + Socket.IO + PostgreSQL.

```
packages/shared      Dominio PURO (sin I/O): puntaje, desempate 14-14, economía de sobres, caps, cooldowns, rarezas, protocolo WS
apps/server          API REST + WS + simulador de física autoritativo + schema SQL
apps/web             React (HUD, vistas) + arena Phaser aislada en src/arena
tools/build-tazos    Pipeline offline de imágenes circulares 512x512
```

## Arranque
```bash
npm install
createdb aguro && psql aguro -c "create role aguro login password 'aguro'"   # o usar DATABASE_URL
cp .env.example .env
# Para entrar sin Discord en local, deja DEV_LOGIN_ENABLED=true (solo desarrollo).
npm -w @aguro/server run migrate && npm run build:tazos
psql $DATABASE_URL -f apps/server/db/seed.sql -f apps/server/db/seed_store.sql
npm run dev:server & npm run dev:web          # http://localhost:5173   (sandbox de física: /dev/arena)
npm test                                       # unit; con TEST_DATABASE_URL=... corre también integración + E2E por sockets
```

En desarrollo, **Jugador 1** y **Jugador 2** crean sesiones persistentes independientes sin Discord. Usa Jugador 1 en una ventana normal y Jugador 2 en incógnito para probar PvP. Ambas cuentas empiezan con 3 sobres, un inventario propio y las apuestas habilitadas para desarrollo. En producción las rutas de prueba están deshabilitadas.

## Capas (regla: las flechas solo van hacia abajo)
`React (HUD/vistas)` → `bridge (callbacks/ArenaApi)` → `Phaser (render + input)` · `Server (autoridad)` → `shared (dominio)`.
- **Phaser nunca decide un resultado**: captura el flick, emite `ThrowInput`, y reproduce los keyframes del servidor.
- **React nunca toca objetos Phaser**: solo `ArenaApi` (`setCanThrow`, `setControls`, `playResult`) y callbacks (`onThrow`, `onAim`).
- **Reglas de juego solo en `packages/shared`** (`match.ts`, `economy.ts`, `rarity.ts`), testeadas sin DB ni red.

## Duelo autoritativo
1. Cliente: `duel:throw {seq, input:{x,y,tilt,angle,power}}`. El server valida/clampa (`validateInput`), rechaza NaN y fuera de turno/seq.
2. Server: `seed` criptográfico → `simulate(seed, input)` con **timestep fijo 1/60 s** → keyframes a 30 Hz `{t,x,y,z,flip}` por entidad (`slammer`, `t0..t4`) + eventos (`impact`, `land`) + `faceUp[]`.
3. Server aplica `applyThrow`, persiste `duel_throws(seed,input)` (auditable/reproducible) y emite `duel:result`.
4. Phaser interpola los keyframes: `z` → escala del sprite y separación de sombra; `flip` → `scaleY=cos(flip)` (dorso/frente); `x,y` → proyección 2.5D. Camera shake, partículas y SFX salen de `events`.
5. Timer del siguiente turno arranca **después** de la animación (`durationMs + 800`). Timeout → tirada automática mínima; 2 seguidos → derrota. Desconexión → 30 s de gracia, luego derrota (el `join` es idempotente: reconectar devuelve snapshot).

Reglas: 1–4 boca arriba = +n; 5 = +7; gana quien llega a ≥15 (se evalúa tras cada tirada, puede pasarse). 14-14 → una tirada cada uno, gana el mayor puntaje de tirada (no suma al marcador); empate → se repite alternando quién abre.

## Eventos WS (`packages/shared/src/protocol.ts`)
| Cliente → Server | Server → Cliente |
|---|---|
| `lobby:watch` | `bets:update {open[]}` |
| `casual:queue` / `casual:leave` | `duel:room {duelId}` |
| `duel:confirm` / `duel:decline` | `duel:pending {rival, trofeos, tazos, deadline}` · `duel:cancelled` |
| `duel:join {duelId}` (ack con snapshot) | `duel:turn` · `duel:result {sim,...}` · `duel:end` · `duel:opponent` · `error:msg` |
| `duel:throw {duelId,seq,input}` | |

## API REST (`/api`, cookie `aguro_sid` HttpOnly)
`GET /auth/discord` · `/auth/discord/callback` · `POST /auth/logout` · `GET /me` ·
`POST /packs/open` (header `Idempotency-Key`; invitado = demo única) · `POST /packs/main` · `GET /collection` ·
`GET /leaderboard?kind=gold|silver` · `GET /feed/drops` · `GET /pass` · `POST /pass/claim` ·
`GET/POST /bets` · `DELETE /bets/:id` · `POST /bets/:id/accept {tazoId}` ·
`POST /ads/intent` · `GET /ads/intent/:id` · `GET /ads/ssv` (server-to-server, firmado) ·
`GET /store` · `POST /store/equip` · `POST /webhooks/:provider` (HMAC `t=..,v1=..`, tolerancia 5 min).

## Consistencia (dónde vive cada garantía)
| Riesgo | Mecanismo |
|---|---|
| Doble gasto de sobre | `SELECT … FOR UPDATE` del usuario + `UNIQUE(user_id, idempotency_key)` + `CHECK packs>=0` |
| Sobres de bienvenida repetidos | `pack_ledger UNIQUE(user,'welcome',discord_id)` |
| Carrera al aceptar apuesta | `FOR UPDATE` sobre `bets`; el 2º ve `status<>'open'` → 409. Índice único parcial `bets_one_open_per_tazo` |
| Apostar el principal / tazo ya apostado | `CHECK (NOT (is_main AND locked_in_duel IS NOT NULL))`, lock de fila, `locked_in_duel` |
| Límite diario | `INSERT … ON CONFLICT DO UPDATE … WHERE used < limit + bonus` (atómico, al activar el duelo) |
| Revancha | `pair_cooldowns(user_lo<user_hi)` con `FOR UPDATE`; 1 revancha, luego cooldown 12–24 h (`CFG.rematch`) |
| Resolución doble | `settleDuel` bloquea el duelo y es no-op si ya está `settled`; locks ordenados por id (sin deadlocks) |
| Replay de webhook | `webhook_events PK(provider,event_id)` insertado **en la misma tx** que los efectos |
| Replay/forja de anuncio | HMAC + `UPDATE … WHERE status='pending'` (un solo uso) + `ad_receipts PK(provider,transaction_id)` |
| Reclamo del pase | `pass_claims PK(user,season,tier,track)`; premium se evalúa contra wins ya acumuladas (retroactivo) |

## Cosméticos vs rareza
`TazoCard`: el aro `.ring` es siempre el de rareza (mítico = arcoíris animado); el marco comprado (`tazo_frame`) es un overlay externo; la píldora de rango va como texto. Ningún cosmético oculta el rango en tarjetas de apuesta.

## Plan de pruebas / edge cases
Cubierto por tests (`npm test`): puntaje 0–5 y valores inválidos · fin de partida con sobrepaso (12+7) · 14-14, desempate y repetición · 14-13 no es desempate · refill 10 min/tope/reloj hacia atrás/tope que baja · cuota diaria + bonus · revancha→cooldown→ventana nueva · distribución de rarezas · determinismo del simulador (misma seed ⇒ idéntico) · monotonía de keyframes y z≥0 · sanitización de input · bienvenida idempotente · apertura concurrente con misma key · 4 aperturas con 3 sobres · demo de invitado · carrera de 4 aceptantes · rango distinto · resolución concurrente · cancelación libera locks · replay de webhook/anuncio · firma vencida/alterada · pase retroactivo · duelo completo por sockets reales con liquidación.

**Pendiente de cubrir** (no automatizado aún): arrastre táctil real en dispositivos (probado solo el render/replay en Chrome headless), reconexión a mitad de turno, expiración de confirmación (`duel:pending` timeout), checkout real de Stripe/Mercado Pago (los adaptadores `normalize()` usan un contrato interno), reconciliación de duelos `active` huérfanos tras un reinicio del server, escalado horizontal (cola casual y salas son in-memory: requiere Redis adapter/sticky sessions).

## Datos de personajes

Los tazos se generan con `npm run import:characters` a partir de *Anime Character Offline Database* (datos de MyAnimeList vía Jikan).
Contains data from the "Anime Character Offline Database" by arda-, licensed ODbL 1.0 and DbCL 1.0
(https://github.com/arda-/anime-character-offline-database). Las imágenes se referencian por URL remota (cdn.myanimelist.net) y no se redistribuyen.
Opciones: `--min-favorites N` (por defecto 1000), `--file ruta.json`, `--dry-run`, `--keep-samples`.
