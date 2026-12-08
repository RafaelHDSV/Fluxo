# Calculated account balance Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Trocar a âncora editável `fluxo_accounts.balance` por saldo calculado (`opening_balance` + Σ caixa), alinhando Contas, dashboard/mês e importação.

**Architecture:** Extrair a expressão SQL de caixa já usada em `reportsRoutes` para um módulo `accountBalance.ts`; migration adiciona `opening_balance` com backfill `balance − Σ`; APIs e UI passam a expor saldo calculado; CRUD/import param de mutar `balance` como verdade.

**Tech Stack:** Postgres migrations, Express BFF, `tsx` assert tests, React Contas/Dashboard.

## Global Constraints

- Fonte da verdade: `opening_balance + Σ caixa` (spec `2026-12-07-calculated-account-balance-design.md`).
- Contas: saldo atual **somente leitura**; edita só **saldo inicial**.
- Import CSV/OFX: **não** sobrescrever saldo (`ledger_balance` / LEDGERBAL inertes para balance).
- Parar de usar `applyFundingBalanceDelta` / `applyAccountBalanceDelta` para manter âncora.
- Cartão: sem `opening_balance` operacional; saldo calculado só contas `type <> 'credit_card'`.
- Data efetiva: `effectiveDateSql()` de `creditCycle.ts` (já usada em reports).
- Commits: só se o usuário autorizar.
- Spec: `docs/superpowers/specs/2026-12-07-calculated-account-balance-design.md`

## File map

| File | Responsibility |
|------|----------------|
| `backend/migrations/013_account_opening_balance.sql` | Coluna + backfill |
| `backend/src/lib/accountBalance.ts` | SQL fragment + helpers de cálculo |
| `backend/src/lib/accountBalance.test.ts` | TDD puro + invariante de fórmula |
| `backend/src/lib/accountCash.ts` | Manter `checkingCashDelta`; deltas de UPDATE podem virar no-op ou ser removidos dos callers |
| `backend/src/modules/accounts/accountsRoutes.ts` | GET calculado; PATCH `opening_balance` |
| `backend/src/modules/reports/reportsRoutes.ts` | Abertura/fechamento via cálculo |
| `backend/src/modules/transactions/transactionsRoutes.ts` | Remover applies de balance |
| `backend/src/modules/imports/importsRoutes.ts` | Remover update por ledger |
| `frontend/src/pages/AccountsPage.tsx` | UI saldo inicial / atual |
| `frontend/src/pages/DashboardPage.tsx` | Copy se ainda falar âncora Santander |
| Docs + README | Regras de negócio |

---

### Task 1: Helpers de caixa + testes (TDD)

**Files:**
- Create: `backend/src/lib/accountBalance.ts`
- Create: `backend/src/lib/accountBalance.test.ts`
- Modify: `backend/package.json` (`test` script append)

**Interfaces:**
- Produces:
  - `export const ACCOUNT_CASH_SQL = \`case when type = 'income' then amount when type = 'adjustment' then amount when type = 'expense' and paid = true then -amount when type = 'transfer' and goal_id is not null and coalesce(goal_direction, 'to_goal') = 'from_goal' then amount when type = 'transfer' and goal_id is not null then -amount else 0 end\``
  - `export function computedBalance(openingBalance: number, cashSum: number): number` → `openingBalance + cashSum`
  - `export function openingBalanceForBackfill(storedBalance: number, historicalCashSum: number): number` → `storedBalance - historicalCashSum`

- [ ] **Step 1: Write failing tests** in `accountBalance.test.ts`:

```ts
import assert from 'node:assert/strict'
import {
  ACCOUNT_CASH_SQL,
  computedBalance,
  openingBalanceForBackfill,
} from './accountBalance.js'

assert.equal(computedBalance(1000, 50), 1050)
assert.equal(computedBalance(1000, -120.5), 879.5)
assert.equal(openingBalanceForBackfill(5448.55, 100), 5348.55)
assert.equal(
  computedBalance(openingBalanceForBackfill(5448.55, 200), 200),
  5448.55,
)
assert.match(ACCOUNT_CASH_SQL, /paid = true/)
assert.match(ACCOUNT_CASH_SQL, /from_goal/)
console.log('accountBalance.test.ts ok')
```

- [ ] **Step 2: Run RED**

Run: `cd backend && yarn tsx src/lib/accountBalance.test.ts`  
Expected: FAIL module not found

- [ ] **Step 3: Implement `accountBalance.ts`** with the three exports above (SQL string exactamente alinhada ao `case` de `reportsRoutes.ts` linhas 72–79).

- [ ] **Step 4: GREEN** + add to `package.json` test script: `&& tsx src/lib/accountBalance.test.ts`

