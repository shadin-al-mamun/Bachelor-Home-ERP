import { supabase, isSupabaseConfigured } from '@/lib/supabaseClient'
import { decomposeReceiptAmounts, isDepositChargeRecord } from '@/utils/receiptClassification'

export interface RefundExpenseLike {
  id?: string
  amount?: number | string | null
  description?: string | null
  approval_status?: string | null
}

export interface DepositRefundDeduction {
  totalDepositVouchers: number
  totalAdvanceVouchers: number
  totalGeneralRefunds: number
  alreadyRefundedDeposit: number
  alreadyRefundedAdvance: number
}

export interface BoarderDepositSettlementSummary {
  boarderId: string
  boarderName: string
  boarderCode: string
  boarderStatus: string
  leavingDate?: string | null
  lastSeatCode?: string | null
  lastFlatName?: string | null
  latestAllocationId?: string | null
  allocSecurityDeposit: number
  receiptPaidDeposit: number
  receiptAdjustedDeposit: number
  unpaidDepositBillDue: number
  baseHeldDeposit: number
  alreadyRefundedDeposit: number
  alreadyRefundedAdvance: number
  availableDeposit: number
  advanceBalance: number
  totalBilled: number
  totalPaid: number
  outstandingDue: number
  grossRefundable: number
  maxAdjustableAgainstDue: number
  netRefundable: number
  netRemainingDue: number
}

/**
 * Computes how much security deposit and advance balance have already been
 * disbursed back to a boarder via non-rejected expense refund vouchers.
 */
export function computeRefundedAmountsFromExpenses(
  expenses: RefundExpenseLike[],
  heldDepositCap: number
): DepositRefundDeduction {
  const relevantExpenses = (expenses || []).filter((e) => {
    if (e.approval_status === 'REJECTED') return false
    const desc = (e.description || '').toLowerCase()
    return (
      desc.includes('জামানত') ||
      desc.includes('security deposit') ||
      desc.includes('রিফান্ড') ||
      desc.includes('ছাড়পত্র') ||
      desc.includes('ছাড়পত্র')
    )
  })

  const totalDepositVouchers = relevantExpenses
    .filter((e) => {
      const desc = (e.description || '').toLowerCase()
      return desc.includes('জামানত') || desc.includes('security deposit')
    })
    .reduce((sum, e) => sum + (Number(e.amount) || 0), 0)

  const totalAdvanceVouchers = relevantExpenses
    .filter((e) => {
      const desc = (e.description || '').toLowerCase()
      return desc.includes('অগ্রিম') || desc.includes('অতিরিক্ত জমা')
    })
    .reduce((sum, e) => sum + (Number(e.amount) || 0), 0)

  const totalGeneralRefunds = relevantExpenses
    .filter((e) => {
      const desc = (e.description || '').toLowerCase()
      return !desc.includes('জামানত') && !desc.includes('security deposit') && !desc.includes('অগ্রিম')
    })
    .reduce((sum, e) => sum + (Number(e.amount) || 0), 0)

  const safeCap = Math.max(0, heldDepositCap)
  const alreadyRefundedDeposit = Math.min(safeCap, totalDepositVouchers + totalGeneralRefunds)
  const alreadyRefundedAdvance = totalAdvanceVouchers

  return {
    totalDepositVouchers,
    totalAdvanceVouchers,
    totalGeneralRefunds,
    alreadyRefundedDeposit,
    alreadyRefundedAdvance,
  }
}

/**
 * Queries authoritative Supabase ledger data (receipts, charges, dues summary, allocations,
 * and refund expense vouchers) to compute net refundable deposit & settleable dues for any boarder.
 */
