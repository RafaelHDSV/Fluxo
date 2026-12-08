# Santander CSV import reactivation Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Reativar a importação mensal do extrato CSV Santander (auto-detect + parse + copy/docs), permitindo importar o arquivo exportado sem alterar o saldo da conta.

**Architecture:** Função `parseSantanderCsv` em `parsers.ts`; `parseCsv` detecta o formato (linha `Lançamentos:` + header `Data`/`Descrição`/`Valor`) e delega. Preview/stepper/dedupe/commit existentes permanecem; CSV não define `ledger_balance`. UI e docs voltam a tratar CSV Santander como ritual mensal.

**Tech Stack:** Node ESM + Express BFF, `tsx` tests (assert), React/Vite front, docs em `docs/` + README pt/en.

## Global Constraints

- Coluna `Saldo` do CSV: **ignorar** (sem âncora).
- Commit CSV: **só** cria `fluxo_transactions`; **não** atualiza `fluxo_accounts.balance`.
- OFX + `LEDGERBAL`: **não mudar** nesta rodada.
- Descrição: `Descrição — Detalhe` se detalhe não vazio; senão só `Descrição`.
- Tipo: sinal de `Valor` (`-`/`(` → expense; positivo → income).
- Spec: `docs/superpowers/specs/2026-12-07-santander-csv-import-reactivation-design.md`
- Commits: só quando o usuário pedir (regra do repo); passos de commit abaixo ficam opcionais até autorização.

## File map

| File | Responsibility |
|------|----------------|
| `backend/src/modules/imports/parsers.ts` | `looksLikeSantanderCsv`, `parseSantanderCsv`, `parseCsv` delega |
| `backend/src/modules/imports/parsers.test.ts` | Fixture Santander + regressões |
| `backend/src/modules/imports/importsRoutes.ts` | Erro 400 se CSV Santander sem lançamentos |
| `frontend/src/pages/ImportsPage.tsx` | Copy do ritual CSV |
| `frontend/src/config/authPresentation.ts` | Benefit text |
| `frontend/src/components/auth/AuthProductIllustration.tsx` | Label ilustração |
| `docs/regras-de-negocio.md`, `especificacao.md`, `context.md` | Tirar legado; ritual CSV |
| `README.md`, `README.en.md` | Pitch CSV Santander |

---

### Task 1: Parser Santander CSV (TDD)

**Files:**
- Modify: `backend/src/modules/imports/parsers.ts`
- Test: `backend/src/modules/imports/parsers.test.ts`

**Interfaces:**
- Produces: `export function looksLikeSantanderCsv(content: string): boolean`
- Produces: `export function parseSantanderCsv(content: string): ParsedRow[]`
- Produces: `parseCsv` chama `parseSantanderCsv` quando `looksLikeSantanderCsv` é true (ignora `mapping` nesse ramo)

- [ ] **Step 1: Write the failing test**

Append to `parsers.test.ts` (keep existing assertions). Use a trimmed fixture from the real export:

```ts
import { parseCsv, parseOfx, looksLikeSantanderCsv, parseSantanderCsv } from './parsers.js'

const santanderCsv = `Extrato de conta corrente
Cliente;Rafael
Agência;2277
Conta;01.006810.8
Período do extrato;08/11/2026 a 07/12/2026

Lançamentos:
Data;Descrição;Detalhe;Valor;Saldo
07/12/2026;Pix recebido;Alan Cardoso Madeira Dos;R$ 50,00;R$ 5.460,93
02/12/2026;Pix enviado;Tuna Pagamentos Ltda;-R$ 116,80;R$ 709,69
25/11/2026;Resgate cdb/rdb;;R$ 500,00;R$ 657,83
`

assert.equal(looksLikeSantanderCsv(santanderCsv), true)
assert.equal(looksLikeSantanderCsv('Data;Descrição;Valor\n01/08/2026;Uber;45,90'), false)

const sRows = parseSantanderCsv(santanderCsv)
assert.equal(sRows.length, 3)
assert.equal(sRows[0].date, '2026-12-07')
assert.equal(sRows[0].description, 'Pix recebido — Alan Cardoso Madeira Dos')
assert.equal(sRows[0].amount, 50)
assert.equal(sRows[0].type, 'income')
assert.equal(sRows[1].description, 'Pix enviado — Tuna Pagamentos Ltda')
assert.equal(sRows[1].amount, 116.8)
assert.equal(sRows[1].type, 'expense')
assert.equal(sRows[2].description, 'Resgate cdb/rdb')
assert.equal(sRows[2].type, 'income')
// Saldo may remain in raw for audit; it must never become ledger_balance (routes keep null for CSV)
assert.equal((sRows[0].raw as Record<string, string>)['Saldo'], 'R$ 5.460,93')

const viaParseCsv = parseCsv(santanderCsv)
assert.equal(viaParseCsv.length, 3)
assert.equal(viaParseCsv[0].type, 'income')
```

