import { describe, it, expect } from 'vitest'
import { validateSuperAdminExpenseUpdate } from '@/features/expenses/api/useExpenses'
import { validateSuperAdminReceiptUpdate } from '@/features/billing/api/useReceipts'
import { validateSuperAdminChargeUpdate } from '@/features/billing/api/useBilling'

describe('superAdminFinancialEdit.test.ts - Validation Rules', () => {
  it('validates expense voucher updates cleanly and rejects invalid amounts or missing flat on FLAT_MISC', () => {
    expect(() =>
      validateSuperAdminExpenseUpdate({
        expenseId: 'exp-1',
        amount: 1500,
        categoryId: 'cat-1',
        sourceAccountId: 'acc-1',
        expenseScope: 'HOSTEL_MARKET',
        expenseDate: '2026-12-03',
        description: 'চাল ও ডাল ক্রয়',
      })
    ).not.toThrow()

    expect(() =>
      validateSuperAdminExpenseUpdate({
        expenseId: 'exp-1',
        amount: 0,
        categoryId: 'cat-1',
        sourceAccountId: 'acc-1',
        expenseDate: '2026-12-03',
        description: 'চাল',
      })
    ).toThrow('০ টাকার বেশি')

    expect(() =>
      validateSuperAdminExpenseUpdate({
        expenseId: 'exp-1',
        amount: 500,
        categoryId: 'cat-1',
        sourceAccountId: 'acc-1',
        expenseScope: 'FLAT_MISC',
        flatId: null,
        expenseDate: '2026-12-03',
        description: 'বিদ্যুৎ বিল',
      })
    ).toThrow('ফ্ল্যাট নির্বাচন')
  })

  it('validates money receipt updates including item sum parity', () => {
    expect(() =>
      validateSuperAdminReceiptUpdate({
        receiptId: 'rc-1',
        amount: 3500,
        paymentMethod: 'CASH',
        destinationAccountId: 'acc-1',
        receiptDate: '2026-12-03',
        items: [
          { head_code: 'SEAT_RENT', head_name: 'সিট ভাড়া', amount: 2400 },
          { head_code: 'MEAL_BILL', head_name: 'খাবার বিল', amount: 1100 },
        ],
      })
    ).not.toThrow()

    expect(() =>
      validateSuperAdminReceiptUpdate({
        receiptId: 'rc-1',
        amount: 3000,
        paymentMethod: 'CASH',
        destinationAccountId: 'acc-1',
        receiptDate: '2026-12-03',
        items: [{ head_code: 'SEAT_RENT', head_name: 'সিট ভাড়া', amount: 2400 }],
      })
    ).toThrow('সমান হতে হবে')
  })

  it('validates and normalizes billing month when updating a boarder charge', () => {
    const norm = validateSuperAdminChargeUpdate({
      chargeId: 'chg-1',
      amount: 2400,
      chargeType: 'RENT',
      billingMonth: '2026-12',
      dueDate: '2026-12-10',
      description: 'ডিসেম্বর মাসের সিট ভাড়া',
    })
    expect(norm).toBe('2026-12-01')

    expect(() =>
      validateSuperAdminChargeUpdate({
        chargeId: 'chg-1',
        amount: -100,
        chargeType: 'RENT',
        billingMonth: '2026-12-01',
        dueDate: '2026-12-10',
      })
    ).toThrow('০ টাকার বেশি')
  })
})
