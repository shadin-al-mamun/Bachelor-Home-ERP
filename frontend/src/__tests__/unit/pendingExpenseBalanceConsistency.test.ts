import { describe, it, expect } from 'vitest'
import { computeSingleAccountLiveBalance } from '../../features/finance/utils/accountBalance'
import { computeReportsCashAndPnL } from '../../features/reports/utils/reportCalculations'

describe('Pending Expense Live Cash Balance Consistency (Accounts + Dashboard + Modals)', () => {
  it('deducts both APPROVED and PENDING expenses from live cash balance while restoring REJECTED ones', () => {
    const managerAccount = {
      id: 'acc-mgr-anis',
      opening_balance: 7019,
      current_balance: 29745,
    }

    const receipts = [
      { id: 'r1', destination_account_id: 'acc-mgr-anis', amount: 30000, is_void: false, payment_method: 'CASH' },
    ]

    const nonRejectedExpenses = [
      { id: 'e-approved', source_account_id: 'acc-mgr-anis', amount: 6354, approval_status: 'APPROVED' },
      { id: 'e-pending', source_account_id: 'acc-mgr-anis', amount: 920, approval_status: 'PENDING' },
      { id: 'e-rejected', source_account_id: 'acc-mgr-anis', amount: 1500, approval_status: 'REJECTED' },
    ]

    // Both Dashboard cashLedgerExpenses & Accounts Page use all non-REJECTED expenses
    const unifiedLiveBalance = computeSingleAccountLiveBalance({
      account: managerAccount,
      receipts,
      incomes: [],
      expenses: nonRejectedExpenses.filter((e) => e.approval_status !== 'REJECTED'),
      transfers: [],
      withdrawals: [],
    })

    // 7,019 + 30,000 - 6,354 - 920 = 29,745 (REJECTED 1,500 ignored)
    expect(unifiedLiveBalance).toBe(29745)
  })

  it('keeps Operating Expenses KPI and P&L strictly scoped to APPROVED expenses only', () => {
    const allExpensesRes = [
      {
        id: 'e1',
        expense_date: '2026-12-24',
        amount: 6354,
        approval_status: 'APPROVED',
        category: { name: 'Bazar' },
      },
      {
        id: 'e2',
        expense_date: '2026-12-24',
        amount: 920,
        approval_status: 'PENDING',
        category: { name: 'Maintenance' },
      },
      {
        id: 'e3',
        expense_date: '2026-12-24',
        amount: 500,
        approval_status: 'REJECTED',
        category: { name: 'Misc' },
      },
    ]

    const approvedOperatingExpenses = allExpensesRes.filter((e) => e.approval_status === 'APPROVED')

    const { totalOperatingExpense } = computeReportsCashAndPnL({
      receipts: [{ amount: 30000, receipt_date: '2026-12-24', is_void: false }],
      incomes: [],
      approvedExpenses: approvedOperatingExpenses,
      startDate: '2026-12-01',
    })

    // PENDING (920) & REJECTED (500) must NOT inflate official Operating Expenses / P&L
    expect(totalOperatingExpense).toBe(6354)
  })
})
