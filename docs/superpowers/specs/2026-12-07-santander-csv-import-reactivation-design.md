# Fluxo — reativação da importação CSV Santander

**Data:** 2026-12-07  
**Status:** implementado  
**Origem:** Santander voltou a exportar extrato; amostra `ofx/extrato_08-11-2026_a_07-12-2026_1796691840826.csv`

## Contexto

A importação CSV/OFX foi tratada como legado após o Santander remover a exportação. O extrato CSV voltou; o `parseCsv` atual assume header na primeira linha e não cobre preâmbulo, `Detalhe`, valores `R$`/`-R$` nem a postura de produto (ritual mensal).

## Decisões

| Tema | Decisão |
|------|---------|
| Escopo | Reativar importação como ritual mensal (parser + copy/docs/UI) |
| Formato principal | CSV Santander (auto-detect); CSV genérico e OFX como fallback |
| Texto da tx | `Descrição — Detalhe` se detalhe não vazio; senão só `Descrição` |
| Tipo | Sinal de `Valor`: positivo = receita; negativo = despesa |
| Coluna `Saldo` | Ignorar (sem âncora; histórico de problemas com LEDGERBAL) |
| Saldo da conta no commit | Não alterar — só criar transações |
| Dia a dia | Continua lançamento manual |

## Arquitetura

Unidade nova/ajustada: detecção + parse do CSV Santander dentro do módulo de imports (`parsers.ts`), reutilizando preview → stepper → regras de rename → dedupe → commit já existentes.

```
upload → detect (OFX | Santander CSV | CSV genérico)
       → parse rows (+ ledger_balance só OFX)
       → preview / regras / dedupe
       → commit → fluxo_transactions only
```

### Componentes

1. **`parseSantanderCsv`** — função dedicada em `parsers.ts`; `parseCsv` detecta o formato e delega. Localiza header após `Lançamentos:`; mapeia colunas; monta descrição; tipa por sinal; não lê `Saldo`.
2. **`importsRoutes` preview** — continua chamando `parseCsv` / `parseOfx`; para Santander, `ledger_balance` fica null.
3. **Commit** — inalterado no essencial: inserts com `paid=true`, `payment_method=debit`; CSV não dispara update de saldo. Caminho OFX + `LEDGERBAL` **não muda** nesta rodada.
4. **UI/copy** — `ImportsPage`, `authPresentation` (e afins): pitch = exportar CSV no Santander e importar; OFX não é o ritual.
5. **Docs** — `regras-de-negocio`, `especificacao`, `context`, README: tirar “legado/descontinuado”; âncora de saldo = edição manual em Contas.

### Detecção Santander

Critérios mínimos (todos):

- Existe linha `Lançamentos:` (case-insensitive, trim).
- Próxima linha de header com `;` e colunas reconhecíveis `Data`, `Descrição` (ou variante), `Valor`.

Caso contrário → `parseCsv` genérico (primeira linha = header).

### Normalização de valor

- Aceitar `R$ 50,00`, `-R$ 116,80`, formas já suportadas pelo `parseBrAmount`.
- Negativo (hífen ou parênteses) → `expense`; positivo → `income` (não exigir `+` prefix).

### Erros

- Após header Santander, zero linhas de lançamento válidas → erro claro no preview (“nenhum lançamento encontrado”).
- Demais falhas: comportamento atual da rota.

## Fora de escopo

- Usar a coluna `Saldo` do CSV como âncora da conta.
- Alterar ou remover o caminho OFX `LEDGERBAL` (fica como está).
- Ajustar saldo da conta por delta no commit do import CSV.
- Open Finance / PDF de fatura.
- Remover suporte OFX.

## Testes

TDD no parser com fixture baseada no CSV real:

- Pula preâmbulo; concatena detalhe; income/expense pelo sinal; detalhe vazio; sem ledger.
- Regressão: CSV genérico mínimo e OFX mínimo.

## Critério de sucesso

Importar o arquivo exportado dos últimos 30 dias pelo fluxo Importações (preview → revisão → commit), com tipos e descrições corretos, sem alterar o saldo da conta.
