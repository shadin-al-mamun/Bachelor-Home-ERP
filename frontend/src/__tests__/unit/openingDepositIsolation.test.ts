import { describe, it, expect } from 'vitest'
import {
  isOpeningOrOfflineDepositReceipt,
  isNonCashAccountReceipt,
} from '@/features/billing/api/useReceipts'

describe('openingDepositIsolation.test.ts - Offline Opening Deposit Isolation', () => {
  it('identifies [OPENING_DEPOSIT] and [OFFLINE_DEPOSIT] migration receipts', () => {
    expect(
      isOpeningOrOfflineDepositReceipt({
        remarks: '[SECURITY_DEPOSIT] [OPENING_DEPOSIT] অফলাইন প্রারম্ভিক জামানত মাইগ্রেশন',
        transaction_reference: '[SECURITY_DEPOSIT] [OPENING_DEPOSIT]',
      })
    ).toBe(true)

    expect(
      isOpeningOrOfflineDepositReceipt({
        remarks: '[OFFLINE_DEPOSIT]',
        transaction_reference: '',
      })
    ).toBe(true)

    expect(
      isOpeningOrOfflineDepositReceipt({
        items: [{ description: 'অফলাইন প্রারম্ভিক জামানত মাইগ্রেশন' }],
      })
    ).toBe(true)
  })

  it('does not exclude genuine cash/bank/MFS collection receipts (including new live security deposits)', () => {
    expect(
      isOpeningOrOfflineDepositReceipt({
        remarks: null,
        transaction_reference: '৬৫৭২',
        items: [{ description: 'ডিসেম্বর ভাড়া' }],
      })
    ).toBe(false)

    expect(
      isNonCashAccountReceipt({
        payment_method: 'CASH',
        remarks: '[SECURITY_DEPOSIT] নতুন বর্ডারের কাছ থেকে নগদ জামানত সংগ্রহ',
        transaction_reference: 'REF-101',
      })
    ).toBe(false)
  })

  it('marks both opening deposits and deposit adjustments as non-cash for account balances', () => {
    expect(
      isNonCashAccountReceipt({
        payment_method: 'ADJUSTMENT',
        remarks: '[DEPOSIT_ADJUSTMENT]',
      })
    ).toBe(true)

    expect(
      isNonCashAccountReceipt({
        payment_method: 'CASH',
        transaction_reference: '[SECURITY_DEPOSIT] [OPENING_DEPOSIT]',
      })
    ).toBe(true)
  })
})
