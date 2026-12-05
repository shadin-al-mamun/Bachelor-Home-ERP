import { describe, it, expect } from 'vitest'
import { decomposeReceiptAmounts, isDepositChargeRecord } from '@/utils/receiptClassification'

describe('receiptClassification', () => {
  it('classifies [SECURITY_DEPOSIT] [OPENING_DEPOSIT] receipts as pure deposit reserves even if payment_method is CASH', () => {
    const res = decomposeReceiptAmounts({
      amount: 1700,
      payment_method: 'CASH',
      is_void: false,
      transaction_reference: '[SECURITY_DEPOSIT] [OPENING_DEPOSIT]',
      remarks: '[SECURITY_DEPOSIT] [OPENING_DEPOSIT] অফলাইন প্রারম্ভিক জামানত মাইগ্রেশন (Opening Migration Deposit)',
      items: [
        {
          head_code: 'SECURITY_DEPOSIT',
          head_name: 'জামানত সংগ্রহ (Security Deposit)',
          amount: 1700,
          description: 'অফলাইন প্রারম্ভিক জামানত মাইগ্রেশন',
        },
      ],
    })

    expect(res).toEqual({
      depositAmount: 1700,
      adjustmentAmount: 0,
      regularAmount: 0,
      isPureDepositReceipt: true,
    })
  })

  it('separates mixed receipts containing both security deposit and monthly rent items', () => {
    const res = decomposeReceiptAmounts({
      amount: 2795,
      payment_method: 'CASH',
      is_void: false,
      receipt_items: [
        { head_code: 'SECURITY_DEPOSIT', head_name: 'জামানত সংগ্রহ', amount: 1700 },
        { head_code: 'SEAT_RENT', head_name: 'সিট ভাড়া', amount: 1095 },
      ],
    })

    expect(res).toEqual({
      depositAmount: 1700,
      adjustmentAmount: 0,
      regularAmount: 1095,
      isPureDepositReceipt: false,
    })
  })

  it('classifies non-opening ADJUSTMENT receipts as deposit adjustments applied to bills', () => {
    const res = decomposeReceiptAmounts({
      amount: 1000,
      payment_method: 'ADJUSTMENT',
      remarks: '[DEPOSIT_ADJUSTMENT] জামানত থেকে সমন্বয়',
    })

    expect(res).toEqual({
      depositAmount: 0,
      adjustmentAmount: 1000,
      regularAmount: 0,
      isPureDepositReceipt: false,
    })
  })

  it('classifies standard rent/meal cash receipts as regular operational payments', () => {
    const res = decomposeReceiptAmounts({
      amount: 3200,
      payment_method: 'MFS',
      remarks: 'মাসিক বিল পরিশোধ',
    })

    expect(res).toEqual({
      depositAmount: 0,
      adjustmentAmount: 0,
      regularAmount: 3200,
      isPureDepositReceipt: false,
    })
  })

  it('identifies SECURITY_DEPOSIT charges cleanly', () => {
    expect(isDepositChargeRecord({ charge_type: 'SECURITY_DEPOSIT', description: 'Deposit' })).toBe(true)
    expect(isDepositChargeRecord({ charge_type: 'RENT', description: 'ডিসেম্বর ২০২৬ সিট ভাড়া' })).toBe(false)
  })
})
