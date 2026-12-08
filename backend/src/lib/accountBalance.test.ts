import assert from 'node:assert/strict'
import {
  ACCOUNT_CASH_SQL,
  computedBalance,
  openingBalanceForBackfill,
} from './accountBalance.js'

assert.equal(computedBalance(1000, 50), 1050)
assert.equal(computedBalance(1000, -120.5), 879.5)
assert.equal(openingBalanceForBackfill(5448.55, 100), 5348.55)
assert.equal(computedBalance(openingBalanceForBackfill(5448.55, 200), 200), 5448.55)
assert.match(ACCOUNT_CASH_SQL, /paid = true/)
assert.match(ACCOUNT_CASH_SQL, /from_goal/)
console.log('accountBalance.test.ts ok')
