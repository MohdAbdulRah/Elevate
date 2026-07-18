# Controlled Document Approval System - Design Note

This document outlines the design decisions, patterns, invariants, and security boundaries implemented in the Controlled Document Approval System.

---

### 1. Important Invariants in the System
- **Strict State Transitions**: No document can bypass the state machine path. Transitions are strictly defined:
  - `draft` → `submitted` (Self-submit by Author)
  - `submitted` → `approved` or `rejected` (By Reviewer)
  - `rejected` → `draft` (Reopened by Author to edit)
  - `approved` → `published` (By Reviewer or Admin)
  - `draft`, `submitted`, `approved`, `published` → `archived` (By Admin)
- **Role Isolation**:
  - `viewer` can ONLY view `published` documents.
  - `author` can edit/submit *only* their own draft or rejected documents.
  - `reviewer` can *only* evaluate submitted documents, and cannot evaluate documents they authored.
  - `admin` *only* can archive documents.
- **Atomic Audit Trail**: Every status change must have a corresponding audit event. A change in status without an audit log, or an audit log without a status change, is impossible.
- **Concurrency integrity**: No transaction can silently overwrite another transaction's update.

---

### 2. Invariant Enforcement: Database vs. Application Code

| Invariant | Enforced By | Details |
| :--- | :--- | :--- |
| **Data Integrity Rules** | **Database Constraints** | Non-null columns, foreign key constraints (e.g. `doc.authorId` points to `users.id`), type enums. |
| **Optimistic Concurrency** | **Database & Application** | The database filters matching version (`WHERE version = expected_version`). The application checks rows affected and throws if zero. |
| **Atomic Audit Logs** | **Database Transaction** | Wrapped in a database-level transaction (`db.transaction`). If write fails, the entire transaction rolls back. |
| **Role Permissions** | **Application Code (Server)** | Read/Write boundaries are checked on the server inside Server Actions. Client-side hiding is only for UX wrapper. |
| **Complex Business Rules** | **Application Code (Server)** | E.g. "Reviewer cannot approve own document" or "Rejection requires comment". |

---

### 3. Permissions Architecture
Permissions are verified dynamically in Server Actions:
1. **Identity Simulation**: In every Server Action, the caller provides simulated credentials. The server queries the `users` table to fetch the real, verified role.
2. **Read Bounds**: The `getDocuments` action filters database responses using role criteria (e.g. `viewer` queries are restricted to `.where(eq(documents.status, 'published'))`).
3. **Write Actions**: Before executing any mutation, the action checks:
   - Does this role allow this operation? (e.g. Reject checks role `reviewer`).
   - Does ownership match? (e.g. Submit checks `doc.authorId === userId`).

---

### 4. Prevention of Stale/Conflicting Updates (Optimistic Concurrency Control)
We use **Optimistic Locking** with a `version` column:
- Every document carries a integer `version` field (initialized to `1`).
- When mutations are queried, the client sends the `expectedVersion`.
- The server updates the record:
  ```sql
  UPDATE documents 
  SET title = ?, version = version + 1 
  WHERE id = ? AND version = expected_version;
  ```
- If another session modified the row in the meantime, the `version` on the row was already incremented. The query matches no rows, updating `0` records.
- The server checks this result, detects the zero updates, rolls back the transaction, and throws a `STALE_UPDATE_ERROR` preventing silent overwrite.

---

### 5. Consistency of Audit Events and Document States
We keep them consistent by wrapping both writes in a single, synchronous SQLite transaction block:
```typescript
db.transaction((tx) => {
  // Update state and assert correct version rows returned
  const result = tx.update(...).set(...).where(...).returning().all();
  if (result.length === 0) throw new Error("STALE_UPDATE_ERROR");
  
  // Write matching audit log record inside the same transaction
  tx.insert(auditLogs).values(...).run();
});
```
Because the SQLite engine guarantees atomic, isolated transactions, if node crashes or the database connection drops between the two operations, the database rolls back completely. It is impossible to have a drift where state updates but no log exists.

---

### 6. Failure Cases Considered
- **Stale concurrency**: Bob and Carol reviewing the same document concurrently (Carol's stale change is rejected with a message, Bob's change remains correct).
- **Self-Approval**: Bob (reviewer) tries to approve a document that Bob himself created as an author (rejected with `UNAUTHORIZED`).
- **Reviewer Rejection Bypass**: Rejections attempted without review comments (rejected with `VALIDATION_ERROR`).
- **Viewer Access Violation**: Viewers guessing edit API inputs or direct document URLs (rejected with `UNAUTHORIZED`).
- **Database transaction crash**: Failure halfway through transaction correctly rolls back status updates.

---

### 7. Future Improvements (with more time)
- **Real session tokens / JWTs**: Switch from a simulated switcher to a secure auth provider like NextAuth / Better Auth.
- **Interactive Version Diffs**: In the audit log timeline, show exactly what text changed between historical versions (git-style diff).
- **Sub-authorship & Collaboration**: Allow multiple authors to edit a document, adding collaborative editors locks or fine-grained cursor locks.
- **Workflow customizer**: Enable admins to model dynamic states and custom paths visually.

---

### 8. Production System Scaling Requirements
- **Postgres Upgrade**: Replace better-sqlite3 with Postgres (e.g. Neon or AWS Aurora RDS) to support high-throughput cloud environments and replica distribution.
- **Websockets or Live Updates**: Use WebSockets (using Socket.io or Supabase realtime) to push changes to Bob/Carol instantly, reducing concurrency collisions before they happen.
- **Log Archiving**: Audit logs will grow extremely fast. In production, logs older than a year should be offloaded to cold storage (e.g., AWS S3 glacier).