export async function fetchBoarderDepositSettlementSummary(params: {
  boarderId?: string
  allocationId?: string
  boarderCode?: string
  boarderName?: string
}): Promise<BoarderDepositSettlementSummary | null> {
  if (!isSupabaseConfigured) {
    return {
      boarderId: params.boarderId || 'mock-boarder',
      boarderName: params.boarderName || 'বর্ডার',
      boarderCode: params.boarderCode || 'BDR-MOCK',
      boarderStatus: 'LEFT',
      leavingDate: null,
      lastSeatCode: null,
      lastFlatName: null,
      latestAllocationId: params.allocationId || null,
      allocSecurityDeposit: 0,
      receiptPaidDeposit: 0,
      receiptAdjustedDeposit: 0,
      unpaidDepositBillDue: 0,
      baseHeldDeposit: 0,
      alreadyRefundedDeposit: 0,
      alreadyRefundedAdvance: 0,
      availableDeposit: 0,
      advanceBalance: 0,
      totalBilled: 0,
      totalPaid: 0,
      outstandingDue: 0,
      grossRefundable: 0,
      maxAdjustableAgainstDue: 0,
      netRefundable: 0,
      netRemainingDue: 0,
    }
  }

  let targetBoarderId = params.boarderId
  let latestAllocationId = params.allocationId || null
  let allocSecurityDeposit = 0
  let lastSeatCode: string | null = null
  let lastFlatName: string | null = null

  if (latestAllocationId) {
    const { data: alloc } = await supabase
      .from('allocations')
      .select('id, boarder_id, security_deposit, seat:seats(seat_code, room:rooms(flat:flats(name, flat_code)))')
      .eq('id', latestAllocationId)
      .maybeSingle()
    if (alloc) {
      if (!targetBoarderId) targetBoarderId = alloc.boarder_id
      allocSecurityDeposit = Number(alloc.security_deposit) || 0
      const seatObj: any = Array.isArray(alloc.seat) ? alloc.seat[0] : alloc.seat
      lastSeatCode = seatObj?.seat_code || null
      const roomObj: any = Array.isArray(seatObj?.room) ? seatObj.room[0] : seatObj?.room
      const flatObj: any = Array.isArray(roomObj?.flat) ? roomObj.flat[0] : roomObj?.flat
      lastFlatName = flatObj?.name || flatObj?.flat_code || null
    }
  }

  if (!targetBoarderId && params.boarderCode) {
    const { data: bdrByCode } = await supabase
      .from('boarders')
      .select('id')
      .eq('boarder_code', params.boarderCode)
      .maybeSingle()
    targetBoarderId = bdrByCode?.id
  }

  if (!targetBoarderId) return null

  const { data: boarderRow } = await supabase
    .from('boarders')
    .select('id, full_name, boarder_code, status, leaving_date')
    .eq('id', targetBoarderId)
    .maybeSingle()

  if (!latestAllocationId || allocSecurityDeposit === 0) {
    const { data: allocRows } = await supabase
      .from('allocations')
      .select('id, security_deposit, status, end_date, seat:seats(seat_code, room:rooms(flat:flats(name, flat_code)))')
      .eq('boarder_id', targetBoarderId)
      .neq('status', 'CANCELLED')
      .order('created_at', { ascending: false })
      .limit(5)

    if (allocRows && allocRows.length > 0) {
      const preferred =
        allocRows.find((a: any) => a.status === 'ACTIVE') ||
        allocRows.find((a: any) => Number(a.security_deposit) > 0) ||
        allocRows[0]
      if (preferred) {
        if (!latestAllocationId) latestAllocationId = preferred.id
        if (allocSecurityDeposit === 0) {
          allocSecurityDeposit = Number(preferred.security_deposit) || 0
        }
        if (!lastSeatCode) {
          const seatObj: any = Array.isArray(preferred.seat) ? preferred.seat[0] : preferred.seat
          lastSeatCode = seatObj?.seat_code || null
          const roomObj: any = Array.isArray(seatObj?.room) ? seatObj.room[0] : seatObj?.room
          const flatObj: any = Array.isArray(roomObj?.flat) ? roomObj.flat[0] : roomObj?.flat
          lastFlatName = flatObj?.name || flatObj?.flat_code || null
        }
      }
    }
  }

  const bCode = boarderRow?.boarder_code || params.boarderCode
  const bName = boarderRow?.full_name || params.boarderName || 'বর্ডার'

  // 1. Fetch receipts (with items) to measure real collected deposit and deposit adjustments
  let receiptPaidDeposit = 0
  let receiptAdjustedDeposit = 0
  try {
    const { data: recsWithItems, error: recErr } = await supabase
      .from('receipts')
      .select('id, amount, payment_method, remarks, transaction_reference, is_void, receipt_items(head_code, head_name, amount, description)')
      .eq('boarder_id', targetBoarderId)
      .eq('is_void', false)

    const recs = !recErr && recsWithItems
      ? recsWithItems
      : (
          await supabase
            .from('receipts')
            .select('id, amount, payment_method, remarks, transaction_reference, is_void')
            .eq('boarder_id', targetBoarderId)
            .eq('is_void', false)
        ).data || []

    recs.forEach((r: any) => {
      const split = decomposeReceiptAmounts(r)
      receiptPaidDeposit += split.depositAmount
      receiptAdjustedDeposit += split.adjustmentAmount
    })
  } catch (err) {
    console.warn('Failed to fetch deposit receipts in settlement summary:', err)
  }

  // 2. Check unpaid deposit bills so uncollected deposit bills never look refundable
  let unpaidDepositBillDue = 0
  let fallbackTotalBilled = 0
  let fallbackTotalPaidCharges = 0
  try {
    const { data: charges } = await supabase
      .from('boarder_charges')
      .select('id, charge_type, description, amount, paid_amount, due_amount, status')
      .eq('boarder_id', targetBoarderId)
      .neq('status', 'VOID')

    ;(charges || []).forEach((c: any) => {
      if (isDepositChargeRecord(c)) {
        const amt = Number(c.amount) || 0
        const paid = Number(c.paid_amount) || 0
        const due = c.due_amount !== undefined && c.due_amount !== null ? Number(c.due_amount) : Math.max(0, amt - paid)
        unpaidDepositBillDue += Math.max(0, due)
      } else {
        fallbackTotalBilled += Number(c.amount) || 0
        fallbackTotalPaidCharges += Number(c.paid_amount) || 0
      }
    })
  } catch (err) {
    console.warn('Failed to inspect boarder charges in settlement summary:', err)
  }

  const baseHeldDeposit =
    receiptPaidDeposit > 0
      ? Math.max(0, receiptPaidDeposit - receiptAdjustedDeposit)
      : unpaidDepositBillDue > 0
        ? 0
        : allocSecurityDeposit

  // 3. Subtract already-disbursed deposit/advance refund expense vouchers
  let alreadyRefundedDeposit = 0
  let alreadyRefundedAdvance = 0
  try {
    let query = supabase
      .from('expenses')
      .select('id, amount, description, approval_status')
      .neq('approval_status', 'REJECTED')

    if (bCode && targetBoarderId && bName) {
      query = query.or(`description.ilike.%${bCode}%,description.ilike.%${targetBoarderId}%,description.ilike.%${bName}%`)
    } else if (bCode && targetBoarderId) {
      query = query.or(`description.ilike.%${bCode}%,description.ilike.%${targetBoarderId}%`)
    } else if (bCode) {
      query = query.ilike('description', `%${bCode}%`)
    } else {
      query = query.ilike('description', `%${targetBoarderId}%`)
    }

    const { data: refExpenses } = await query
    const ded = computeRefundedAmountsFromExpenses(
      refExpenses || [],
      Math.max(allocSecurityDeposit, baseHeldDeposit)
    )
    alreadyRefundedDeposit = ded.alreadyRefundedDeposit
    alreadyRefundedAdvance = ded.alreadyRefundedAdvance
  } catch (err) {
    console.warn('Failed to query refund expense vouchers in settlement summary:', err)
  }

  const availableDeposit = Math.max(0, baseHeldDeposit - alreadyRefundedDeposit)

  // 4. Query authoritative operating dues & advance balance from vw_boarder_dues_summary
  let totalBilled = fallbackTotalBilled
  let totalPaid = fallbackTotalPaidCharges
  let outstandingDue = Math.max(0, fallbackTotalBilled - fallbackTotalPaidCharges)
  let rawAdvance = Math.max(0, fallbackTotalPaidCharges - fallbackTotalBilled)

  try {
    const { data: summary, error } = await supabase
      .from('vw_boarder_dues_summary')
      .select('outstanding_due, total_billed, total_paid, advance_balance')
      .eq('boarder_id', targetBoarderId)
      .maybeSingle()

    if (!error && summary) {
      totalBilled = Number(summary.total_billed || 0)
      totalPaid = Number(summary.total_paid || 0)
      outstandingDue = Number(summary.outstanding_due || 0)
      rawAdvance = Number(summary.advance_balance ?? Math.max(0, totalPaid - totalBilled))
    }
  } catch {
    // fallback values already set
  }

  const advanceBalance = Math.max(0, rawAdvance - alreadyRefundedAdvance)
  const grossRefundable = availableDeposit + advanceBalance
  const maxAdjustableAgainstDue = Math.min(availableDeposit, outstandingDue)
  const netRefundable = Math.max(0, grossRefundable - outstandingDue)
  const netRemainingDue = Math.max(0, outstandingDue - grossRefundable)

  return {
    boarderId: targetBoarderId,
    boarderName: bName,
    boarderCode: bCode || '',
    boarderStatus: boarderRow?.status || 'ACTIVE',
    leavingDate: boarderRow?.leaving_date || null,
    lastSeatCode,
    lastFlatName,
    latestAllocationId,
    allocSecurityDeposit,
    receiptPaidDeposit,
    receiptAdjustedDeposit,
    unpaidDepositBillDue,
    baseHeldDeposit,
    alreadyRefundedDeposit,
    alreadyRefundedAdvance,
    availableDeposit,
    advanceBalance,
    totalBilled,
    totalPaid,
    outstandingDue,
    grossRefundable,
    maxAdjustableAgainstDue,
    netRefundable,
    netRemainingDue,
  }
}

