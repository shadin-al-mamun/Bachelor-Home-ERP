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
