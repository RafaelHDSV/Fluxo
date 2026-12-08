# Fluxo — saldo calculado (fim da âncora editável)

**Data:** 2026-12-07  
**Status:** implementado  
**Origem:** após import CSV Santander, extrato batia nas txs mas saldo do mês (5.448,55) ≠ disponível no banco (5.460,93); âncora manual/import sem `Saldo`

**Relacionado:** `2026-12-07-santander-csv-import-reactivation-design.md` (CSV sem atualizar âncora — agora a âncora deixa de ser a verdade)

## Problema

O “saldo do mês” no período atual é `sum(fluxo_accounts.balance)` (âncora). Importação CSV só cria lançamentos e **não** mexe nessa âncora. O usuário precisa editar Contas para alinhar ao banco — indesejável. Decisão: **saldo = cálculo**, não número fixo.

## Decisões

| Tema | Decisão |
|------|---------|
| Fonte da verdade | `opening_balance` + Σ movimentos de caixa |
| Contas UI | Saldo atual **somente leitura**; edita só **saldo inicial** |
| Ponto de partida | Um saldo inicial por conta corrente (não usar `Saldo` do CSV como rotina) |
| Import CSV/OFX | Só txs; **não** sobrescrever saldo via LEDGERBAL/`Saldo` |
| `accountCash` mutando `balance` | Parar; display/API usam cálculo |
| Cartão | Fora do saldo calculado de corrente (inalterado nesta rodada) |

## Modelo

### O que entra no Σ caixa

Por conta **de funding** (corrente; nunca cartão como âncora de display):

- `income` / `adjustment`: `+amount`
- `expense` com `paid = true`: `−amount` (débito ou crédito pago na corrente de pagamento)
- Transferências de caixinha (aporte/resgate) no mesmo critério já usado hoje para mover caixa

Não entra: despesa não paga.

### Fórmulas

- **Saldo atual** = `opening_balance + Σ caixa (todas as datas)`
- **Abertura do período** = `opening_balance + Σ caixa com data efetiva < início`
- **Saldo do mês / fechamento do período** = `opening_balance + Σ caixa com data efetiva ≤ fim`
- **Data efetiva:** a mesma já usada em reports/dashboard (compra vs `due_date` no crédito).

Substituir a regra atual do dashboard (`balancesAnchored ? account.balance : …`) por essas fórmulas no período corrente e histórico (sem `NaN` por “falta de âncora”).

## Arquitetura

1. **Migration** — `opening_balance numeric` em `fluxo_accounts` (default 0). Backfill contas não-cartão:  
   `opening_balance = balance − Σ caixa histórica da conta (funding)`.  
   Após backfill, saldo calculado = `balance` antigo.
2. **`accountBalance.ts` (ou equivalente)** — funções: `cashDelta(row)`, `sumCash(userId, accountId, beforeExclusive? | throughInclusive?)`, `computedBalance(...)`. Testes unitários primeiro (TDD).
3. **API Contas** — GET devolve `opening_balance` + `balance` **calculado** (não a coluna crua). PATCH permite `opening_balance`; **rejeita** ou ignora alteração de `balance` como âncora.
4. **CRUD txs / paid / goals** — remover `applyAccountBalanceDelta` / funding updates que existem só para manter a coluna; opcionalmente zerar ou ignorar coluna `balance`.
5. **Import commit** — remover (ou neutralizar) update por `ledger_balance` / LEDGERBAL.
6. **Reports / dashboard BFF** — `openingBalance` e `balance` (fechamento) via cálculo; `balancesAnchored` pode sair ou passar a significar “calculado a partir do ledger”.
7. **Frontend Contas** — input saldo inicial; saldo atual read-only. Dashboard/relatórios consomem os novos campos sem assumir âncora OFX.
8. **Docs** — `regras-de-negocio`, `especificacao`, `context`, README: âncora editável → saldo calculado + saldo inicial.

## Migração de comportamento (usuário)

No deploy: saldos **não saltam** (backfill preserva o número atual). Em seguida o usuário ajusta **saldo inicial** se quiser que o calculado bata com o banco (ex.: após import recente, pode ser necessário um ajuste pontual do inicial — não reeditar “saldo atual”).

## Fora de escopo

- Sugerir/aplicar automaticamente `Saldo` do CSV
- Open Finance
- Reformular fatura/cartão além do necessário para funding
- Apagar coluna `balance` do Postgres (pode permanecer como legado não lido; drop opcional depois)

## Critério de sucesso

- Saldo do mês e saldo em Contas = fórmulas acima, sem edição de “saldo atual”.
- Importar CSV altera o saldo **somente** porque as txs entram no Σ.
- Após migração, saldos iguais aos pré-migração até o usuário mudar `opening_balance` ou lançamentos.
- `yarn test` cobre cálculo + backfill invariant + import sem update de balance.
