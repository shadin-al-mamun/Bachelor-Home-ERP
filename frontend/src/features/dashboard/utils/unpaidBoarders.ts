import { resolveBoarderActiveAllocation, type BoarderWithRelations } from '@/features/boarders/api/useBoarders'
import { isOpeningOrOfflineDepositReceipt } from '@/features/billing/api/useReceipts'
import type { BoarderDueSummary } from '@/features/billing/api/useBilling'
import type { BoarderCharge } from '@/types/database'
import { formatDhakaDate, getDhakaTodayStr } from '@/utils/date'
import {
  reconcileBoarderChargesAndLedger,
  type ReceiptClassificationInput,
} from '@/utils/receiptClassification'

export interface UncollectedReceiptLike extends ReceiptClassificationInput {
  id?: string
  boarder_id?: string | null
  receipt_date?: string | null
  created_at?: string | null
  transaction_reference?: string | null
  remarks?: string | null
  payment_method?: string | null
  is_void?: boolean | null
  amount?: number | null
}

export type UncollectedBoarderPaymentStatus = 'NO_RECEIPT' | 'PARTIAL_DUE'

export interface UncollectedBoarderItem {
  boarderId: string
  boarderCode: string
  fullName: string
  phoneNumber: string
  flatId: string
  flatName: string
  flatCode: string
  floorNumber: number | null
  buildingName: string
  seatCode: string
  monthlyRent: number
  lastPaymentDate: string | null
  paymentStatus: UncollectedBoarderPaymentStatus
  runningMonthPaid: number
  regularDue: number
  depositDue: number
  totalDue: number
  advanceBalance: number
}

export interface FlatUncollectedGroup {
  flatId: string
  flatName: string
  flatCode: string
  floorNumber: number | null
  buildingName: string
  boarders: UncollectedBoarderItem[]
  boarderCount: number
  noReceiptCount: number
  partialDueCount: number
  dueBoarderCount: number
  totalDueAmount: number
}

export interface UncollectedBoardersReport {
  targetMonth: string
  flatGroups: FlatUncollectedGroup[]
  totalUncollectedBoarders: number
  totalNoReceiptCount: number
  noReceiptFlatCount: number
  totalPartialPaidWithDuesCount: number
  totalWithDuesCount: number
  totalDueAmount: number
}

function resolveReceiptMonthKey(r: UncollectedReceiptLike): string {
  const raw = r.receipt_date || r.created_at || ''
  if (!raw) return ''
  const dhakaYm = formatDhakaDate(raw, 'YYYY-MM')
  if (/^\d{4}-\d{2}$/.test(dhakaYm)) return dhakaYm
  return raw.slice(0, 7)
}

function isFreeStaffAllocation(boarder: BoarderWithRelations, alloc: any): boolean {
  const code = (boarder.boarder_code || '').toUpperCase()
  const remarks = `${boarder.remarks || ''} ${alloc?.remarks || ''}`.toLowerCase()
  const rent = Number(alloc?.monthly_rent)
  if (code.startsWith('STF-')) return true
  if (
    !Number.isNaN(rent) &&
    rent === 0 &&
    (remarks.includes('কর্মচারী') || remarks.includes('স্টাফ') || remarks.includes('staff'))
  ) {
    return true
  }
  return false
}

export interface ComputeUncollectedBoardersParams {
  boarders: BoarderWithRelations[]
  receipts: UncollectedReceiptLike[]
  duesSummary?: BoarderDueSummary[]
  charges?: BoarderCharge[]
  targetMonth?: string
  todayStr?: string
}

/**
 * Identifies ACTIVE resident boarders who either have NO valid payment receipt
 * in the running month (excluding void receipts and historical offline opening
 * deposit migrations) OR made partial payments in the running month but still
 * owe outstanding dues (`totalDue > 0`), grouped flat-wise (ফ্ল্যাটওয়ারী).
 */
