import { Router } from 'express'
import { getAccountComputedBalance } from '../../lib/accountBalance.js'
import { query, queryOne } from '../../lib/db.js'
import { toNumber } from '../../lib/money.js'
import { T } from '../../lib/tables.js'
import { requireAuth } from '../../middleware/auth.js'

const router = Router()
router.use(requireAuth)

async function withComputedBalance<T extends Record<string, unknown>>(
  userId: string,
  row: T | null,
): Promise<T | null> {
  if (!row) return null
  const id = String(row.id)
  const type = String(row.type ?? '')
  if (type === 'credit_card') {
    return {
      ...row,
      opening_balance: toNumber(row.opening_balance as string | number | undefined),
      balance: toNumber(row.balance as string | number | undefined),
    }
  }
  const balance = await getAccountComputedBalance(userId, id)
  return {
    ...row,
    opening_balance: toNumber(row.opening_balance as string | number | undefined),
    balance,
  }
}

router.get('/', async (req, res) => {
  const rows = await query<Record<string, unknown>>(
    `select * from ${T.accounts} where user_id = $1 and archived = false order by name`,
    [req.userId],
  )
  const out = []
  for (const row of rows) {
    out.push(await withComputedBalance(req.userId!, row))
  }
  res.json(out)
})

router.post('/', async (req, res) => {
  const {
    name,
    type,
    balance = 0,
    opening_balance = 0,
    credit_limit,
    due_day,
    closing_day,
    color,
  } = req.body ?? {}
  if (!name || !type) {
    return res.status(400).json({ error: 'name e type são obrigatórios' })
  }

  const isCard = type === 'credit_card'
  const storedBalance = isCard ? balance : 0
  const storedOpening = isCard ? 0 : Number(opening_balance) || 0

  const row = await queryOne<Record<string, unknown>>(
    `insert into ${T.accounts}
      (user_id, name, type, balance, opening_balance, credit_limit, due_day, closing_day, color)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9)
     returning *`,
    [
      req.userId,
      name,
      type,
      storedBalance,
      storedOpening,
      credit_limit ?? null,
      due_day ?? null,
      closing_day ?? null,
      color ?? null,
    ],
  )
  res.status(201).json(await withComputedBalance(req.userId!, row))
})

router.put('/:id', async (req, res) => {
  const existing = await queryOne<{ type: string }>(
    `select type from ${T.accounts} where id = $1 and user_id = $2`,
    [req.params.id, req.userId],
  )
  if (!existing) return res.status(404).json({ error: 'Conta não encontrada' })

  const { name, type, balance, opening_balance, credit_limit, due_day, closing_day, color, archived } =
    req.body ?? {}
  const isCard = (type ?? existing.type) === 'credit_card'

  const row = await queryOne<Record<string, unknown>>(
    `update ${T.accounts} set
      name = coalesce($3, name),
      type = coalesce($4, type),
      balance = case when $11::boolean then coalesce($5, balance) else balance end,
      opening_balance = case when $11::boolean then opening_balance else coalesce($12, opening_balance) end,
      credit_limit = coalesce($6, credit_limit),
      due_day = coalesce($7, due_day),
      closing_day = coalesce($8, closing_day),
      color = coalesce($9, color),
      archived = coalesce($10, archived)
     where id = $1 and user_id = $2
     returning *`,
    [
      req.params.id,
      req.userId,
      name ?? null,
      type ?? null,
      isCard ? (balance ?? null) : null,
      credit_limit ?? null,
      due_day ?? null,
      closing_day ?? null,
      color ?? null,
      archived ?? null,
      isCard,
      isCard ? null : opening_balance ?? null,
    ],
  )
  if (!row) return res.status(404).json({ error: 'Conta não encontrada' })
  res.json(await withComputedBalance(req.userId!, row))
})

router.delete('/:id', async (req, res) => {
  const row = await queryOne(
    `update ${T.accounts} set archived = true where id = $1 and user_id = $2 returning id`,
    [req.params.id, req.userId],
  )
  if (!row) return res.status(404).json({ error: 'Conta não encontrada' })
  res.status(204).send()
})

export default router
