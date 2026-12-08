-- Saldo calculado: opening_balance + Σ caixa atribuído à conta.
-- Projeto: https://supabase.com/dashboard/project/vexgvejsimlfenyboszy
-- Idempotente: pode reexecutar o UPDATE para corrigir backfill antigo.
alter table public.fluxo_accounts
  add column if not exists opening_balance numeric not null default 0;

-- opening = balance persistido − Σ caixa da conta (inclui despesa paga no cartão
-- atribuída à corrente de funding — mesma regra de accountBalance.sumAccountCash).
update public.fluxo_accounts a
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
  from public.fluxo_transactions t
  join public.fluxo_accounts ta on ta.id = t.account_id and ta.user_id = t.user_id
  where t.user_id = a.user_id
    and (
      t.account_id = a.id
      or (
        ta.type = 'credit_card'
        and t.type = 'expense'
        and t.paid = true
        and a.id = (
          select c.id from public.fluxo_accounts c
          where c.user_id = a.user_id and c.archived = false and c.type <> 'credit_card'
          order by case when c.name ilike '%santander%' then 0 else 1 end, c.name
          limit 1
        )
      )
    )
), 0)
where a.type <> 'credit_card';

update public.fluxo_accounts set opening_balance = 0 where type = 'credit_card';
