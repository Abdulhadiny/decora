# Event-Rental Operations Platform

A staff-facing operations system for an **event-decoration rental business** — managing the full rental lifecycle across multiple physical stores: inventory, event bookings, item allocation and condition-based returns, quotes, customer payments, damage reconciliation, expenses, and profit-and-loss, all behind role-based access control with a full audit trail.

> **Live demo:** `[add your Vercel URL]`  ·  **Demo logins:** `[add seeded admin / staff credentials]`
>
> Built and maintained solo. The client is anonymized in this writeup; the code is a portfolio version with synthetic seed data.

---

## The problem

An event-rental business runs on physical stock that moves constantly — items go out to a wedding, come back damaged or lost, get quoted, invoiced, and paid for in installments. Tracked in spreadsheets, this breaks down: stock counts drift, damaged items aren't reconciled, partial payments aren't matched to quotes, and nobody can see what's actually available on a given date. This platform makes stock movement and money movement **transactional and auditable**.

## What it does

- **Multi-store inventory ledger** — every stock change is an atomic write across the stock row, an immutable transaction record, and an audit-log entry.
- **Event lifecycle** — bookings (weddings, namings, birthdays, graduations) with item allocation and **condition-based returns** routed to `MAIN` / `DAMAGED` / `LOST` stores.
- **Damage reconciliation** — generates a damage quote plus write-off expenses in one transaction, with an idempotency guard.
- **Payments** — records customer payments and **auto-advances quote status** (`outstanding → partial → reconciled`) on cumulative amounts.
- **RBAC** — a Role/Permission model with server-side permission checks on every mutation, plus a client-side `usePermissions` hook for UI gating.
- **Notifications & reporting** — a polling notification center, server-rendered PDF quotes, and a dashboard of parallelized aggregate queries.

## Architecture

```
Next.js 16 App Router
├── src/lib/actions/**      ~47 "use server" server actions (the API surface)
├── src/lib/engines/        transactional domain logic
│   ├── inventory-engine.ts   credit/debit stock + ledger + audit (composable tx)
│   ├── rental-engine.ts      allocate/return items, composed inside one tx
│   └── finance-engine.ts     payments, quote reconciliation, expenses
├── src/lib/auth.ts         NextAuth v5 + checkPermission() gate
├── src/lib/db.ts           runtime-selected Prisma driver adapter (pg / Neon)
├── src/lib/audit.ts        fail-safe before/after audit logging
└── prisma/schema.prisma    ~22 models, 11 enums (PostgreSQL)
```

**Stack:** Next.js 16 (App Router, Server Actions) · React 19 · TypeScript · PostgreSQL · Prisma 7 · NextAuth v5 (Credentials, JWT) · TanStack React Query · Zod · Tailwind CSS 4 · shadcn/ui · `@react-pdf/renderer` · Cloudinary · OneSignal.

## Engineering highlights

### 1. A composable, transactional inventory ledger
Stock is never mutated in isolation. `InventoryEngine.credit/debit` updates the stock quantity, appends an **immutable `InventoryTransaction`** row, and writes an **audit-log** entry — all in one Prisma interactive transaction. The engine accepts an optional `tx` client so it can **join a larger transaction** rather than opening its own, which lets higher-level flows (allocating items to an event) compose several stock movements atomically ([`src/lib/engines/inventory-engine.ts`](./src/lib/engines/inventory-engine.ts)):

```ts
// Joins an outer transaction when one is passed; otherwise opens its own.
return externalTx ? await execute(externalTx) : await db.$transaction(execute);
```

`debit` refuses to over-draw stock, throwing a descriptive per-store error before any write:

```ts
if (!stock || stock.currentQty < qty) {
  throw new Error(`Insufficient stock in ${store.storeName}. Available: ${stock?.currentQty ?? 0}`);
}
```

### 2. Payment reconciliation as a state transition
Recording a payment updates the linked quote's paid amount and **derives its status** in the same transaction — partial until the cumulative amount reaches the total, then reconciled ([`src/lib/engines/finance-engine.ts`](./src/lib/engines/finance-engine.ts)). Money is stored as `Decimal(18,2)` and coerced with `Number(...)` only at the comparison boundary.

### 3. Runtime-selected Prisma driver adapter
The same code runs on plain `node-postgres` locally and on **Neon serverless** in production, chosen at runtime from the connection string ([`src/lib/db.ts`](./src/lib/db.ts)):

```ts
const adapter = url.includes("neon.tech")
  ? new PrismaNeon({ connectionString: url })
  : new PrismaPg({ connectionString: url });
```

(A companion script deploys the schema over Neon's WebSocket driver to work around ISP blocking of the Postgres TCP port.)

### 4. Server-enforced RBAC
`checkPermission("module:action")` reads the session, lets `admin` / `super_admin` bypass, and otherwise requires the flattened permission string — invoked at the top of every mutating server action so authorization is enforced server-side, independent of the UI ([`src/lib/auth.ts`](./src/lib/auth.ts)).

### 5. React Query notification center backed by Server Actions
The notification bell calls a `"use server"` function directly as its `queryFn`, polls every 30s, and invalidates the cache on mark-as-read mutations — no bespoke REST endpoint ([`src/components/notifications/notification-bell.tsx`](./src/components/notifications/notification-bell.tsx)).

## Testing

The suite targets the load-bearing correctness — the inventory ledger, payment reconciliation, and the permission gate — using **Vitest** with mocked persistence (no live DB required). **17 tests; the inventory and finance engines are at 100% statement coverage.**

```bash
npm test              # run once  → 17 passed
npm run test:watch    # watch mode
npm run test:coverage # coverage report
```

| Area | What's verified |
|---|---|
| `test/engines/inventory-engine.test.ts` | credit increments/creates stock, debit blocks over-draw, quantities floored, missing store throws, `tx` client composes instead of nesting |
| `test/engines/finance-engine.test.ts` | standalone payment, quote status `partial` vs `reconciled`, Decimal-string coercion, expense creation |
| `test/auth/check-permission.test.ts` | Unauthorized without a session, admin/super_admin bypass, permission granted, Forbidden when missing |

## Data model

~22 models across System/Auth, Inventory, Operations (events, quotes), Finance, Notifications, and Audit. Notable design: a `Role`↔`Permission` many-to-many for RBAC, composite-unique stock rows `@@unique([storeId, itemId, locationId])`, `Decimal(18,2)` money throughout, cascade relations, and indexes tuned to the dashboard/report query shapes.

## Running locally

```bash
npm install
cp .env.example .env          # DATABASE_URL (pg or Neon), NEXTAUTH_SECRET, CLOUDINARY_*, ONESIGNAL_*
npm run db:migrate  # or: npx prisma migrate deploy
npm run db:seed               # seeds roles/permissions + synthetic data
npm run dev                   # http://localhost:3000
```

## License

`[choose one — MIT is a good default for a portfolio project]`
