import { isNonCashAccountReceipt } from '@/features/billing/api/useReceipts'
import type { FinancialAccount } from '@/types/database'

export interface AccountReceiptLike {
  destination_account_id?: string | null
  amount?: number | string | null
  is_void?: boolean | null
  payment_method?: string | null
  remarks?: string | null
  transaction_reference?: string | null
  items?: Array<{ description?: string | null }> | null
}

export interface AccountIncomeLike {
  destination_account_id?: string | null
  amount?: number | string | null
}

export interface AccountExpenseLike {
  source_account_id?: string | null
  amount?: number | string | null
  approval_status?: string | null
}

export interface AccountTransferLike {
  from_account_id?: string | null
  to_account_id?: string | null
  amount?: number | string | null
  status?: string | null
}

export interface AccountWithdrawalLike {
  source_account_id?: string | null
  amount?: number | string | null
  is_void?: boolean | null
}

/**
 * Computes an account's live cash balance from its opening balance and all
 * settled ledger inflows/outflows (cash receipts, other incomes, approved
 * expenses, and approved/completed internal transfers).
 *
 * Scoped purely by account ID so Super Admin and Manager always observe the
 * exact same balance on a given account regardless of who entered a voucher.
 */
export function computeSingleAccountLiveBalance(params: {
  account: Pick<FinancialAccount, 'id' | 'opening_balance' | 'current_balance'>
  receipts: AccountReceiptLike[]
  incomes: AccountIncomeLike[]
  expenses: AccountExpenseLike[]
  transfers: AccountTransferLike[]
  withdrawals?: AccountWithdrawalLike[]
}): number {
  const { account, receipts, incomes, expenses, transfers, withdrawals = [] } = params
  const accId = account.id
  const openBal = Number(account.opening_balance) || 0

  let hasActivity = openBal > 0
  let creditReceipts = 0
  for (const r of receipts) {
    if (r.destination_account_id === accId && !r.is_void && !isNonCashAccountReceipt(r)) {
      hasActivity = true
      creditReceipts += Number(r.amount) || 0
    }
  }

  let creditIncomes = 0
  for (const inc of incomes) {
    if (inc.destination_account_id === accId) {
      hasActivity = true
      creditIncomes += Number(inc.amount) || 0
    }
  }

  let creditTransfers = 0
  let debitTransfers = 0
  for (const t of transfers) {
    if (t.status === 'PENDING' || t.status === 'REJECTED') continue
    if (t.to_account_id === accId) {
      hasActivity = true
      creditTransfers += Number(t.amount) || 0
    }
    if (t.from_account_id === accId) {
      hasActivity = true
      debitTransfers += Number(t.amount) || 0
    }
  }

  let debitExpenses = 0
  for (const e of expenses) {
    if (e.source_account_id === accId && e.approval_status !== 'REJECTED') {
      hasActivity = true
      debitExpenses += Number(e.amount) || 0
    }
  }

  let debitWithdrawals = 0
  for (const w of withdrawals) {
    if (w.source_account_id === accId && !w.is_void) {
      hasActivity = true
      debitWithdrawals += Number(w.amount) || 0
    }
  }

  if (!hasActivity) {
    return Number(account.current_balance) || 0
  }

  const totalCredits = openBal + creditReceipts + creditIncomes + creditTransfers
  const totalDebits = debitExpenses + debitTransfers + debitWithdrawals
  return Math.max(0, totalCredits - totalDebits)
}