export interface CollectibleBoarderLike {
  id: string
  status?: string | null
  full_name?: string | null
  boarder_code?: string | null
  phone_number?: string | null
  active_allocation?: any
}

/**
 * Selects boarders eligible for receipt collection:
 * - Always includes ACTIVE boarders first.
 * - Includes preSelectedBoarderId regardless of status (e.g. LEFT boarder opened from Dues or Profile).
 * - Includes LEFT boarders who have outstanding dues, OR match an explicit search query.
 */
export function buildCollectibleBoardersList<T extends CollectibleBoarderLike>(params: {
  allBoarders: T[]
  duesBoarderIdsWithDue: Set<string>
  preSelectedBoarderId?: string
  searchQuery?: string
  extraSelectedBoarder?: T | null
}): T[] {
  const {
    allBoarders,
    duesBoarderIdsWithDue,
    preSelectedBoarderId,
    searchQuery = '',
    extraSelectedBoarder,
  } = params

  const hasSearch = searchQuery.trim().length > 0
  const byId = new Map<string, T>()

  allBoarders.forEach((b) => {
    const isActive = !b.status || b.status === 'ACTIVE'
    const isLeft = b.status === 'LEFT'
    const isPreselected = Boolean(preSelectedBoarderId && b.id === preSelectedBoarderId)
    const hasDue = duesBoarderIdsWithDue.has(b.id)

    if (isActive || isPreselected || (isLeft && (hasDue || hasSearch))) {
      byId.set(b.id, b)
    }
  })

  if (extraSelectedBoarder && extraSelectedBoarder.id && !byId.has(extraSelectedBoarder.id)) {
    byId.set(extraSelectedBoarder.id, extraSelectedBoarder)
  }

  return Array.from(byId.values()).sort((a, b) => {
    const rank = (status?: string | null) => (!status || status === 'ACTIVE' ? 0 : status === 'LEFT' ? 1 : 2)
    const rDiff = rank(a.status) - rank(b.status)
    if (rDiff !== 0) return rDiff
    return (a.full_name || '').localeCompare(b.full_name || '')
  })
}
