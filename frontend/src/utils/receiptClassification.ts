export interface ReceiptClassificationInput {
  amount?: number | null
  is_void?: boolean | null
  payment_method?: string | null
  remarks?: string | null
  transaction_reference?: string | null
  items?: Array<{
    head_code?: string | null
    head_name?: string | null
    description?: string | null
    amount?: number | null
  }> | null
  receipt_items?: Array<{
    head_code?: string | null
    head_name?: string | null
    description?: string | null
    amount?: number | null
  }> | null
}

export interface ReceiptAmountBreakdown {
  depositAmount: number
  adjustmentAmount: number
  regularAmount: number
  isPureDepositReceipt: boolean
}

export function isDepositLineItem(item: {
  head_code?: string | null
  head_name?: string | null
  description?: string | null
}): boolean {
  const code = item.head_code || ''
  const name = item.head_name || ''
  const desc = item.description || ''
  return (
    code === 'SECURITY_DEPOSIT' ||
    name.includes('জামানত') ||
    desc.includes('জামানত') ||
    name.includes('[SECURITY_DEPOSIT]') ||
    desc.includes('[SECURITY_DEPOSIT]') ||
    desc.includes('[OPENING_DEPOSIT]') ||
    desc.includes('[OFFLINE_DEPOSIT]') ||
    desc.includes('OPENING_DEPOSIT')
  )
}

export function isDepositAdjustmentReceipt(r: ReceiptClassificationInput): boolean {
  const remarks = r.remarks || ''
  const ref = r.transaction_reference || ''
  const isOpeningTag =
    remarks.includes('[OPENING_DEPOSIT]') ||
    ref.includes('[OPENING_DEPOSIT]') ||
    remarks.includes('[OFFLINE_DEPOSIT]') ||
    ref.includes('[OFFLINE_DEPOSIT]')

  if (r.payment_method === 'ADJUSTMENT' && !isOpeningTag) {
    return true
  }
  if (remarks.includes('[DEPOSIT_ADJUSTMENT]') || ref.includes('[DEPOSIT_ADJUSTMENT]')) {
    return true
  }
  if (remarks.includes('জামানত থেকে সমন্বয়') || ref.includes('জামানত থেকে সমন্বয়')) {
    return true
  }
  return false
}

export function decomposeReceiptAmounts(r: ReceiptClassificationInput): ReceiptAmountBreakdown {
  const totalAmount = Number(r.amount) || 0
  if (r.is_void || totalAmount <= 0) {
    return {
      depositAmount: 0,
      adjustmentAmount: 0,
      regularAmount: 0,
      isPureDepositReceipt: false,
    }
  }

  if (isDepositAdjustmentReceipt(r)) {
    return {
      depositAmount: 0,
      adjustmentAmount: totalAmount,
      regularAmount: 0,
      isPureDepositReceipt: false,
    }
  }

  const lineItems = (r.items && r.items.length > 0 ? r.items : r.receipt_items) || []
  if (lineItems.length > 0) {
    let depositAmt = 0
    let regularAmt = 0
    for (const it of lineItems) {
      const val = Number(it.amount) || 0
      if (isDepositLineItem(it)) {
        depositAmt += val
      } else {
        regularAmt += val
      }
    }
    return {
      depositAmount: depositAmt,
      adjustmentAmount: 0,
      regularAmount: regularAmt,
      isPureDepositReceipt: depositAmt > 0 && regularAmt <= 0,
    }
  }

  const remarks = r.remarks || ''
  const ref = r.transaction_reference || ''
  const isTaggedDeposit =
    remarks.includes('জামানত সংগ্রহ') ||
    remarks.includes('সিকিউরিটি জামানত') ||
    remarks.includes('প্রারম্ভিক জামানত') ||
    remarks.includes('[SECURITY_DEPOSIT]') ||
    remarks.includes('[OPENING_DEPOSIT]') ||
    remarks.includes('[OFFLINE_DEPOSIT]') ||
    ref.includes('জামানত সংগ্রহ') ||
    ref.includes('সিকিউরিটি জামানত') ||
    ref.includes('প্রারম্ভিক জামানত') ||
    ref.includes('[SECURITY_DEPOSIT]') ||
    ref.includes('[OPENING_DEPOSIT]') ||
    ref.includes('[OFFLINE_DEPOSIT]')

  if (isTaggedDeposit) {
    return {
      depositAmount: totalAmount,
      adjustmentAmount: 0,
      regularAmount: 0,
      isPureDepositReceipt: true,
    }
  }

  return {
    depositAmount: 0,
    adjustmentAmount: 0,
    regularAmount: totalAmount,
    isPureDepositReceipt: false,
  }
}

export function isDepositChargeRecord(c: {
  charge_type?: string | null
  description?: string | null
}): boolean {
  if (c.charge_type === 'SECURITY_DEPOSIT') return true
  const desc = c.description || ''
  return (
    desc.includes('[SECURITY_DEPOSIT]') ||
    desc.includes('জামানত সংগ্রহ') ||
    desc.includes('সিকিউরিটি জামানত')
  )
}