export function computeRunningMonthUnpaidBoardersByFlat({
  boarders,
  receipts,
  duesSummary = [],
  charges = [],
  targetMonth,
  todayStr,
}: ComputeUncollectedBoardersParams): UncollectedBoardersReport {
  const resolvedToday = todayStr || getDhakaTodayStr()
  const resolvedMonth = targetMonth || resolvedToday.slice(0, 7)

  const runningMonthPaidByBoarder = new Map<string, number>()
  const receiptsByBoarder = new Map<string, UncollectedReceiptLike[]>()
  const lastPaymentByBoarder = new Map<string, string>()

  for (const r of receipts) {
    if (!r || r.is_void) continue
    const bId = r.boarder_id
    if (!bId) continue

    const list = receiptsByBoarder.get(bId) || []
    list.push(r)
    receiptsByBoarder.set(bId, list)

    const isOpeningMigration = isOpeningOrOfflineDepositReceipt(r as any)
    if (isOpeningMigration) continue

    const amt = Number(r.amount) || 0
    if (amt <= 0) continue

    const rDate = r.receipt_date || r.created_at || ''
    if (rDate) {
      const prev = lastPaymentByBoarder.get(bId)
      if (!prev || rDate > prev) {
        lastPaymentByBoarder.set(bId, rDate)
      }
    }

    if (resolveReceiptMonthKey(r) === resolvedMonth) {
      runningMonthPaidByBoarder.set(bId, (runningMonthPaidByBoarder.get(bId) || 0) + amt)
    }
  }

  const duesByBoarderId = new Map<string, BoarderDueSummary>()
  for (const d of duesSummary) {
    if (d.boarder_id) {
      duesByBoarderId.set(d.boarder_id, d)
    }
  }

  const chargesByBoarderId = new Map<string, BoarderCharge[]>()
  for (const c of charges) {
    if (!c || c.status === 'VOID' || !c.boarder_id) continue
    const list = chargesByBoarderId.get(c.boarder_id) || []
    list.push(c)
    chargesByBoarderId.set(c.boarder_id, list)
  }

  const groupsMap = new Map<string, FlatUncollectedGroup>()
  const seenBoarderIds = new Set<string>()

  for (const b of boarders) {
    if (!b || !b.id || seenBoarderIds.has(b.id)) continue
    if (b.status && b.status !== 'ACTIVE') continue
    seenBoarderIds.add(b.id)

    const alloc = resolveBoarderActiveAllocation(b.active_allocation, resolvedToday)
    const isFutureAdvanceBooking = Boolean(alloc?.start_date && alloc.start_date > resolvedToday)

    const boarderCharges = chargesByBoarderId.get(b.id) || []
    const seenReceiptIds = new Set<string>()
    const boarderReceipts: UncollectedReceiptLike[] = []
    for (const r of receiptsByBoarder.get(b.id) || []) {
      if (r.id) seenReceiptIds.add(r.id)
      boarderReceipts.push(r)
    }
    if (b.user_id && b.user_id !== b.id) {
      for (const r of receiptsByBoarder.get(b.user_id) || []) {
        if (r.id && seenReceiptIds.has(r.id)) continue
        boarderReceipts.push(r)
      }
    }

    const runningMonthPaid = Math.round(
      ((runningMonthPaidByBoarder.get(b.id) || 0) +
        (b.user_id && b.user_id !== b.id ? runningMonthPaidByBoarder.get(b.user_id) || 0 : 0)) *
        100
    ) / 100
    const hasPaidInRunningMonth = runningMonthPaid > 0

    const summaryDueRow = duesByBoarderId.get(b.id)

    let regularDue = 0
    let depositDue = 0
    let totalDue = 0
    let advanceBalance = 0

    if (boarderCharges.length > 0) {
      const reconciled = reconcileBoarderChargesAndLedger(boarderCharges, boarderReceipts)
      regularDue = reconciled.regularDue
      depositDue = reconciled.depositDue
      totalDue = reconciled.totalDue
      advanceBalance = reconciled.advanceBalance
    } else if (summaryDueRow) {
      regularDue = Number(summaryDueRow.outstanding_due ?? 0) || 0
      totalDue = regularDue
      advanceBalance = Number(summaryDueRow.advance_balance || 0) || 0
    } else {
      totalDue = Number(b.total_due || 0) || 0
      regularDue = totalDue
      advanceBalance = Number(b.advance_balance || 0) || 0
    }

    // Exclude boarders who already paid in the running month AND have zero remaining dues
    if (hasPaidInRunningMonth && totalDue <= 0) {
      continue
    }

    const paymentStatus: UncollectedBoarderPaymentStatus = hasPaidInRunningMonth
      ? 'PARTIAL_DUE'
      : 'NO_RECEIPT'

    // Skip unseated boarders with zero dues or future-starting bookings with zero dues
    if ((!alloc || isFutureAdvanceBooking) && totalDue <= 0) {
      continue
    }

    // Skip rent-free hostel staff who have no dues
    if (isFreeStaffAllocation(b, alloc) && totalDue <= 0) {
      continue
    }

    const flatObj = alloc?.seat?.room?.flat
    const flatId = flatObj?.id || flatObj?.flat_code || summaryDueRow?.flat_code || 'unassigned'
    const flatName =
      flatObj?.name ||
      summaryDueRow?.flat_name ||
      (b as any).flat_name ||
      'ফ্ল্যাট / সিট বরাদ্দহীন'
    const flatCode = flatObj?.flat_code || summaryDueRow?.flat_code || ''
    const floorNumber =
      typeof flatObj?.floor_number === 'number' ? flatObj.floor_number : null
    const buildingName = flatObj?.building?.name || ''
    const seatCode =
      alloc?.seat?.seat_code ||
      alloc?.seat?.seat_name ||
      summaryDueRow?.seat_code ||
      summaryDueRow?.seat_name ||
      '—'
    const monthlyRent = Number(alloc?.monthly_rent || 0) || 0
    const lastPaymentDate =
      lastPaymentByBoarder.get(b.id) ||
      (b.user_id ? lastPaymentByBoarder.get(b.user_id) : undefined) ||
      summaryDueRow?.last_payment_date ||
      null

    const item: UncollectedBoarderItem = {
      boarderId: b.id,
      boarderCode: b.boarder_code || '',
      fullName: b.full_name || 'বোর্ডার',
      phoneNumber: b.phone_number || '',
      flatId,
      flatName,
      flatCode,
      floorNumber,
      buildingName,
      seatCode,
      monthlyRent,
      lastPaymentDate,
      paymentStatus,
      runningMonthPaid,
      regularDue,
      depositDue,
      totalDue,
      advanceBalance,
    }

    let group = groupsMap.get(flatId)
    if (!group) {
      group = {
        flatId,
        flatName,
        flatCode,
        floorNumber,
        buildingName,
        boarders: [],
        boarderCount: 0,
        noReceiptCount: 0,
        partialDueCount: 0,
        dueBoarderCount: 0,
        totalDueAmount: 0,
      }
      groupsMap.set(flatId, group)
    }

    group.boarders.push(item)
    group.boarderCount += 1
    if (paymentStatus === 'PARTIAL_DUE') {
      group.partialDueCount += 1
    } else {
      group.noReceiptCount += 1
    }
    if (totalDue > 0) {
      group.dueBoarderCount += 1
      group.totalDueAmount += totalDue
    }
  }

  const flatGroups = Array.from(groupsMap.values())
    .map((g) => ({
      ...g,
      boarders: [...g.boarders].sort((a, b) => {
        if (b.totalDue !== a.totalDue) return b.totalDue - a.totalDue
        return a.seatCode.localeCompare(b.seatCode) || a.fullName.localeCompare(b.fullName)
      }),
    }))
    .sort((a, b) => {
      if (a.flatId === 'unassigned') return 1
      if (b.flatId === 'unassigned') return -1
      const flA = a.floorNumber ?? 999
      const flB = b.floorNumber ?? 999
      if (flA !== flB) return flA - flB
      return a.flatName.localeCompare(b.flatName)
    })

  const totalUncollectedBoarders = flatGroups.reduce((s, g) => s + g.boarderCount, 0)
  const totalNoReceiptCount = flatGroups.reduce((s, g) => s + g.noReceiptCount, 0)
  const noReceiptFlatCount = flatGroups.filter((g) => g.noReceiptCount > 0).length
  const totalPartialPaidWithDuesCount = flatGroups.reduce((s, g) => s + g.partialDueCount, 0)
  const totalWithDuesCount = flatGroups.reduce((s, g) => s + g.dueBoarderCount, 0)
  const totalDueAmount = flatGroups.reduce((s, g) => s + g.totalDueAmount, 0)

  return {
    targetMonth: resolvedMonth,
    flatGroups,
    totalUncollectedBoarders,
    totalNoReceiptCount,
    noReceiptFlatCount,
    totalPartialPaidWithDuesCount,
    totalWithDuesCount,
    totalDueAmount,
  }
}