Keep the existing generic CSV + OFX + dedupe asserts unchanged (regression).

- [ ] **Step 2: Run test to verify it fails**

Run: `cd backend && yarn tsx src/modules/imports/parsers.test.ts`  
Expected: FAIL (missing exports / wrong parse of preamble)

- [ ] **Step 3: Write minimal implementation**

In `parsers.ts`:

```ts
export function looksLikeSantanderCsv(content: string): boolean {
  const lines = content.replace(/^\uFEFF/, '').split(/\r?\n/)
  const lancIdx = lines.findIndex((l) => /^lan[cç]amentos:\s*$/i.test(l.trim()))
  if (lancIdx < 0 || lancIdx + 1 >= lines.length) return false
  const header = lines[lancIdx + 1]
  if (!header.includes(';')) return false
  const headers = header.split(';').map((h) => h.trim().replace(/^"|"$/g, ''))
  const hasData = headers.some((h) => /^data$/i.test(h))
  const hasDesc = headers.some((h) => /desc/i.test(h))
  const hasValor = headers.some((h) => /^valor$/i.test(h))
  return hasData && hasDesc && hasValor
}

export function parseSantanderCsv(content: string): ParsedRow[] {
  const lines = content.replace(/^\uFEFF/, '').split(/\r?\n/)
  const lancIdx = lines.findIndex((l) => /^lan[cç]amentos:\s*$/i.test(l.trim()))
  if (lancIdx < 0) return []
  const headerLine = lines[lancIdx + 1] || ''
  const headers = headerLine.split(';').map((h) => h.trim().replace(/^"|"$/g, ''))
  const idx = {
    date: headers.findIndex((h) => /^data$/i.test(h)),
    description: headers.findIndex((h) => /^descri/i.test(h)),
    detail: headers.findIndex((h) => /^detalhe$/i.test(h)),
    amount: headers.findIndex((h) => /^valor$/i.test(h)),
  }
  if (idx.date < 0 || idx.description < 0 || idx.amount < 0) return []

  return lines
    .slice(lancIdx + 2)
    .filter((l) => l.trim().length > 0)
    .map((line): ParsedRow => {
      const cols = line.split(';').map((c) => c.trim().replace(/^"|"$/g, ''))
      const amountRaw = cols[idx.amount] || '0'
      const signed = amountRaw.includes('-') || amountRaw.trim().startsWith('(')
      const amount = parseBrAmount(amountRaw)
      const desc = cols[idx.description] || 'Sem descrição'
      const detail = idx.detail >= 0 ? (cols[idx.detail] || '').trim() : ''
      const description = detail ? `${desc} — ${detail}` : desc
      return {
        date: parseDate(cols[idx.date] || ''),
        description,
        amount,
        type: signed ? 'expense' : 'income',
        external_fitid: null,
        raw: Object.fromEntries(headers.map((h, i) => [h, cols[i]])),
      }
    })
    .filter((r) => r.date && r.amount > 0)
}
```

At the start of `parseCsv`:

```ts
export function parseCsv(content: string, mapping?: Partial<Record<string, string>>): ParsedRow[] {
  if (looksLikeSantanderCsv(content)) return parseSantanderCsv(content)
  // ... existing generic path unchanged
}
```

Do **not** change `parseOfx` / `parseOfxLedgerBalance`.

- [ ] **Step 4: Run test to verify it passes**

Run: `cd backend && yarn tsx src/modules/imports/parsers.test.ts`  
Expected: `parsers.test.ts ok`

- [ ] **Step 5: Commit** (only if user authorized)

```bash
git add backend/src/modules/imports/parsers.ts backend/src/modules/imports/parsers.test.ts
git commit -m "feat(imports): parse Santander CSV extrato with preamble and Detalhe"
```

---

### Task 2: Preview error when Santander has zero lançamentos

**Files:**
- Modify: `backend/src/modules/imports/importsRoutes.ts` (preview handler, ~lines 21–26)

**Interfaces:**
- Consumes: `looksLikeSantanderCsv`, `parseCsv` from `./parsers.js`

- [ ] **Step 1: Add guard after parse**

Update import:

```ts
import { looksLikeSantanderCsv, parseCsv, parseOfx, parseOfxLedgerBalance } from './parsers.js'
```

After `const parsed = ...`:

```ts
  const parsed = isOfx ? parseOfx(content) : parseCsv(content, mapping)
  const ledgerBalance = isOfx ? parseOfxLedgerBalance(content) : null

  if (!isOfx && looksLikeSantanderCsv(content) && parsed.length === 0) {
    return res.status(400).json({ error: 'Nenhum lançamento encontrado' })
  }
```

No change to commit path or ledger overwrite logic.

- [ ] **Step 2: Smoke-check parsers still pass**

Run: `cd backend && yarn tsx src/modules/imports/parsers.test.ts`  
Expected: ok

- [ ] **Step 3: Commit** (only if user authorized)

