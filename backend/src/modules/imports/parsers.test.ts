import assert from 'node:assert/strict'
import { buildDedupeHash, normalizeDescription } from '../../lib/money.js'
import { looksLikeSantanderCsv, parseCsv, parseOfx, parseSantanderCsv } from './parsers.js'

const csv = `Data;Descrição;Valor
01/08/2026;Uber Trip;45,90
02/08/2026;Salário;5000,00`

const rows = parseCsv(csv)
assert.equal(rows.length, 2)
assert.equal(rows[0].description, 'Uber Trip')
assert.equal(rows[0].amount, 45.9)

const ofx = `
OFXHEADER:100
<OFX><BANKMSGSRSV1><STMTTRNRS><STMTRS><BANKTRANLIST>
<STMTTRN>
<TRNTYPE>DEBIT
<DTPOSTED>20260801
<TRNAMT>-12.50
<FITID>ABC123
<MEMO>Cafe
</STMTTRN>
</BANKTRANLIST></STMTRS></STMTTRNRS></BANKMSGSRSV1></OFX>`

const ofxRows = parseOfx(ofx)
assert.equal(ofxRows.length, 1)
assert.equal(ofxRows[0].external_fitid, 'ABC123')
assert.equal(ofxRows[0].type, 'expense')

assert.equal(normalizeDescription('  Café  Uber '), 'cafe uber')
const h1 = buildDedupeHash({
  userId: 'u1',
  date: '2026-08-01',
  amount: 10,
  description: 'Test',
  accountId: 'a1',
})
const h2 = buildDedupeHash({
  userId: 'u1',
  date: '2026-08-01',
  amount: 10,
  description: 'test',
  accountId: 'a1',
})
assert.equal(h1, h2)

const fitJul = buildDedupeHash({
  userId: 'u1',
  date: '2026-07-08',
  amount: 19.89,
  description: 'Seguro',
  accountId: 'a1',
  fitid: '046243',
})
const fitAgo = buildDedupeHash({
  userId: 'u1',
  date: '2026-08-10',
  amount: 19.89,
  description: 'Seguro',
  accountId: 'a1',
  fitid: '046243',
})
assert.notEqual(fitJul, fitAgo)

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
assert.equal((sRows[0].raw as Record<string, string>)['Saldo'], 'R$ 5.460,93')

const viaParseCsv = parseCsv(santanderCsv)
assert.equal(viaParseCsv.length, 3)
assert.equal(viaParseCsv[0].type, 'income')

console.log('parsers.test.ts ok')