export interface LedgerChargeLike {
  id: string
  charge_type?: string | null
  billing_month?: string | null
  due_date?: string | null
  created_at?: string | null
  amount: number
  paid_amount?: number | null
  due_amount?: number | null
  status?: string | null
  description?: string | null
}

export interface ReconciledBoarderLedger<TCharge extends LedgerChargeLike, TReceipt extends ReceiptClassificationInput> {
  reconciledCharges: TCharge[]
  totalBilled: number
  totalPaid: number
  totalDue: number
  advanceBalance: number
  depositPaid: number
  depositAdjusted: number
  depositHeld: number
  depositDue: number
  regularDue: number
  depositReceipts: TReceipt[]
}

/**
 * Reconciles boarder operating bills and security-deposit charges strictly within
 * their own buckets so deposit receipts settle SECURITY_DEPOSIT charges cleanly
 * without inflating operating advance balance or masking unpaid operating dues.
 */
export function reconcileBoarderChargesAndLedger<
  TCharge extends LedgerChargeLike,
  TReceipt extends ReceiptClassificationInput,
>(
  charges: TCharge[],
  receipts: TReceipt[]
): ReconciledBoarderLedger<TCharge, TReceipt> {
  let totalRegularReceipts = 0
  let depositPaid = 0
  let depositAdjusted = 0
  const depositReceipts: TReceipt[] = []

  for (const r of receipts) {
    if (r.is_void) continue
    const b = decomposeReceiptAmounts(r)
    totalRegularReceipts += b.regularAmount + b.adjustmentAmount
    depositPaid += b.depositAmount
    depositAdjusted += b.adjustmentAmount
    if (b.depositAmount > 0) {
      depositReceipts.push(r)
    }
  }

  const depositHeld = Math.max(0, depositPaid - depositAdjusted)

  const depositCharges = charges.filter((c) => isDepositChargeRecord(c))
  const regularCharges = charges.filter((c) => !isDepositChargeRecord(c))

  const totalDepositBilled = depositCharges.reduce((s, c) => s + (Number(c.amount) || 0), 0)
  const totalDbDepositPaid = depositCharges.reduce((s, c) => s + (Number(c.paid_amount) || 0), 0)
  const effectiveDepositPaid = Math.max(depositPaid, totalDbDepositPaid)

  let remainingDepositCredit = effectiveDepositPaid
  const sortedDepositCharges = [...depositCharges].sort((a, b) => {
    const mA = a.billing_month || ''
    const mB = b.billing_month || ''
    if (mA !== mB) return mA.localeCompare(mB)
    const dA = a.due_date || a.created_at || ''
    const dB = b.due_date || b.created_at || ''
    return dA.localeCompare(dB)
  })

  const depositUpdates = new Map<string, { paid_amount: number; due_amount: number; status: 'PAID' | 'PARTIALLY_PAID' | 'UNPAID' }>()
  for (const c of sortedDepositCharges) {
    const amt = Number(c.amount) || 0
    const alloc = Math.min(remainingDepositCredit, amt)
    remainingDepositCredit = Math.max(0, remainingDepositCredit - alloc)
    const due = Math.max(0, amt - alloc)
    const status: 'PAID' | 'PARTIALLY_PAID' | 'UNPAID' =
      due <= 0 ? 'PAID' : alloc > 0 ? 'PARTIALLY_PAID' : 'UNPAID'
    depositUpdates.set(c.id, { paid_amount: alloc, due_amount: due, status })
  }

  const reconciledCharges = charges.map((c) => {
    const upd = depositUpdates.get(c.id)
    if (!upd) return c
    return {
      ...c,
      paid_amount: upd.paid_amount,
      due_amount: upd.due_amount,
      status: upd.status,
    }
  })

  const totalRegularBilled = regularCharges.reduce((s, c) => s + (Number(c.amount) || 0), 0)
  const totalRegularPaidCharges = regularCharges.reduce((s, c) => s + (Number(c.paid_amount) || 0), 0)
  const effectiveRegularPaid = Math.max(totalRegularReceipts, totalRegularPaidCharges)
  const regularDue = Math.max(0, totalRegularBilled - effectiveRegularPaid)
  const advanceBalance = Math.max(0, effectiveRegularPaid - totalRegularBilled)

  const depositAppliedToCharges = Math.min(effectiveDepositPaid, totalDepositBilled)
  const depositDue = Math.max(0, totalDepositBilled - depositAppliedToCharges)

  return {
    reconciledCharges,
    totalBilled: totalRegularBilled + totalDepositBilled,
    totalPaid: effectiveRegularPaid + depositAppliedToCharges,
    totalDue: regularDue + depositDue,
    advanceBalance,
    depositPaid,
    depositAdjusted,
    depositHeld,
    depositDue,
    regularDue,
    depositReceipts,
  }
}
