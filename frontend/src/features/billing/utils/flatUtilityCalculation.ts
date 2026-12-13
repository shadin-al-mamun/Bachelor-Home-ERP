export interface FlatManualVoucherItem {
  id: string
  description: string
  amount: number
}

export interface FlatUtilityCalculationInput {
  totalVoucherAmount: number
  manualVoucherAmount?: number
  manualItems?: FlatManualVoucherItem[]
  seatCount: number
  cookBill: number
  otherBill: number
  gasOpening?: number
  gasClosing?: number
  elecOpening?: number
  elecClosing?: number
  roundingMode?: 'round' | 'ceil'
}

export interface FlatUtilityCalculationResult {
  seatCount: number
  systemVouchersTotal: number
  manualVouchersTotal: number
  vouchersTotal: number
  gasOpening: number
  gasClosing: number
  elecOpening: number
  elecClosing: number
  totalOpening: number
  totalClosing: number
  rawNetUtilityTotal: number
  netUtilityTotal: number
  utilityPerHead: number
  cookBill: number
  otherBillTotal: number
  otherBillPerHead: number
  grandTotalPerHead: number
  hasPrepaidAdjustment: boolean
  hasPrepaidOverflow: boolean
}

const sanitizeNonNegative = (value: number | undefined | null): number => {
  const num = Number(value)
  if (!Number.isFinite(num) || num < 0) return 0
  return num
}

export function createEmptyManualVoucherItem(seed = Date.now()): FlatManualVoucherItem {
  return {
    id: `manual-${seed}-${Math.random().toString(36).slice(2, 7)}`,
    description: '',
    amount: 0,
  }
}

export function sumManualVoucherItems(items?: FlatManualVoucherItem[] | null): number {
  if (!Array.isArray(items) || items.length === 0) return 0
  return items.reduce((sum, item) => sum + sanitizeNonNegative(item?.amount), 0)
}

/**
 * Computes monthly flat utility charges with optional manual flat vouchers and
 * prepaid Gas & Electricity meter opening/closing carry-forward adjustments:
 * Net Utility = max(0, (System Vouchers + Manual Vouchers) + Opening Balance - Closing Balance).
 */
export function computeFlatUtilityBreakdown(
  input: FlatUtilityCalculationInput
): FlatUtilityCalculationResult {
  const seatCount = Math.max(1, Math.floor(Number(input.seatCount) || 1))
  const systemVouchersTotal = sanitizeNonNegative(input.totalVoucherAmount)
  const manualVouchersTotal = Array.isArray(input.manualItems)
    ? sumManualVoucherItems(input.manualItems)
    : sanitizeNonNegative(input.manualVoucherAmount)
  const vouchersTotal = systemVouchersTotal + manualVouchersTotal
  const cookBill = sanitizeNonNegative(input.cookBill)
  const otherBillTotal = sanitizeNonNegative(input.otherBill)
  const gasOpening = sanitizeNonNegative(input.gasOpening)
  const gasClosing = sanitizeNonNegative(input.gasClosing)
  const elecOpening = sanitizeNonNegative(input.elecOpening)
  const elecClosing = sanitizeNonNegative(input.elecClosing)

  const totalOpening = gasOpening + elecOpening
  const totalClosing = gasClosing + elecClosing
  const rawNetUtilityTotal = vouchersTotal + totalOpening - totalClosing
  const hasPrepaidOverflow = rawNetUtilityTotal < 0
  const netUtilityTotal = Math.max(0, rawNetUtilityTotal)

  const roundFn = input.roundingMode === 'ceil' ? Math.ceil : Math.round
  const utilityPerHead = roundFn(netUtilityTotal / seatCount)
  const otherBillPerHead = roundFn(otherBillTotal / seatCount)
  const grandTotalPerHead = utilityPerHead + cookBill + otherBillPerHead
  const hasPrepaidAdjustment = totalOpening > 0 || totalClosing > 0

  return {
    seatCount,
    systemVouchersTotal,
    manualVouchersTotal,
    vouchersTotal,
    gasOpening,
    gasClosing,
    elecOpening,
    elecClosing,
    totalOpening,
    totalClosing,
    rawNetUtilityTotal,
    netUtilityTotal,
    utilityPerHead,
    cookBill,
    otherBillTotal,
    otherBillPerHead,
    grandTotalPerHead,
    hasPrepaidAdjustment,
    hasPrepaidOverflow,
  }
}

export interface FlatRowPrepaidInputState {
  seatCount: number
  cookBill: number
  otherBill: number
  gasOpening: number
  gasClosing: number
  elecOpening: number
  elecClosing: number
  manualItems: FlatManualVoucherItem[]
}

