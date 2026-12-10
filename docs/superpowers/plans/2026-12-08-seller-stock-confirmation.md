# Seller stock confirmation implementation plan

> For agentic workers: use superpowers:subagent-driven-development or executing-plans. Do not apply SQL, merge main or deploy.

**Goal:** Confirm completed field sales and the seller's stock movements atomically, preserving draft/offline behavior and warehouse separation.
**Architecture:** New versioned migration adds a private balance calculator, seller-ledger insert protection using the existing seller advisory lock (hashtextextended(seller,471)), and commit_seller_sale_with_items. Existing draft RPCs remain unchanged. Sync sends a complete pending seller-sale movement packet through the new RPC; guarded legacy movement ingress remains compatible.
**Tech stack:** PostgreSQL, TypeScript/Dexie, Node PGlite test harness.
**Spec:** supabase/reviews/20261208-issue7-seller-stock.md and explicit user authorization to prepare migration + fix, test, update PR13 without applying/merging/deploying.

## Constraints and interfaces
- No existing migration SQL changes, production data writes, .env edits, dependencies or UI changes.
- New file: supabase/migrations/20261209060000_seller_stock_atomic_confirmation.sql.
- RPC commit_seller_sale_with_items(p_sale jsonb,p_items jsonb,p_movements jsonb,p_expected_version timestamptz default null,p_expected_items jsonb default null).
- Return existing sale acknowledgement {id,updated_at,item_ids} plus movement_ids:[{id,created_at}]. Valid complete movements only: same seller/store/visit, reason SALIDA_VENTA_VENDEDOR, negative integral quantity equal to each sale item. All-or-nothing; no products.current_stock decrement.
- Reuse receive/load/adjustment/liquidation seller lock 471. Ledger balance matches received loads + signed movements after confirmed return frontier, with load duplication/old-period protections. New negative ingress, including old clients and changes, must not overdraft; no history backfill.
- Exact retry/old partially synchronized movements: acknowledge identical IDs only, never double debit; edited/reused identity or post-consumption money/items change conflicts. Source remains validated on server; no client-provided balance.
- Missing RPC: preserve local records and pending intents with actionable error; NEVER fallback to unprotected final writes. Draft/direct warehouse paths remain unchanged.

## Review focus
1. Same seller/different visits sharing final piece, plus independent sellers.
2. Existing movement replay, missing movement packet, response loss and concurrent local queue edits.
3. Load duplication, recargas, liquidation cutoffs, administrative adjustments and source mutation.
4. Privilege/RLS boundaries and fabricated identity/content; draft vs actual inventory commitment.
5. Migration syntax/installed function wrapping plus backwards-compatible older queue behavior.

## Task 1 — server contract and targeted PostgreSQL tests
- [x] Write scripts/test-seller-stock-postgres.cjs using fake data and actual baseline SQL. Run RED for missing RPC, capture evidence.
- [x] Create only the new migration: authoritative private balance, invariant guard, atomic RPC, permissions/timeouts. No production calls.
- [x] Test warehouse-zero/own-load-positive, no own load, overdraw rollback, multiple visits last piece, independent sellers, exact replay, mismatched/partial packets, legacy already-sent movements, changes, return cutoff, recarga, duplicate load representation and identities/permissions. Clearly distinguish PGlite sequential behavior from real multi-session concurrency if local PostgreSQL unavailable.

## Task 2 — Sync complete-packet integration
- [x] Add scripts/test-seller-stock-sync.cjs using real processor fixture; RED before code.
- [x] Change sendAtomicSale / focused helper, plus localSalesRepository.ts to mark seller_stock_confirmation_required on newly consumed seller sales and internal column filtering. Gather all inventory_movement_ids matching queued SALIDA_VENTA_VENDEDOR, validate ownership/complete set before RPC. Require returned movement IDs exact. CAS acknowledgements preserve concurrent revisions. No early synced movement ACK on failure.
- [x] Keep draft, direct-sale and legacy immutable ingress behavior. Test success, insufficient stock, missing RPC, response-loss replay, partial ACK, mixed/foreign/missing intent and in-flight edits.

## Task 3 — gate, review and delivery
- [x] Register both tests in scripts/regression-suites.json and scripts/quality-manifest.json; update diagnosis with actual implementation and activation order (SQL first, client later, each requires approval).
- [x] Independent whole-change review; fix important findings with regression tests.
- [ ] Run npm run build, npm run test:sync, npm run lint before each commit; small coherent commits, no force.
- [ ] Push same branch (pre-push repeats required checks), update PR13 description, report real CI/test counts/limits in Issue7. Do not mark production fixed or apply migration.

Rulings: the packet can include multiple legacy stock rows per product; sum and cumulative consumption are checked with immutable IDs. Missing source never implies warehouse. Unsupported isolation returns retryable40001; READ COMMITTED is the admitted path. Real multi-session test unavailable and explicitly pending; PGlite assertions are not called concurrency proof.
