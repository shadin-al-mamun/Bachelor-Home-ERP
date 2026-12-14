import { describe, it, expect } from 'vitest'
import {
  computeReportsCashAndPnL,
  resolveApprovedReportExpenses,
  toDhakaDateKey,
} from '@/features/reports/utils/reportCalculations'
import { buildBengaliReportPdfElement } from '@/features/reports/utils/htmlReportPdfExport'
import { getReportExportData } from '@/features/reports/reportExportData'

describe('Reports Cash Accounting, P&L Consistency, and Native Bengali PDF', () => {
  it('normalizes UTC timestamps cleanly into Asia/Dhaka (+06:00) calendar dates', () => {
    expect(toDhakaDateKey('2026-12-01')).toBe('2026-12-01')
    // 2026-11-30T19:00:00Z is 2026-12-01 01:00 AM in Asia/Dhaka
    expect(toDhakaDateKey('2026-11-30T19:00:00Z')).toBe('2026-12-01')
  })

  it('excludes [OPENING_DEPOSIT], [OFFLINE_DEPOSIT], [DEPOSIT_ADJUSTMENT], void receipts, and non-approved expenses from P&L and Daily reports', () => {
    const approvedExpenses = resolveApprovedReportExpenses({
      rawExpenses: [
        {
          id: 'exp-1',
          expense_date: '2026-12-05',
          amount: 51009,
          approval_status: 'APPROVED',
          category: { name: 'চাল, ডাল ও তেল' },
        },
        {
          id: 'exp-2',
          expense_date: '2026-12-06',
          amount: 1215,
          approval_status: 'APPROVED',
          category: { name: 'অন্যান্য ফ্ল্যাটওয়ারী বিবিধ খরচ' },
        },
        {
          id: 'exp-pending',
          expense_date: '2026-12-07',
          amount: 5000,
          approval_status: 'PENDING',
          category: { name: 'বাবুর্চির বেতন' },
        },
        {
          id: 'exp-rejected',
          expense_date: '2026-12-07',
          amount: 3000,
          approval_status: 'REJECTED',
          category: { name: 'বিবিধ খরচ' },
        },
      ],
      rawStaffAdvances: [
        {
          id: 'adv-linked',
          amount: 1215,
          disbursed_from_account_id: 'acc-1',
          expense_id: 'exp-2',
          advance_date: '2026-12-06',
        },
        {
          id: 'adv-unlinked',
          amount: 1000,
          disbursed_from_account_id: 'acc-1',
          voucher_no: 'ADV-999',
          advance_date: '2026-12-08',
        },
      ],
      startDate: '2026-12-01',
      endDate: '2026-12-31',
    })

    const res = computeReportsCashAndPnL({
      receipts: [
        {
          id: 'r-regular',
          receipt_date: '2026-12-02T10:00:00Z',
          amount: 422585,
          payment_method: 'CASH',
          is_void: false,
          receipt_items: [{ head_code: 'SEAT_RENT', head_name: 'সিট ভাড়া', amount: 422585 }],
        },
        {
          id: 'r-cash-deposit',
          receipt_date: '2026-12-03T10:00:00Z',
          amount: 5000,
          payment_method: 'BKASH',
          is_void: false,
          remarks: '[SECURITY_DEPOSIT] নতুন বর্ডার জামানত',
          receipt_items: [{ head_code: 'SECURITY_DEPOSIT', head_name: 'জামানত সংগ্রহ', amount: 5000 }],
        },
        {
          id: 'r-opening-migration',
          receipt_date: '2026-12-04T10:00:00Z',
          amount: 150000,
          payment_method: 'CASH',
          is_void: false,
          remarks: '[OPENING_DEPOSIT] অফলাইন প্রারম্ভিক জামানত মাইগ্রেশন',
        },
        {
          id: 'r-offline-migration',
          receipt_date: '2026-12-04T11:00:00Z',
          amount: 20200,
          payment_method: 'CASH',
          is_void: false,
          remarks: '[OFFLINE_DEPOSIT] পূর্বের অফলাইন জামানত',
        },
        {
          id: 'r-deposit-adj',
          receipt_date: '2026-12-05T10:00:00Z',
          amount: 20000,
          payment_method: 'ADJUSTMENT',
          is_void: false,
          remarks: '[DEPOSIT_ADJUSTMENT] জামানত থেকে সমন্বয়',
        },
        {
          id: 'r-void',
          receipt_date: '2026-12-05T12:00:00Z',
          amount: 9999,
          payment_method: 'CASH',
          is_void: true,
        },
      ],
      incomes: [{ id: 'inc-1', income_date: '2026-12-10', amount: 11500 }],
      approvedExpenses,
      startDate: '2026-12-01',
    })

    expect(res.regularCashRevenue).toBe(422585)
    expect(res.cashSecurityDeposits).toBe(5000)
    expect(res.totalOtherIncome).toBe(11500)
    expect(res.grossCashRevenue).toBe(422585 + 5000 + 11500)
    // Approved expenses (51009 + 1215) + unlinked advance (1000) = 53224; pending & rejected excluded
    expect(res.totalOperatingExpense).toBe(53224)
    expect(res.netOperatingSurplus).toBe(439085 - 53224)

    const dailyTotalInflow = res.dailyIncomeExpense.reduce((s, d) => s + d.totalInflow, 0)
    const dailyTotalExp = res.dailyIncomeExpense.reduce((s, d) => s + d.operatingExpenses, 0)
    expect(dailyTotalInflow).toBe(res.grossCashRevenue)
    expect(dailyTotalExp).toBe(res.totalOperatingExpense)
  })

  it('renders native Bengali text without ASCII transliteration in generated PDF DOM table', () => {
    const { columns, rows } = getReportExportData('MONTHLY_OPERATING_STATEMENT', {
      monthlyOperatingStatement: [
        {
          category: 'ভাড়া ও বিল আদায় (Boarder Rent & Bill Collections)',
          type: 'INCOME',
          amount: 422585,
          percentageOfRevenue: 97.4,
        },
        {
          category: 'খরচ: অন্যান্য ফ্ল্যাটওয়ারী বিবিধ খরচ',
          type: 'EXPENSE',
          amount: 1215,
          percentageOfRevenue: 0.3,
        },
      ],
    })

    const el = buildBengaliReportPdfElement({
      titleBn: 'মাসিক লাভ-ক্ষতি স্টেটমেন্ট (P&L)',
      titleEn: 'Monthly Operating Statement (P&L)',
      dateRange: '2026-12-01 থেকে 2026-12-31',
      filtersApplied: 'সকল সিস্টেম ডেটা (All Data)',
      columns,
      rows,
    })

    const text = el.textContent || ''
    expect(text).toContain('মাসিক লাভ-ক্ষতি স্টেটমেন্ট (P&L)')
    expect(text).toContain('ভাড়া ও বিল আদায়')
    expect(text).toContain('খরচ: অন্যান্য ফ্ল্যাটওয়ারী বিবিধ খরচ')
    expect(text).toContain('৳ 422,585.00')
    expect(text).not.toContain('Onjanj')
    expect(text).not.toContain('Fljato')
  })
})
