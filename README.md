# RupChain

Peer-to-peer crypto marketplace at [rupchain.com](https://rupchain.com). People buy and sell USDT with
JazzCash, Easypaisa or bank transfer, trade community tokens, and top up gas on many chains.

In a P2P trade RupChain never holds the money: the buyer pays the seller directly and the seller sends the
crypto straight to the buyer's wallet. Only KYC-verified traders can post ads. The public wording of these
claims lives in one file, [`frontend/src/lib/claims.ts`](frontend/src/lib/claims.ts); a test fails if pages
drift from it.

## Repository

```
frontend/   Next.js 15 app (Vercel)
backend/    Fastify 5 + Prisma 5 + Postgres + Redis/BullMQ (Railway)
docs/       Specs and audit notes
```

npm workspaces; run commands from the repo root.

## Run it locally

You need Node 20+. Postgres and Redis can run without Docker: follow
[`backend/scripts/local-stack/README.md`](backend/scripts/local-stack/README.md). In short:

1. `npm install`
2. Start the embedded Postgres (port 54329) and Redis (port 63799) from that README.
3. Copy `backend/.env.example` to `backend/.env` and set the local values listed in that README.
   Set `frontend/.env.local` to `NEXT_PUBLIC_API_URL=http://localhost:3001`.
4. `cd backend && npm run db:push:local` to create the tables. Do not use `prisma migrate dev` on an empty
   database: the migration chain cannot be replayed from scratch.
5. `npx tsx scripts/local-stack/serve-local.ts` (API on :3001), then `npm run dev:frontend` (app on :3000).

## Checks

```bash
npm run typecheck          # both workspaces
npm run lint               # both workspaces
npm run test:ui -w frontend
npm test -w backend
```

CI runs the same on every push and pull request (`.github/workflows`).

## Deployment

Pushing to `main` deploys automatically:

- **Backend → Railway**, configured as code in [`backend/.railway/railway.ts`](backend/.railway/railway.ts).
  The start command runs `npm run db:migrate` (applies pending migrations) before the server starts.
  Pushing does not apply changes to that file: after editing it, run `railway config plan` then
  `railway config apply` from `backend/` (on Windows Git Bash, run from PowerShell instead).
- **Frontend → Vercel** with root directory `frontend`.

Set secrets in each platform's dashboard. The full list of backend variables, with notes, is in
[`backend/.env.example`](backend/.env.example); the frontend's is in
[`frontend/.env.local.example`](frontend/.env.local.example).

## Documentation

- [docs/FULL_SPEC.md](docs/FULL_SPEC.md): platform specification
- [docs/GAS_FEE_SPEC.md](docs/GAS_FEE_SPEC.md): gas top-up system
- [docs/DB_TRANSACTION_RULES.md](docs/DB_TRANSACTION_RULES.md): rules for money-moving database writes
- [docs/FRONTEND_STANDARDS.md](docs/FRONTEND_STANDARDS.md): component and styling standards
- [FUTURE_PLANS.md](FUTURE_PLANS.md): deferred work

## First admin account

```sql
UPDATE "User" SET role = 'super_admin' WHERE email = 'your@email.com';
```

## Legal

The platform must be operated by a registered business entity in Pakistan. Complete the legal checklist in
`docs/FULL_SPEC.md` section 26 before handling live trades.
