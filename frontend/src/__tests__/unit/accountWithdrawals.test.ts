import { describe, it, expect } from 'vitest'
import { computeSingleAccountLiveBalance } from '../../features/finance/utils/accountBalance'
import { computeAccountLedger, type LedgerEntry } from '../../features/finance/FinancialAccountsPage'
import { computeReportsCashAndPnL } from '../../features/reports/utils/reportCalculations'

describe('Owner / Fund Withdrawals (Non-Expense Account Reduction)', () => {
  it('reduces live account balance by active withdrawals and ignores voided withdrawals', () => {
    const mainAccount = {
      id: 'acc-main',
      opening_balance: 10000,
      current_balance: 0,
    }
    const bankAccount = {
      id: 'acc-bank',
      opening_balance: 5000,
      current_balance: 0,
    }

    const receipts = [
      { destination_account_id: 'acc-main', amount: 40000, is_void: false },
    ]
    const expenses = [
      { source_account_id: 'acc-main', amount: 10000, approval_status: 'APPROVED' },
    ]
    const withdrawals = [
      { source_account_id: 'acc-main', amount: 15000, is_void: false },
      { source_account_id: 'acc-main', amount: 5000, is_void: true }, // voided must not deduct
    ]

    const mainBal = computeSingleAccountLiveBalance({
      account: mainAccount,
      receipts,
      incomes: [],
      expenses,
      transfers: [],
      withdrawals,
    })

    const bankBal = computeSingleAccountLiveBalance({
      account: bankAccount,
      receipts,
      incomes: [],
      expenses,
      transfers: [],
      withdrawals,
    })

    // 10,000 + 40,000 - 10,000 - 15,000 = 25,000
    expect(mainBal).toBe(25000)
    // Bank untouched
    expect(bankBal).toBe(5000)
  })

  it('tracks withdrawal debits in computeAccountLedger with accurate running balance', () => {
    const rawEntries: LedgerEntry[] = [
      {
        id: 'open-1',
        date: '2026-12-01T00:00:00Z',
        accountId: 'acc-main',
        accountName: 'Hostel Main Account',
        type: 'OPENING',
        typeLabel: 'প্রারম্ভিক ব্যালেন্স (Opening)',
        referenceNo: 'OPENING',
        description: 'Opening',
        credit: 10000,
        debit: 0,
        runningBalance: 0,
      },
      {
        id: 'rc-1',
        date: '2026-12-05T10:00:00Z',
        accountId: 'acc-main',
        accountName: 'Hostel Main Account',
        type: 'RECEIPT',
        typeLabel: 'বিল আদায় (রিসিপ্ট)',
        referenceNo: 'REC-1001',
        description: 'Rent',
        credit: 30000,
        debit: 0,
        runningBalance: 0,
      },
      {
        id: 'wdr-1',
        date: '2026-12-20T11:00:00Z',
        accountId: 'acc-main',
        accountName: 'Hostel Main Account',
        type: 'WITHDRAWAL',
        typeLabel: 'তহবিল উত্তোলন (উত্তোলন / Debit)',
        referenceNo: 'WDR-001001',
        description: 'মালিক কর্তৃক মুনাফা উত্তোলন',
        credit: 0,
        debit: 12000,
        runningBalance: 0,
      },
    ]

    const ledger = computeAccountLedger({
      rawEntries,
      selectedAccountId: 'acc-main',
      dateFilter: 'ALL',
    })

    expect(ledger).toHaveLength(3)
    // Newest first
    expect(ledger[0].referenceNo).toBe('WDR-001001')
    expect(ledger[0].type).toBe('WITHDRAWAL')
    expect(ledger[0].debit).toBe(12000)
    expect(ledger[0].credit).toBe(0)
    expect(ledger[0].runningBalance).toBe(28000)
  })

  it('keeps P&L operating expenses and net profit unaffected by withdrawals', () => {
    const { monthlyOperatingStatement } = computeReportsCashAndPnL({
      receipts: [{ amount: 50000, receipt_date: '2026-12-05', is_void: false }],
      incomes: [{ amount: 5000, income_date: '2026-12-10' }],
      approvedExpenses: [
        {
          amount: 15000,
          expense_date: '2026-12-12',
          approval_status: 'APPROVED',
          category: { name: 'Groceries' },
        },
      ],
      startDate: '2026-12-01',
    })

    const totalRevenueRow = monthlyOperatingStatement.find(
      (r) => r.type === 'SUMMARY' && r.category.includes('TOTAL OPERATING REVENUE')
    )
    const totalExpenseRow = monthlyOperatingStatement.find(
      (r) => r.type === 'SUMMARY' && r.category.includes('TOTAL OPERATING EXPENSES')
    )
    const netProfitRow = monthlyOperatingStatement.find(
      (r) => r.type === 'SUMMARY' && r.category.includes('NET OPERATING SURPLUS')
    )

    expect(totalRevenueRow?.amount).toBe(55000)
    expect(totalExpenseRow?.amount).toBe(15000)
    expect(netProfitRow?.amount).toBe(40000)
  })
})