```bash
git add backend/src/modules/imports/importsRoutes.ts
git commit -m "fix(imports): reject empty Santander CSV preview"
```

---

### Task 3: UI / auth copy — ritual CSV Santander

**Files:**
- Modify: `frontend/src/pages/ImportsPage.tsx` (~271, ~301)
- Modify: `frontend/src/config/authPresentation.ts` (benefit[0].text)
- Modify: `frontend/src/components/auth/AuthProductIllustration.tsx` (~324–326)

- [ ] **Step 1: Update ImportsPage copy**

Replace subtitle / file label roughly:

- Description: `Extrato CSV do Santander (exportação mensal), revisão passo a passo e regras de nome/categoria.`
- Label: `Arquivo CSV ou OFX`  
- Keep `accept` as-is unless it already lists `.csv,.ofx` — if missing, set `accept=".csv,.ofx,text/csv"`.

- [ ] **Step 2: Update auth pitch**

`authPresentation.ts`:

```ts
text: 'Importação mensal do extrato CSV (Santander)',
```

`AuthProductIllustration.tsx`:

```tsx
<p className="text-sm font-semibold text-foreground">Extrato CSV</p>
<p className="text-xs text-muted-foreground">Importação mensal · Santander</p>
```

- [ ] **Step 3: Quick visual check**

Run front if already up (`yarn dev` at repo root); open `/imports` and `/login` — copy should mention CSV, not OFX-first.

- [ ] **Step 4: Commit** (only if user authorized)

```bash
git add frontend/src/pages/ImportsPage.tsx frontend/src/config/authPresentation.ts frontend/src/components/auth/AuthProductIllustration.tsx
git commit -m "docs(ui): pitch monthly Santander CSV import again"
```

---

### Task 4: Living docs + README

**Files:**
- Modify: `docs/regras-de-negocio.md` (regra 6 e 10)
- Modify: `docs/especificacao.md` (tabela capacidades + decisão 5)
- Modify: `docs/context.md` (parágrafo produto + estado se citar só OFX)
- Modify: `README.md`, `README.en.md` (tagline / tabela / how-to / caption importações)

- [ ] **Step 1: regras-de-negocio**

Regra 6 → algo na linha de:

`**Entrada de dados:** lançamento **manual** no dia a dia; **importação mensal CSV Santander** (OFX genérico permanece como fallback técnico). Coluna Saldo do CSV não atualiza a âncora da conta.`

Regra 10 → deixar âncora = edição manual em Contas; OFX `LEDGERBAL` só se importar OFX (inalterado); não mencionar CSV Saldo como âncora.

- [ ] **Step 2: especificacao + context**

- Importações: `CSV Santander (ritual mensal); CSV/OFX genérico fallback; regras; preview + stepper`
- Decisão 5: `Lançamento manual no dia a dia; importação CSV Santander no fechamento do mês`
- Contas: saldo âncora editável; `LEDGERBAL` só OFX (sem mudança)
- `context.md`: trocar “importação mensal OFX (Santander)” → “importação mensal CSV (Santander)”

- [ ] **Step 3: README pt + en**

Alinhar pitch:

- Tagline: dashboard, **CSV** e orçamentos (não OFX-first)
- Problema/solução: “aceita o CSV que você exporta no Santander”
- Tabela: **Importação CSV** — extrato mensal Santander, preview e regras; OFX como fallback
- Caption screenshots: CSV Santander e regras de nome
- Mirror the same intent in `README.en.md`

- [ ] **Step 4: Commit** (only if user authorized)

```bash
git add docs/regras-de-negocio.md docs/especificacao.md docs/context.md README.md README.en.md
git commit -m "docs: reactivate Santander CSV import as monthly ritual"
```

---

### Task 5: End-to-end verification with the real file

**Files:** none (manual / script smoke)

- [ ] **Step 1: Unit suite**

Run: `cd backend && yarn test`  
Expected: all scripts ok (parsers + demais)

- [ ] **Step 2: Manual import**

Com app rodando: Importações → conta corrente → upload  
`ofx/extrato_08-11-2026_a_07-12-2026_1796691840826.csv`  
Conferir: créditos como receita, débitos como despesa, `Descrição — Detalhe`, dedupe se reimportar, **saldo da conta inalterado** após commit.

- [ ] **Step 3: Mark spec status** (optional)

In the design spec header, set status to `implementado` when done.

---

## Self-review (plan vs spec)

| Spec requirement | Task |
|------------------|------|
| Auto-detect Santander CSV | Task 1 |
| Skip preamble / Lançamentos | Task 1 |
| Descrição — Detalhe | Task 1 |
| Sign → income/expense | Task 1 |
| Ignore Saldo as ledger | Task 1 + 2 (ledger null) + constraints |
| Commit txs only, no balance | unchanged commit; Task 5 verifies |
| Empty → clear error | Task 2 |
| UI/docs ritual CSV | Tasks 3–4 |
| OFX unchanged | Task 1 notes + constraints |
| TDD + regression | Task 1 |
