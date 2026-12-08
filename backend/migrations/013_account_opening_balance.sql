-- Saldo calculado: opening_balance + Σ caixa. Backfill preserva o saldo atual.
alter table fluxo_accounts
  add column if not exists opening_balance numeric not null default 0;

-- Conta corrente: opening = balance − Σ caixa histórica em txs desta account_id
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
