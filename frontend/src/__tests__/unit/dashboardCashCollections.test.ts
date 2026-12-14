import { describe, it, expect } from 'vitest'
import { computeDashboardCashCollections } from '@/features/dashboard/utils/cashCollections'

describe('computeDashboardCashCollections', () => {
  it('includes regular cash and genuine cash [SECURITY_DEPOSIT] receipts separately', () => {
    const result = computeDashboardCashCollections({
      receipts: [
        {
          amount: 2500,
          payment_method: 'CASH',
          is_void: false,
          receipt_items: [{ head_code: 'SEAT_RENT', head_name: 'সিট ভাড়া', amount: 2500 }],
        },
        {
          amount: 1700,
          payment_method: 'BKASH',
          is_void: false,
          remarks: '[SECURITY_DEPOSIT] নতুন বর্ডারের নগদ জামানত',
          receipt_items: [{ head_code: 'SECURITY_DEPOSIT', head_name: 'জামানত সংগ্রহ', amount: 1700 }],
        },
      ],
      charges: [
        { amount: 2500, paid_amount: 2500, status: 'PAID', charge_type: 'SEAT_RENT' },
        { amount: 1700, paid_amount: 1700, status: 'PAID', charge_type: 'SECURITY_DEPOSIT' },
      ],
    })

    expect(result.regularCashCollected).toBe(2500)
    expect(result.cashSecurityDeposits).toBe(1700)
    expect(result.totalChargesBilled).toBe(2500)
    expect(result.totalChargesSettled).toBe(2500)
    expect(result.collectionRate).toBe(100)
  })

  it('splits mixed receipts containing both regular rent and cash security deposit items', () => {
    const result = computeDashboardCashCollections({
      receipts: [
        {
          amount: 3200,
          payment_method: 'CASH',
          is_void: false,
          receipt_items: [
            { head_code: 'SEAT_RENT', head_name: 'সিট ভাড়া', amount: 1500 },
            { head_code: 'SECURITY_DEPOSIT', head_name: 'জামানত সংগ্রহ', amount: 1700 },
          ],
        },
      ],
      charges: [
        { amount: 1500, paid_amount: 1500, status: 'PAID', charge_type: 'SEAT_RENT' },
      ],
    })

    expect(result.regularCashCollected).toBe(1500)
    expect(result.cashSecurityDeposits).toBe(1700)
    expect(result.collectionRate).toBe(100)
  })

  it('strictly excludes [DEPOSIT_ADJUSTMENT], [OPENING_DEPOSIT], and [OFFLINE_DEPOSIT] from cash totals while preserving bill settlement rate', () => {
    const result = computeDashboardCashCollections({
      receipts: [
        {
          amount: 3000,
          payment_method: 'CASH',
          is_void: false,
          receipt_items: [{ head_code: 'SEAT_RENT', head_name: 'সিট ভাড়া', amount: 3000 }],
        },
        {
          amount: 1800,
          payment_method: 'CASH',
          is_void: false,
          remarks: '[SECURITY_DEPOSIT] নগদ জামানত',
        },
        {
          amount: 1500,
          payment_method: 'ADJUSTMENT',
          is_void: false,
          remarks: '[DEPOSIT_ADJUSTMENT] জামানত থেকে ভাড়া সমন্বয়',
        },
        {
          amount: 1700,
          payment_method: 'CASH',
          is_void: false,
          transaction_reference: '[SECURITY_DEPOSIT] [OPENING_DEPOSIT]',
          remarks: '[OPENING_DEPOSIT] পূর্বের জামানত',
        },
        {
          amount: 1600,
          payment_method: 'CASH',
          is_void: false,
          remarks: '[OFFLINE_DEPOSIT] অফলাইন জামানত',
        },
      ],
      charges: [
        { amount: 3000, paid_amount: 3000, status: 'PAID', charge_type: 'SEAT_RENT' },
        { amount: 1500, paid_amount: 1500, status: 'PAID', charge_type: 'SEAT_RENT' },
      ],
    })

    // Only real cash rent (3000) + genuine cash security deposit (1800) count as cash inflow
    expect(result.regularCashCollected).toBe(3000)
    expect(result.cashSecurityDeposits).toBe(1800)

    // Both bills are settled (one by cash, one by deposit adjustment) -> 100% settlement rate
    expect(result.totalChargesBilled).toBe(4500)
    expect(result.totalChargesSettled).toBe(4500)
    expect(result.collectionRate).toBe(100)
  })

  it('reconciles cash collections plus other incomes minus expenses with physical cash surplus', () => {
    const result = computeDashboardCashCollections({
      receipts: [
        {
          amount: 10000,
          payment_method: 'CASH',
          is_void: false,
        },
        {
          amount: 2000,
          payment_method: 'CASH',
          is_void: false,
          remarks: '[SECURITY_DEPOSIT]',
        },
        {
          amount: 5000,
          payment_method: 'CASH',
          is_void: true,
        },
      ],
      charges: [
        { amount: 12000, paid_amount: 10000, status: 'PARTIAL', charge_type: 'SEAT_RENT' },
        { amount: 5000, paid_amount: 0, status: 'VOID', charge_type: 'SEAT_RENT' },
      ],
    })

    const otherIncomes = 1500
    const expenses = 4000
    const totalCashCollected = result.regularCashCollected + result.cashSecurityDeposits + otherIncomes
    const netSurplus = totalCashCollected - expenses

    expect(totalCashCollected).toBe(13500)
    expect(netSurplus).toBe(9500)
    expect(result.collectionRate).toBe(83.3)
  })
})
