# Regras de negócio

> **Para que serve:** algoritmos e regras do domínio que a IA não deve reinventar
> **Fonte da verdade:** módulos de domínio no código
> **Relacionados:** [especificacao](especificacao.md) · [api](api.md) · [banco-de-dados](banco-de-dados.md)

## Regras

1. Auth obrigatória (Supabase e-mail/senha)
2. Express BFF + Supabase Postgres
3. Moeda BRL; **Open Finance fora** (custo de agregador)
4. Gráficos: Apache ECharts
5. Tailwind + shadcn com tema dark/light
6. **Entrada de dados:** lançamento **manual** no dia a dia; **importação mensal CSV Santander** (OFX genérico permanece como fallback técnico). Importação só cria lançamentos — o saldo acompanha pelo cálculo.
7. Orçamentos = categorias + metas de gasto; **regras de rename/categoria ficam em Importações**
8. Investimentos = ex-Metas (`fluxo_goals`) — caixinhas com progresso (CRUD em Investimentos); aporte/resgate via **transferência** com `goal_id` + `goal_direction` — **não** entra em Despesas/Receitas; move o saldo da conta (âncora)
9. Notion foi carga inicial histórica; **não é fonte operacional**
10. **Saldo das contas correntes é calculado:** `opening_balance` (editável em Contas) + Σ caixa (receita/ajuste; despesa **paga**; transferências de caixinha). Saldo atual é **somente leitura**. Importação/OFX **não** sobrescreve saldo. No crédito, despesa paga conta no funding da corrente. Abertura do período = inicial + caixa antes do início; fechamento / saldo do mês = inicial + caixa até o fim (data efetiva).
11. Importaç