- [ ] **Step 5: Commit** (se autorizado)

---

### Task 2: Migration `opening_balance` + backfill

**Files:**
- Create: `backend/migrations/013_account_opening_balance.sql`

**Interfaces:**
- Produces column `opening_balance numeric not null default 0` on `fluxo_accounts`
- Backfill for non-credit accounts using the same cash case as `ACCOUNT_CASH_SQL`, scoped with effective date = all history, attributed to `account_id` for rows whose funding is that account

Attribution rule for backfill (document in SQL comments):

- Include tx if `account_id = conta` AND conta is not credit_card, using cash case; **or**
- Include paid expense on credit_card where the user’s preferred checking account is this one — **YAGNI for v1 if too hard:** simpler backfill used by reports today is **user-level**. Prefer **per-account**:

```sql
-- 013_account_opening_balance.sql
alter table fluxo_accounts
  add column if not exists opening_balance numeric not null default 0;

-- Per checking account: opening = balance - sum(cash on txs with this account_id)
-- (credit_card paid expenses stay on card account_id in DB; funding redirect
-- was only in accountCash updates. After this change, paid credit expenses
-- must count toward the funding checking account in SUM queries — see Task 3.)
update fluxo_accounts a
set opening_balance = a.balance - coalesce((
  select sum(
    case
      when t.type = 'income' then t.amount
      when t.type = 'adjustment' then t.amount
      when t.type = 'expense' and t.paid = true then -t.amount
      when t.type = 'transfer' and t.goal_id is not null
        and coalesce(t.goal_direction, 'to_goal') = 'from_goal' then t.amount
      when t.type = 'transfer' and t.goal_id is not null then -t.amount
      else 0
    end
  )
  from fluxo_transactions t
  where t.user_id = a.user_id and t.account_id = a.id
), 0)
where a.type <> 'credit_card';

update fluxo_accounts set opening_balance = 0 where type = 'credit_card';
```

- [ ] **Step 1: Write the migration file** as above.

- [ ] **Step 2: Note in report** — apply manually in Supabase SQL Editor (repo does not auto-migrate).

- [ ] **Step 3: Commit** (se autorizado)

---

### Task 3: Query helpers (sum cash + computed balance per account / user)

**Files:**
- Modify: `backend/src/lib/accountBalance.ts`
- Modify: `backend/src/lib/accountBalance.test.ts` (pure helpers only; no DB required)

**Interfaces:**
- Consumes: `ACCOUNT_CASH_SQL`, `effectiveDateSql` from `creditCycle.js`, `query`/`queryOne`, `T`
- Produces:
  - `sumUserCash(userId, opts?: { beforeExclusive?: string; throughInclusive?: string }): Promise<number>`
  - `sumAccountCash(userId, accountId, opts?): Promise<number>` — txs with `account_id = accountId` **plus** paid credit expenses whose funding checking is `accountId` (reuse `resolveFundingAccountId` logic in SQL: paid credit txs count on the first non-cc account ordered like `accountCash.ts`, or simpler: count paid credit on the checking account named/ilike santander — **prefer:** join accounts and if tx.account is credit_card, attribute cash to `(select id from accounts where user_id and type<>credit_card order by santander first limit 1)` **only when that id = accountId**)
  - `getAccountComputedBalance(userId, accountId): Promise<number>`
  - `getUserComputedBalance(userId): Promise<number>` — sum over non-archived non-cc of `opening_balance + sumAccountCash`

SQL for period bounds using `EFF = effectiveDateSql()`:

```sql
select coalesce(sum(${ACCOUNT_CASH_SQL}),0) from fluxo_transactions
where user_id = $1
  and (${EFF})::date < $2::date   -- beforeExclusive
```

```sql
and (${EFF})::date <= $2::date  -- throughInclusive
```

- [ ] **Step 1:** Add failing tests for any new **pure** wrappers if added; implement async functions.

- [ ] **Step 2:** Run `yarn tsx src/lib/accountBalance.test.ts` + `yarn test`

- [ ] **Step 3: Commit** (se autorizado)

---

### Task 4: Accounts API — calculated balance + opening_balance

**Files:**
- Modify: `backend/src/modules/accounts/accountsRoutes.ts`

**Interfaces:**
- Consumes: `getAccountComputedBalance` / map list
- GET list: for each non-cc row, replace `balance` in JSON with computed; include `opening_balance`; cc keeps stored `balance` (limit UX unchanged)
- POST create: accept `opening_balance` (default 0); ignore using body `balance` as âncora for checking (store `balance=0` or mirror computed later); credit_card may still use `balance` field as today if UI sends it
- PATCH: allow `opening_balance`; **do not** apply client `balance` for `type <> 'credit_card'` (ignore/`coalesce` only opening)