export interface FlatPreviewCarryoverSource {
  total_seats: number
  active_boarders_count: number
  prev_prepaid_closing?: {
    gas_closing?: number
    elec_closing?: number
  } | null
  existing_distribution?: {
    cook_bill?: number
    other_bill?: number
    gas_opening?: number
    gas_closing?: number
    elec_opening?: number
    elec_closing?: number
    net_utility_amount?: number | null
    manual_items?: FlatManualVoucherItem[] | null
    manual_vouchers_total?: number
  } | null
}

/**
 * Resolves initial per-flat billing row state, auto-carrying forward the previous
 * month's Gas & Electricity closing balances into this month's opening balances
 * unless this month already has explicit prepaid values saved.
 */
export function buildInitialFlatRowState(
  flat: FlatPreviewCarryoverSource,
  savedInput?: Partial<FlatRowPrepaidInputState> | null,
  savedDist?: Record<string, any> | null,
  defaultCookBill = 600
): FlatRowPrepaidInputState {
  const existingCook =
    savedInput?.cookBill ??
    savedDist?.cook_bill ??
    flat.existing_distribution?.cook_bill ??
    defaultCookBill

  const existingOther =
    savedInput?.otherBill ??
    savedDist?.other_bill ??
    flat.existing_distribution?.other_bill ??
    0

  const seatCount =
    savedInput?.seatCount ??
    savedDist?.total_seats ??
    (flat.total_seats > 0 ? flat.total_seats : flat.active_boarders_count || 1)

  const prevGasClosing = sanitizeNonNegative(flat.prev_prepaid_closing?.gas_closing)
  const prevElecClosing = sanitizeNonNegative(flat.prev_prepaid_closing?.elec_closing)

  const hasSavedPrepaid =
    savedInput?.gasOpening !== undefined ||
    savedInput?.elecOpening !== undefined ||
    savedInput?.gasClosing !== undefined ||
    savedInput?.elecClosing !== undefined ||
    savedDist?.net_utility_amount !== undefined ||
    (flat.existing_distribution?.net_utility_amount !== null &&
      flat.existing_distribution?.net_utility_amount !== undefined)

  const gasOpening = hasSavedPrepaid
    ? sanitizeNonNegative(
        savedInput?.gasOpening ??
          savedDist?.gas_opening ??
          flat.existing_distribution?.gas_opening ??
          prevGasClosing
      )
    : prevGasClosing

  const elecOpening = hasSavedPrepaid
    ? sanitizeNonNegative(
        savedInput?.elecOpening ??
          savedDist?.elec_opening ??
          flat.existing_distribution?.elec_opening ??
          prevElecClosing
      )
    : prevElecClosing

  const gasClosing = sanitizeNonNegative(
    savedInput?.gasClosing ??
      savedDist?.gas_closing ??
      flat.existing_distribution?.gas_closing ??
      0
  )

  const elecClosing = sanitizeNonNegative(
    savedInput?.elecClosing ??
      savedDist?.elec_closing ??
      flat.existing_distribution?.elec_closing ??
      0
  )

  const normalizeManualItems = (items: FlatManualVoucherItem[]): FlatManualVoucherItem[] =>
    items.map((item, idx) => ({
      id: typeof item?.id === 'string' && item.id ? item.id : `manual-restored-${idx + 1}`,
      description: typeof item?.description === 'string' ? item.description : '',
      amount: sanitizeNonNegative(item?.amount),
    }))

  const manualItems: FlatManualVoucherItem[] = Array.isArray(savedInput?.manualItems)
    ? normalizeManualItems(savedInput.manualItems)
    : Array.isArray(savedDist?.manual_items)
      ? normalizeManualItems(savedDist.manual_items)
      : Array.isArray(flat.existing_distribution?.manual_items)
        ? normalizeManualItems(flat.existing_distribution.manual_items)
        : [createEmptyManualVoucherItem(1)]

  return {
    seatCount: Math.max(1, Number(seatCount) || 1),
    cookBill: sanitizeNonNegative(existingCook),
    otherBill: sanitizeNonNegative(existingOther),
    gasOpening,
    gasClosing,
    elecOpening,
    elecClosing,
    manualItems,
  }
}

/**
 * Returns the previous 'YYYY-MM' string for carryover lookups.
 */
export function getPreviousYearMonth(yearMonth: string): string {
  const match = /^(\d{4})-(\d{2})$/.exec(yearMonth.trim())
  if (!match) return ''
  let year = Number(match[1])
  let month = Number(match[2])
  if (month < 1 || month > 12) return ''
  month -= 1
  if (month === 0) {
    month = 12
    year -= 1
  }
  return `${year}-${String(month).padStart(2, '0')}`
}
