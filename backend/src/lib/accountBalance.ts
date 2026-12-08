import { query, queryOne } from './db.js'
import { effectiveDateSql } from './creditCycle.js'
import { toNumber } from './money.js'
import { T } from './tables.js'

/** Mesma expressão de caixa de `reportsRoutes` (income/ajuste/despesa paga/caixinhas). */
export const ACCOUNT_CASH_SQL = `case
         when type = 'income' then amount
         when type = 'adjustment' then amount
         when type = 'expense' and paid = true then -amount
         when type = 'transfer' and goal_id is not null
           and coalesce(goal_direction, 'to_goal') = 'from_goal' then amount
         when type = 'transfer' and goal_id is not null then -amount
         else 0 end`

const ACCOUNT_CASH_SQL_T = `case
         when t.type = 'income' then t.amount
         when t.type = 'adjustment' then t.amount
         when t.type = 'expense' and t.paid = true then -t.amount
         when t.type = 'transfer' and t.goal_id is not null
           and coalesce(t.goal_direction, 'to_goal') = 'from_goal' then t.amount
         when t.type = 'transfer' and t.goal_id is not null then -t.amount
         else 0 end`

export function computedBalance(openingBalance: number, cashSum: number): number {
  return openingBalance + cashSum
}

export function openingBalanceForBackfill(storedBalance: number, historicalCashSum: number): number {
  return storedBalance - historicalCashSum
}

type CashOpts = {
  beforeExclusive?: string
  throughInclusive?: string
}

function appendEffFilters(
  effSql: string,
  params: unknown[],
  opts?: CashOpts,
): string {
  const parts: string[] = []
  if (opts?.beforeExclusive) {
    params.push(opts.beforeExclusive)
    parts.push(`(${effSql})::date < $${params.length}::date`)
  }
  if (opts?.throughInclusive) {
    params.push(opts.throughInclusive)
    parts.push(`(${effSql})::date <= $${params.length}::date`)
  }
  return parts.length ? ` and ${parts.join(' and ')}` : ''
}

/** Σ caixa do usuário (todas as contas), com filtro opcional de data efetiva. */
export async function sumUserCash(userId: string, opts?: CashOpts): Promise<number> {
  const eff = effectiveDateSql()
  const params: unknown[] = [userId]
  const dateFilter = appendEffFilters(eff, params, opts)
  const row = await queryOne<{ sum: string }>(
    `select coalesce(sum(${ACCOUNT_CASH_SQL}), 0) as sum
     from ${T.transactions}
     where user_id = $1${dateFilter}`,
    params,
  )
  return toNumber(row?.sum)
}

/**
 * Σ caixa atribuído à conta corrente `accountId`.
 * Inclui txs da conta e despesas pagas no cartão cujo funding é esta conta
 * (mesma ordem de `resolveFundingAccountId`).
 */
export async function sumAccountCash(
  userId: string,
  accountId: string,
  opts?: CashOpts,
): Promise<number> {
  const eff = effectiveDateSql('t')
  const params: unknown[] = [userId, accountId]
  const dateFilter = appendEffFilters(eff, params, opts)

  const row = await queryOne<{ sum: string }>(
    `select coalesce(sum(${ACCOUNT_CASH_SQL_T}), 0) as sum
     from ${T.transactions} t
     join ${T.accounts} a on a.id = t.account_id and a.user_id = t.user_id
     where t.user_id = $1
       and (
         t.account_id = $2
         or (
           a.type = 'credit_card'
           and t.type = 'expense'
           and t.paid = true
           and $2 = (
             select c.id from ${T.accounts} c
             where c.user_id = $1 and c.archived = false and c.type <> 'credit_card'
             order by case when c.name ilike '%santander%' then 0 else 1 end, c.name
             limit 1
           )
         )
       )
       ${dateFilter}`,
    params,
  )
  return toNumber(row?.sum)
}

export async function getAccountComputedBalance(userId: string, accountId: string): Promise<number> {
  const acc = await queryOne<{ opening_balance: string; type: string; balance: string }>(
    `select coalesce(opening_balance, 0) as opening_balance, type, balance
     from ${T.accounts} where id = $1 and user_id = $2`,
    [accountId, userId],
  )
  if (!acc) return 0
  if (acc.type === 'credit_card') return toNumber(acc.balance)
  const cash = await sumAccountCash(userId, accountId)
  return computedBalance(toNumber(acc.opening_balance), cash)
}

export async function getUserComputedBalance(
  userId: string,
  opts?: CashOpts,
): Promise<number> {
  const accounts = await query<{ id: string; opening_balance: string }>(
    `select id, coalesce(opening_balance, 0) as opening_balance from ${T.accounts}
     where user_id = $1 and archived = false and type <> 'credit_card'`,
    [userId],
  )
  let total = 0
  for (const a of accounts) {
    const cash = await sumAccountCash(userId, a.id, opts)
    total += computedBalance(toNumber(a.opening_balance), cash)
  }
  return total
}

export async function sumUserOpeningBalances(userId: string): Promise<number> {
  const row = await queryOne<{ sum: string }>(
    `select coalesce(sum(opening_balance), 0) as sum from ${T.accounts}
     where user_id = $1 and archived = false and type <> 'credit_card'`,
    [userId],
  )
  return toNumber(row?.sum)
}
