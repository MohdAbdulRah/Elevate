# Controlled Document Approval System

A full-stack TypeScript application implementing a secure document workflow with strict state machine transitions, server-side permission enforcement, transactional audit logging, and optimistic concurrency control.

## Tech Stack

| Layer | Choice | Why |
| :--- | :--- | :--- |
| Framework | Next.js 16 (App Router) | Server Actions co-locate mutation logic with the route layer; no separate API server needed now, but actions are trivially extractable to standalone Hono/Express routes when the frontend needs to decouple. |
| Language | TypeScript (strict) | Shared types between schema, actions, and UI eliminate a class of runtime bugs. |
| Database | SQLite (better-sqlite3) | Synchronous, single-writer model makes transaction semantics trivially correct. Swap for Postgres when you need concurrent writers. |
| ORM | Drizzle ORM | Type-safe query builder with zero runtime overhead. Schema-as-code means migrations are diffable and reviewable. |
| Styling | Vanilla CSS | No build-tool coupling. Survives any framework migration. |

## Getting Started

### Prerequisites

- **Node.js** v18+
- **npm** v9+

### Setup

```bash
# 1. Install dependencies
npm install

# 2. Push the database schema (creates sqlite.db)
npx drizzle-kit push

# 3. Seed the database with predefined users
npx tsx src/db/seed.ts

# 4. Start the development server
npm run dev
```

The app will be available at **http://localhost:3000**.

No environment variables needed. The application uses a local SQLite file (`sqlite.db`).

---

## Seeded Login Credentials

Authentication is simulated via a sidebar dropdown — no signup or password required.

| Email | Role |
| :--- | :--- |
| `alice@example.com` | author |
| `bob@example.com` | reviewer |
| `admin@example.com` | admin |
| `viewer@example.com` | viewer |

---

## Architecture Decisions That Survive Scaling

These choices were made not for demo speed, but because they remain correct when the system grows.

### 1. Business logic lives in pure functions, not in the UI

Every permission check, state transition, and audit write lives in `src/app/actions.ts` as a Server Action. The UI in `page.tsx` is a thin shell that calls these functions and renders the result. This means:

- **Swapping the frontend** (e.g. to a mobile app or CLI) requires zero backend changes.
- **Adding an API layer** (Hono, Express) means importing the same functions and wrapping them in route handlers.
- **Testing** does not require a browser or HTTP server — the eval harness calls the functions directly.

### 2. The database is the source of truth, not application state

Document status, version, and ownership are read from the database inside every transaction. The client sends an `expectedVersion`, but the server never trusts it — it uses it only as a concurrency guard in the `WHERE` clause. This pattern (optimistic locking) scales to any number of concurrent clients without distributed locks.

### 3. Audit log and state change share one transaction boundary

A state change without an audit event is structurally impossible. Both writes happen inside a single `db.transaction()` call. If either fails, neither commits. This is the hardest invariant to retrofit later — baking it in from day one means it survives any refactor.

### 4. State machine transitions are validated on the server, not derived from UI state

The server reads `doc.status` from the database, checks it against a hardcoded transition map, and rejects invalid moves. The client can send any transition it wants; the server will refuse it. This means adding new states or transitions is a single-file change in `actions.ts`, not a hunt through UI components.

---

## Evaluation Harness

The test suite in `src/db/test_rules.ts` is a **deterministic, self-contained eval harness** that validates every business invariant without a browser, HTTP server, or mocked dependencies.

```bash
npx tsx src/db/test_rules.ts
```

### How it works

1. **Cleans state**: Deletes all documents and audit logs, leaving only seeded users.
2. **Runs 9 sequential scenarios** that exercise the full state machine lifecycle.
3. **Asserts on both success and failure paths** — it verifies that correct actions succeed AND that invalid actions throw specific error codes.

### What it proves

| Test | Invariant Verified |
| :--- | :--- |
| 1. Creation permissions | Viewer blocked, Author allowed |
| 2. Input validation | Empty title/body rejected at server |
| 3. Read isolation | Viewer cannot see draft documents |
| 4. Ownership enforcement | Non-owner author cannot edit another's draft |
| 5. State-aware editing | Submitted document is read-only to author |
| 6. Review rules | Self-approval blocked, rejection requires comment |
| 7. Publishing guard | Only `approved` → `published` transition allowed |
| 8. Optimistic concurrency | Stale version write returns `STALE_UPDATE_ERROR` |
| 9. Admin archival | Non-admin blocked, archived doc leaves workflow |

### Why this design

The harness calls Server Actions directly as function imports — not through HTTP. This means:
- **No flaky network dependencies.** Tests run in <1 second.
- **Full transaction coverage.** The same `db.transaction()` code paths that run in production run in tests.
- **Failure assertions are first-class.** Every `assertFails()` call checks for a specific error substring, so a test that passes for the wrong reason is caught.

---

## Key Design Tradeoff: Synchronous SQLite vs Async Postgres

**The decision**: Use `better-sqlite3` (synchronous, single-writer) instead of Postgres (async, multi-writer).

**What we gain**:
- **Transaction correctness is trivial.** SQLite's synchronous `db.transaction()` guarantees that the state-change and audit-log writes are atomic without needing `BEGIN`/`COMMIT` ceremony or connection pool management. There is no window where a crash can leave a state change without its audit event.
- **Zero infrastructure.** No Docker, no connection strings, no migrations server. `npx drizzle-kit push` and you're running.
- **Deterministic tests.** Single-writer means no test flakiness from concurrent connections. The eval harness runs the exact same transaction code paths as production.

**What we give up**:
- **Concurrent writes.** SQLite serializes all writes through a single file lock. Under heavy multi-user load, write contention becomes the bottleneck. In production, you'd swap `better-sqlite3` for a Postgres driver (Drizzle supports this as a one-line dialect change in `drizzle.config.ts` + updating `src/db/index.ts`).
- **Replica reads.** SQLite doesn't support read replicas. For a dashboard with many viewers, Postgres with read replicas or a caching layer would be necessary.

**Why the tradeoff is correct for this system**: The challenge evaluates *correctness of invariants*, not throughput. SQLite makes it structurally harder to write incorrect transaction code — the synchronous API means you can't accidentally forget to `await` a query inside a transaction (a common Postgres footgun). The Drizzle ORM abstraction means the actual business logic in `actions.ts` is dialect-agnostic and would work identically against Postgres with only the connection layer swapped.

---

## Document State Machine

```
draft → submitted → approved → published
              ↓                      ↓
          rejected              archived (terminal)
              ↓
           draft (reopen)

Admin can archive from: draft, submitted, approved, published
```

---

## Project Structure

```
src/
├── app/
│   ├── actions.ts      # Server Actions — ALL business logic lives here
│   ├── globals.css      # Design system & component styles
│   ├── layout.tsx       # Root layout with metadata
│   └── page.tsx         # Dashboard UI (thin client shell)
├── db/
│   ├── index.ts         # Database connection (single swap point for Postgres)
│   ├── schema.ts        # Drizzle ORM table definitions
│   ├── seed.ts          # User seeding script
│   └── test_rules.ts    # Deterministic eval harness (9 integrity tests)
drizzle.config.ts        # Drizzle Kit configuration
DESIGN.md                # Design note (invariants, permissions, failure cases)
README.md                # This file
```

## Further Reading

See [DESIGN.md](./DESIGN.md) for detailed answers to:
- System invariants and where they're enforced (database vs application)
- Permission architecture
- Optimistic concurrency control strategy
- Transaction integrity guarantees
- Failure cases considered
- What changes for production
