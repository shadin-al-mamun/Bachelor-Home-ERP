import { isNonCashAccountReceipt } from '@/features/billing/api/useReceipts'
import { decomposeReceiptAmounts, type ReceiptClassificationInput } from '@/utils/receiptClassification'

export interface DashboardChargeLike {
  amount?: number | string | null
  paid_amount?: number | string | null
  status?: string | null
  charge_type?: string | null
}

export interface DashboardCashCollectionsResult {
  regularCashCollected: number
  cashSecurityDeposits: number
  totalChargesBilled: number
  totalChargesSettled: number
  collectionRate: number
}

/**
 * Computes cash-only collections for the Executive Dashboard:
 * - Includes genuine cash/bank/MFS collections for regular bills AND cash security deposits.
 * - Strictly excludes non-cash deposit adjustments ([DEPOSIT_ADJUSTMENT] / ADJUSTMENT)
 *   and offline opening deposit migrations ([OPENING_DEPOSIT] / [OFFLINE_DEPOSIT]).
 * - Computes % collection rate against billed regular charges using settled amounts
 *   so bills settled via deposit adjustment still count toward bill settlement %.
 */
export function computeDashboardCashCollections(params: {
  receipts: ReceiptClassificationInput[]
  charges: DashboardChargeLike[]
}): DashboardCashCollectionsResult {
  const { receipts, charges } = params

  let regularCashCollected = 0
  let cashSecurityDeposits = 0

  for (const r of receipts) {
    if (r.is_void) continue
    if (isNonCashAccountReceipt(r)) continue

    const breakdown = decomposeReceiptAmounts(r)
    regularCashCollected += breakdown.regularAmount
    cashSecurityDeposits += breakdown.depositAmount
  }

  let totalChargesBilled = 0
  let totalChargesSettled = 0

  for (const c of charges) {
    if (c.status === 'VOID' || c.charge_type === 'SECURITY_DEPOSIT') continue
    totalChargesBilled += Number(c.amount) || 0
    totalChargesSettled += Number(c.paid_amount) || 0
  }

  const effectiveSettled = Math.max(regularCashCollected, totalChargesSettled)
  const collectionRate =
    totalChargesBilled > 0
      ? Math.min(100, Math.max(0, Math.round((effectiveSettled / totalChargesBilled) * 1000) / 10))
      : regularCashCollected > 0
        ? 100
        : 0

  return {
    regularCashCollected,
    cashSecurityDeposits,
    totalChargesBilled,
    totalChargesSettled,
    collectionRate,
  }
}