Example PATCH set clause:

```ts
opening_balance = coalesce($opening, opening_balance),
-- balance: only update when type is credit_card
```

- [ ] **Step 1: Implement routes**
- [ ] **Step 2: Smoke** — `yarn build` in backend
- [ ] **Step 3: Commit** (se autorizado)

---

### Task 5: Stop mutating account balance on txs + import

**Files:**
- Modify: `backend/src/modules/transactions/transactionsRoutes.ts` — remove all `await applyFundingBalanceDelta(...)` calls (keep goal amount deltas)
- Modify: `backend/src/modules/imports/importsRoutes.ts` — delete block that `update fluxo_accounts set balance = ledger`
- Modify: `backend/src/lib/accountCash.test.ts` — still tests `checkingCashDelta` only (unchanged)

- [ ] **Step 1: Remove funding balance applies from transactionsRoutes**
- [ ] **Step 2: Remove ledger balance update from imports commit**
- [ ] **Step 3: `yarn test`**
- [ ] **Step 4: Commit** (se autorizado)

---

### Task 6: Reports / dashboard BFF uses calculated balances

**Files:**
- Modify: `backend/src/modules/reports/reportsRoutes.ts`

Replace:

```ts
const accountBalance = sum(balance columns)
opening = accountBalance - cashNet  // current period only
past months → NaN
```

With:

```ts
import { ACCOUNT_CASH_SQL, getUserComputedBalance, computedBalance } from '../../lib/accountBalance.js'
// openingBalance = sum(opening_balance) + sum(cash where EFF < from)
// closingBalance = sum(opening_balance) + sum(cash where EFF <= to)  
// for period === 'all': opening 0 or sum(opening_balance)? Spec: opening = opening_balance + cash before start.
// For 'all', from is null → closing = getUserComputedBalance; opening = sum(opening_balance) across accounts
```

Always finite numbers (no NaN for past months).

Set `balancesAnchored: true` always **or** rename response field — prefer keep `balancesAnchored: true` so Dashboard keeps using `data.balance` as fechamento, but now `balance` is calculated closing.

- [ ] **Step 1: Rewrite opening/closing block**
- [ ] **Step 2: Reuse `ACCOUNT_CASH_SQL` instead of duplicated case**
- [ ] **Step 3: `yarn test` && `yarn build`**
- [ ] **Step 4: Commit** (se autorizado)

---

### Task 7: Frontend Contas + copy dashboard

**Files:**
- Modify: `frontend/src/pages/AccountsPage.tsx`
- Modify: `frontend/src/pages/DashboardPage.tsx` (comment/copy near saldo do mês ~100–217)

Contas:

- Form field `opening_balance` labeled **Saldo inicial**
- Display **Saldo atual** read-only from `a.balance` (API already computed)
- Create/edit: send `opening_balance`; do not send editable current balance for checking
- Helper text: `Saldo atual = inicial + lançamentos pagos`

Dashboard:

- Change comment/hint that says saldo = contas Santander âncora → saldo calculado

- [ ] **Step 1: AccountsPage UI**
- [ ] **Step 2: Dashboard copy**
- [ ] **Step 3: Commit** (se autorizado)

---

### Task 8: Living docs

**Files:**
- Modify: `docs/regras-de-negocio.md` §6 e §10
- Modify: `docs/especificacao.md` Contas / decisões
- Modify: `docs/context.md` if mentions âncora OFX as truth
- Modify: `README.md` / `README.en.md` only if still say balance anchor from OFX as primary

Text direction:

- Saldo das contas = calculado (`opening_balance` + caixa).
- Saldo inicial editável em Contas; saldo atual não.
- Import não define âncora.

- [ ] **Step 1: Update docs**
- [ ] **Step 2: Mark spec status `implementado`**
- [ ] **Step 3: Commit** (se autorizado)

---

### Task 9: Verification

- [ ] **Step 1:** `cd backend && yarn test`
- [ ] **Step 2:** Apply `013_account_opening_balance.sql` on the project Supabase (user/ops).
- [ ] **Step 3:** Manual: Contas shows calculated balance; edit only opening; import CSV → saldo muda pelo Σ; dashboard mês = fechamento calculado; target align to bank by adjusting **saldo inicial** once if needed (not “saldo atual”).

---

## Self-review (plan vs spec)

| Spec | Task |
|------|------|
| opening_balance + Σ | 1–3 |
| Migration backfill | 2 |
| Contas read-only + opening edit | 4, 7 |
| Import no ledger overwrite | 5 |
| Stop accountCash balance mutation | 5 |
| Dashboard/reports formulas | 6 |
| Docs | 8 |
| Cartão unchanged | 2, 4 |
| Success: post-migrate same numbers | 2 backfill + 9 |
