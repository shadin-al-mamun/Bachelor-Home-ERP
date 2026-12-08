import { describe, it, expect } from 'vitest'
import {
  decomposeReceiptAmounts,
  isDepositChargeRecord,
  reconcileBoarderChargesAndLedger,
} from '@/utils/receiptClassification'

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

  describe('reconcileBoarderChargesAndLedger', () => {
    it('marks generated SECURITY_DEPOSIT charge as PAID when a deposit cash receipt is collected', () => {
      const charges = [
        {
          id: 'ch-dep',
          charge_type: 'SECURITY_DEPOSIT',
          billing_month: '2026-12-01',
          amount: 2700,
          paid_amount: 0,
          due_amount: 2700,
          status: 'UNPAID',
          description: 'জামানত সংগ্রহ (Security Deposit)',
        },
        {
          id: 'ch-adm',
          charge_type: 'ADMISSION_FEE',
          billing_month: '2026-12-01',
          amount: 500,
          paid_amount: 500,
          due_amount: 0,
          status: 'PAID',
          description: 'এককালীন অফেরতযোগ্য সার্ভিস চার্জ (Admission Service Charge)',
        },
      ]

      const receipts = [
        {
          id: 'rct-dep',
          amount: 2700,
          payment_method: 'CASH',
          is_void: false,
          receipt_items: [
            { head_code: 'SECURITY_DEPOSIT', head_name: 'জামানত সংগ্রহ (Security Deposit)', amount: 2700 },
          ],
        },
        {
          id: 'rct-adm',
          amount: 500,
          payment_method: 'CASH',
          is_void: false,
          receipt_items: [
            { head_code: 'ADMISSION_FEE', head_name: 'ভর্তি ফি', amount: 500 },
          ],
        },
      ]

      const res = reconcileBoarderChargesAndLedger(charges, receipts)

      expect(res.reconciledCharges[0]).toMatchObject({
        id: 'ch-dep',
        paid_amount: 2700,
        due_amount: 0,
        status: 'PAID',
      })
      expect(res.totalBilled).toBe(3200)
      expect(res.totalPaid).toBe(3200)
      expect(res.totalDue).toBe(0)
      expect(res.depositDue).toBe(0)
      expect(res.advanceBalance).toBe(0)
      expect(res.depositHeld).toBe(2700)
      expect(res.depositReceipts).toHaveLength(1)
    })

    it('keeps SECURITY_DEPOSIT charge UNPAID when only admission fee is paid and no deposit receipt exists', () => {
      const charges = [
        {
          id: 'ch-dep',
          charge_type: 'SECURITY_DEPOSIT',
          billing_month: '2026-12-01',
          amount: 2700,
          paid_amount: 0,
          due_amount: 2700,
          status: 'UNPAID',
        },
        {
          id: 'ch-adm',
          charge_type: 'ADMISSION_FEE',
          billing_month: '2026-12-01',
          amount: 500,
          paid_amount: 500,
          due_amount: 0,
          status: 'PAID',
        },
      ]

      const receipts = [
        {
          id: 'rct-adm',
          amount: 500,
          payment_method: 'CASH',
          is_void: false,
          receipt_items: [{ head_code: 'ADMISSION_FEE', amount: 500 }],
        },
      ]

      const res = reconcileBoarderChargesAndLedger(charges, receipts)

      expect(res.reconciledCharges[0]).toMatchObject({
        id: 'ch-dep',
        paid_amount: 0,
        due_amount: 2700,
        status: 'UNPAID',
      })
      expect(res.totalBilled).toBe(3200)
      expect(res.totalPaid).toBe(500)
      expect(res.totalDue).toBe(2700)
      expect(res.depositDue).toBe(2700)
      expect(res.depositHeld).toBe(0)
    })

    it('keeps opening deposit reserve isolated so it neither pays regular rent nor creates fake advance', () => {
      const charges = [
        {
          id: 'ch-rent',
          charge_type: 'RENT',
          billing_month: '2026-12-01',
          amount: 5000,
          paid_amount: 0,
          due_amount: 5000,
          status: 'UNPAID',
        },
      ]

      const receipts = [
        {
          id: 'rct-open',
          amount: 2700,
          payment_method: 'ADJUSTMENT',
          is_void: false,
          remarks: '[SECURITY_DEPOSIT] [OPENING_DEPOSIT] অফলাইন প্রারম্ভিক জামানত মাইগ্রেশন',
          transaction_reference: '[SECURITY_DEPOSIT] [OPENING_DEPOSIT]',
        },
      ]

      const res = reconcileBoarderChargesAndLedger(charges, receipts)

      expect(res.depositHeld).toBe(2700)
      expect(res.totalBilled).toBe(5000)
      expect(res.totalPaid).toBe(0)
      expect(res.totalDue).toBe(5000)
      expect(res.advanceBalance).toBe(0)
    })

    it('prevents extra regular advance payments from hiding an unpaid SECURITY_DEPOSIT bill', () => {
      const charges = [
        {
          id: 'ch-dep',
          charge_type: 'SECURITY_DEPOSIT',
          billing_month: '2026-12-01',
          amount: 2700,
          paid_amount: 0,
          due_amount: 2700,
          status: 'UNPAID',
        },
        {
          id: 'ch-rent',
          charge_type: 'RENT',
          billing_month: '2026-12-01',
          amount: 3000,
          paid_amount: 3000,
          due_amount: 0,
          status: 'PAID',
        },
      ]

      const receipts = [
        {
          id: 'rct-rent',
          amount: 5000,
          payment_method: 'CASH',
          is_void: false,
          receipt_items: [{ head_code: 'SEAT_RENT', amount: 5000 }],
        },
      ]

      const res = reconcileBoarderChargesAndLedger(charges, receipts)

      expect(res.regularDue).toBe(0)
      expect(res.depositDue).toBe(2700)
      expect(res.totalDue).toBe(2700)
      expect(res.advanceBalance).toBe(2000)
    })
  })
})
