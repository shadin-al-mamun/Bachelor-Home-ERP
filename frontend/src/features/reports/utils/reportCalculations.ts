import { isNonCashAccountReceipt } from '@/features/billing/api/useReceipts'
import { decomposeReceiptAmounts, type ReceiptClassificationInput } from '@/utils/receiptClassification'
import type {
  DailyIncomeExpenseRow,
  WeeklyIncomeExpenseRow,
  MonthlyOperatingStatementRow,
  OwnerDepositRow,
  DateRangeMealSummaryRow,
} from '../types'

export interface ReportReceiptInput extends ReceiptClassificationInput {
  id?: string
  receipt_date?: string | null
  boarder_id?: string | null
}

export interface ReportIncomeInput {
  id?: string
  income_date?: string | null
  amount?: number | string | null
}

export interface ReportExpenseInput {
  id?: string
  expense_voucher_no?: string | null
  expense_date?: string | null
  amount?: number | string | null
  approval_status?: string | null
  source_account_id?: string | null
  paid_by?: string | null
  flat_id?: string | null
  building_id?: string | null
  description?: string | null
  category?: { id?: string; name?: string } | { id?: string; name?: string }[] | null
}

export interface ReportStaffAdvanceInput {
  id: string
  amount?: number | string | null
  disbursed_from_account_id?: string | null
  voucher_no?: string | null
  expense_id?: string | null
  advance_date?: string | null
  disbursed_by?: string | null
}

/**
 * Converts a YYYY-MM-DD string or ISO timestamp to Asia/Dhaka (UTC+6) YYYY-MM-DD
 * without relying on the host browser's local timezone offset.
 */
export function toDhakaDateKey(value: string | null | undefined, fallback = ''): string {
  if (!value) return fallback
  const trimmed = String(value).trim()
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    return trimmed
  }
  const ms = Date.parse(trimmed)
  if (!Number.isNaN(ms)) {
    return new Date(ms + 6 * 3600 * 1000).toISOString().slice(0, 10)
  }
  return trimmed.length >= 10 ? trimmed.slice(0, 10) : fallback
}

/**
 * Shifts a YYYY-MM-DD date string by the specified number of days in UTC calendar math.
 */
export function shiftDateByDays(dateStr: string, days: number): string {
  const parts = dateStr.split('-').map(Number)
  if (parts.length !== 3 || parts.some((n) => Number.isNaN(n))) return dateStr
  const dt = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2] + days))
  return dt.toISOString().slice(0, 10)
}

function extractCategoryName(
  category: ReportExpenseInput['category'],
  fallback = 'General Operations'
): string {
  if (!category) return fallback
  const single = Array.isArray(category) ? category[0] : category
  return single?.name || fallback
}

/**
 * Returns strictly APPROVED operating expenses for the report period,
 * merging any unlinked disbursed staff advances (consistent with Dashboard & Account Ledgers).
 */
export function resolveApprovedReportExpenses(params: {
  rawExpenses: ReportExpenseInput[]
  rawStaffAdvances?: ReportStaffAdvanceInput[]
  startDate: string
  endDate: string
  managerId?: string
  accountId?: string
  buildingId?: string
  flatId?: string
}): ReportExpenseInput[] {
  const {
    rawExpenses,
    rawStaffAdvances = [],
    startDate,
    endDate,
    managerId,
    accountId,
    buildingId,
    flatId,
  } = params

  const approvedExpenses = rawExpenses.filter((exp) => exp.approval_status === 'APPROVED')

  // Staff advances do not carry flat_id/building_id; skip when building/flat filters are active.
  if (buildingId || flatId || rawStaffAdvances.length === 0) {
    return approvedExpenses
  }

  const merged = [...approvedExpenses]
  for (const adv of rawStaffAdvances) {
    if (!adv.disbursed_from_account_id) continue
    if (managerId && adv.disbursed_by !== managerId) continue
    if (accountId && adv.disbursed_from_account_id !== accountId) continue

    const advDate = toDhakaDateKey(adv.advance_date)
    if (!advDate || advDate < startDate || advDate > endDate) continue

    const alreadyLinked = approvedExpenses.some(
      (e) =>
        (adv.expense_id && e.id === adv.expense_id) ||
        (adv.voucher_no && e.expense_voucher_no === adv.voucher_no) ||
        (adv.voucher_no && e.description && e.description.includes(adv.voucher_no))
    )

    if (!alreadyLinked) {
      merged.push({
        id: `adv-${adv.id}`,
        expense_voucher_no: adv.voucher_no || `ADV-${adv.id.slice(0, 6)}`,
        expense_date: advDate,
        amount: Number(adv.amount) || 0,
        approval_status: 'APPROVED',
        source_account_id: adv.disbursed_from_account_id,
        paid_by: adv.disbursed_by || null,
        category: { name: 'স্টাফ অগ্রিম (Staff Advance)' },
      })
    }
  }

  return merged
}

export interface ReportsCashAndPnLResult {
  regularCashRevenue: number
  cashSecurityDeposits: number
  totalOtherIncome: number
  grossCashRevenue: number
  totalOperatingExpense: number
  netOperatingSurplus: number
  dailyIncomeExpense: DailyIncomeExpenseRow[]
  weeklyIncomeExpense: WeeklyIncomeExpenseRow[]
  monthlyOperatingStatement: MonthlyOperatingStatementRow[]
}

/**
 * Computes cash-basis Daily, Weekly, and Monthly P&L reports consistent with the Executive Dashboard:
 * - Includes regular bill cash collections & genuine cash security deposits ([SECURITY_DEPOSIT])
 * - Strictly excludes non-cash [OPENING_DEPOSIT], [OFFLINE_DEPOSIT], and [DEPOSIT_ADJUSTMENT] / ADJUSTMENT
 * - Counts only APPROVED expenses (+ unlinked staff advances)
 * - Groups timestamps in Asia/Dhaka (+06:00) calendar dates
 */
export function computeReportsCashAndPnL(params: {
  receipts: ReportReceiptInput[]
  incomes: ReportIncomeInput[]
  approvedExpenses: ReportExpenseInput[]
  startDate: string
}): ReportsCashAndPnLResult {
  const { receipts, incomes, approvedExpenses, startDate } = params

  const dailyMap = new Map<string, DailyIncomeExpenseRow>()

  let regularCashRevenue = 0
  let cashSecurityDeposits = 0

  for (const r of receipts) {
    if (r.is_void) continue
    if (isNonCashAccountReceipt(r)) continue

    const breakdown = decomposeReceiptAmounts(r)
    const cashReceiptAmount = breakdown.regularAmount + breakdown.depositAmount
    if (cashReceiptAmount <= 0) continue

    regularCashRevenue += breakdown.regularAmount
    cashSecurityDeposits += breakdown.depositAmount

    const dateKey = toDhakaDateKey(r.receipt_date, startDate)
    const current = dailyMap.get(dateKey) || {
      date: dateKey,
      rentReceipts: 0,
      otherIncomes: 0,
      totalInflow: 0,
      operatingExpenses: 0,
      netBalance: 0,
      transactionCount: 0,
    }
    current.rentReceipts += cashReceiptAmount
    current.totalInflow += cashReceiptAmount
    current.transactionCount += 1
    dailyMap.set(dateKey, current)
  }

  let totalOtherIncome = 0
  for (const inc of incomes) {
    const amt = Number(inc.amount) || 0
    totalOtherIncome += amt

    const dateKey = toDhakaDateKey(inc.income_date, startDate)
    const current = dailyMap.get(dateKey) || {
      date: dateKey,
      rentReceipts: 0,
      otherIncomes: 0,
      totalInflow: 0,
      operatingExpenses: 0,
      netBalance: 0,
      transactionCount: 0,
    }
    current.otherIncomes += amt
    current.totalInflow += amt
    current.transactionCount += 1
    dailyMap.set(dateKey, current)
  }

  const expenseCatMap = new Map<string, number>()
  let totalOperatingExpense = 0

  for (const exp of approvedExpenses) {
    if (exp.approval_status !== 'APPROVED') continue
    const amt = Number(exp.amount) || 0
    totalOperatingExpense += amt

    const catName = extractCategoryName(exp.category)
    expenseCatMap.set(catName, (expenseCatMap.get(catName) || 0) + amt)

    const dateKey = toDhakaDateKey(exp.expense_date, startDate)
    const current = dailyMap.get(dateKey) || {
      date: dateKey,
      rentReceipts: 0,
      otherIncomes: 0,
      totalInflow: 0,
      operatingExpenses: 0,
      netBalance: 0,
      transactionCount: 0,
    }
    current.operatingExpenses += amt
    current.transactionCount += 1
    dailyMap.set(dateKey, current)
  }

  const dailyIncomeExpense: DailyIncomeExpenseRow[] = Array.from(dailyMap.values())
    .map((r) => ({
      ...r,
      netBalance: r.totalInflow - r.operatingExpenses,
    }))
    .sort((a, b) => b.date.localeCompare(a.date))

  const weeklyMap = new Map<string, WeeklyIncomeExpenseRow>()
  for (const day of dailyIncomeExpense) {
    const parts = day.date.split('-').map(Number)
    if (parts.length !== 3 || parts.some((n) => Number.isNaN(n))) continue
    const d = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2]))
    const dayOfWeek = d.getUTCDay()
    const mondayOffset = (dayOfWeek + 6) % 7
    const monday = new Date(d)
    monday.setUTCDate(d.getUTCDate() - mondayOffset)
    const sunday = new Date(monday)
    sunday.setUTCDate(monday.getUTCDate() + 6)

    const startStr = monday.toISOString().slice(0, 10)
    const endStr = sunday.toISOString().slice(0, 10)
    const weekKey = `${startStr} to ${endStr}`

    const current = weeklyMap.get(weekKey) || {
      weekLabel: `সপ্তাহ: ${monday.toLocaleDateString('en-GB', {
        day: '2-digit',
        month: 'short',
        timeZone: 'UTC',
      })}`,
      startDate: startStr,
      endDate: endStr,
      totalIncome: 0,
      totalExpense: 0,
      netMargin: 0,
      receiptCount: 0,
      expenseCount: 0,
    }
    current.totalIncome += day.totalInflow
    current.totalExpense += day.operatingExpenses
    current.netMargin += day.netBalance
    current.receiptCount += day.rentReceipts > 0 ? 1 : 0
    current.expenseCount += day.operatingExpenses > 0 ? 1 : 0
    weeklyMap.set(weekKey, current)
  }

  const weeklyIncomeExpense: WeeklyIncomeExpenseRow[] = Array.from(weeklyMap.values()).sort(
    (a, b) => b.startDate.localeCompare(a.startDate)
  )

  const grossCashRevenue = regularCashRevenue + cashSecurityDeposits + totalOtherIncome
  const netOperatingSurplus = grossCashRevenue - totalOperatingExpense

  const monthlyOperatingStatement: MonthlyOperatingStatementRow[] = [
    {
      category: 'ভাড়া ও বিল আদায় (Boarder Rent & Bill Collections)',
      type: 'INCOME',
      amount: regularCashRevenue,
      percentageOfRevenue: grossCashRevenue ? (regularCashRevenue / grossCashRevenue) * 100 : 0,
    },
    {
      category: 'নগদ জামানত সংগ্রহ (Cash Security Deposits)',
      type: 'INCOME',
      amount: cashSecurityDeposits,
      percentageOfRevenue: grossCashRevenue ? (cashSecurityDeposits / grossCashRevenue) * 100 : 0,
    },
    {
      category: 'অন্যান্য আয় (Non-Rent / Other Incomes)',
      type: 'INCOME',
      amount: totalOtherIncome,
      percentageOfRevenue: grossCashRevenue ? (totalOtherIncome / grossCashRevenue) * 100 : 0,
    },
    {
      category: 'মোট নগদ আয় (TOTAL OPERATING REVENUE)',
      type: 'SUMMARY',
      amount: grossCashRevenue,
      percentageOfRevenue: grossCashRevenue > 0 ? 100 : 0,
    },
  ]

  const sortedExpenseCats = Array.from(expenseCatMap.entries()).sort((a, b) => b[1] - a[1])
  for (const [catName, amt] of sortedExpenseCats) {
    monthlyOperatingStatement.push({
      category: `খরচ: ${catName}`,
      type: 'EXPENSE',
      amount: amt,
      percentageOfRevenue: grossCashRevenue ? (amt / grossCashRevenue) * 100 : 0,
    })
  }

  monthlyOperatingStatement.push({
    category: 'মোট পরিচালন ব্যয় (TOTAL OPERATING EXPENSES)',
    type: 'SUMMARY',
    amount: totalOperatingExpense,
    percentageOfRevenue: grossCashRevenue ? (totalOperatingExpense / grossCashRevenue) * 100 : 0,
  })

  monthlyOperatingStatement.push({
    category: 'নিট পরিচালন উদ্বৃত্ত / মুনাফা (NET OPERATING SURPLUS)',
    type: 'SUMMARY',
    amount: netOperatingSurplus,
    percentageOfRevenue: grossCashRevenue ? (netOperatingSurplus / grossCashRevenue) * 100 : 0,
  })

  return {
    regularCashRevenue,
    cashSecurityDeposits,
    totalOtherIncome,
    grossCashRevenue,
    totalOperatingExpense,
    netOperatingSurplus,
    dailyIncomeExpense,
    weeklyIncomeExpense,
    monthlyOperatingStatement,
  }
}

export interface ReportTransferAccountInfo {
  id?: string | null
  account_name?: string | null
  account_number?: string | null
  account_type?: string | null
  assigned_manager_id?: string | null
}

export interface ReportAccountTransferInput {
  id?: string
  transfer_number?: string | null
  from_account_id?: string | null
  to_account_id?: string | null
  amount?: number | string | null
  transfer_date?: string | null
  created_at?: string | null
  reference?: string | null
  remarks?: string | null
  status?: string | null
  created_by?: string | null
  reviewed_by?: string | null
  reviewed_at?: string | null
  updated_at?: string | null
  from_account?: ReportTransferAccountInfo | ReportTransferAccountInfo[] | null
  to_account?: ReportTransferAccountInfo | ReportTransferAccountInfo[] | null
  creator?: { id?: string | null; full_name?: string | null } | Array<{ id?: string | null; full_name?: string | null }> | null
  reviewer?: { id?: string | null; full_name?: string | null } | Array<{ id?: string | null; full_name?: string | null }> | null
}

function pickSingle<T>(val: T | T[] | null | undefined): T | null {
  if (!val) return null
  return Array.isArray(val) ? val[0] ?? null : val
}

function isManagerCashDrawerAccount(acc: ReportTransferAccountInfo | null): boolean {
  if (!acc) return false
  const accType = String(acc.account_type || '').toUpperCase()
  if (accType === 'CASH_MANAGER') return true
  if (accType === 'CASH_OWNER' || accType === 'BANK' || accType === 'MFS') return false
  const accNum = String(acc.account_number || '').toUpperCase()
  const accName = String(acc.account_name || '').toLowerCase()
  return (
    accNum.startsWith('MGR-') ||
    accName.includes('manager') ||
    accName.includes('ম্যানেজার') ||
    accName.includes('ক্যাশ ড্রয়ার') ||
    accName.includes('ক্যাশ ড্রয়ার')
  )
}

function isOwnerOrMainVaultAccount(acc: ReportTransferAccountInfo | null): boolean {
  if (!acc) return false
  if (isManagerCashDrawerAccount(acc)) return false
  const accType = String(acc.account_type || '').toUpperCase()
  if (accType === 'CASH_OWNER' || accType === 'BANK' || accType === 'MFS') return true
  const accNum = String(acc.account_number || '').toUpperCase()
  const accName = String(acc.account_name || '').toLowerCase()
  return (
    accNum.includes('MAIN') ||
    accName.includes('main') ||
    accName.includes('মেইন') ||
    accName.includes('owner') ||
    accName.includes('ওনার') ||
    accName.includes('admin') ||
    accName.includes('এডমিন') ||
    accName.includes('অ্যাডমিন') ||
    accName.includes('vault')
  )
}

/**
 * Identifies funds transferred from a Manager Cash Drawer into the Hostel Main / Owner / Bank account
 * via the Account Transfers module (`/finance/transfers`).
 */
export function isManagerToOwnerAccountTransfer(transfer: ReportAccountTransferInput): boolean {
  if (transfer.from_account_id && transfer.to_account_id && transfer.from_account_id === transfer.to_account_id) {
    return false
  }
  const fromAcc = pickSingle(transfer.from_account)
  const toAcc = pickSingle(transfer.to_account)
  return isManagerCashDrawerAccount(fromAcc) && isOwnerOrMainVaultAccount(toAcc)
}

/**
 * Combines legacy `owner_deposits` rows with Manager-to-Main/Owner `account_transfers`
 * so the Owner Deposit Report reflects real deposits made from `/finance/transfers`.
 */
export function buildOwnerDepositReportRows(params: {
  rawOwnerDeposits: any[]
  rawTransfers: ReportAccountTransferInput[]
  profileNameMap?: Map<string, string>
  startDate: string
  endDate: string
  managerId?: string
  accountId?: string
}): OwnerDepositRow[] {
  const {
    rawOwnerDeposits,
    rawTransfers,
    profileNameMap = new Map<string, string>(),
    startDate,
    endDate,
    managerId,
    accountId,
  } = params

  const rows: OwnerDepositRow[] = []
  const seenKeys = new Set<string>()

  for (const dep of rawOwnerDeposits) {
    const depDate = toDhakaDateKey(dep.created_at, startDate)
    if (depDate < startDate || depDate > endDate) continue
    if (managerId && dep.manager_id !== managerId) continue
    if (accountId && dep.from_account_id !== accountId && dep.to_account_id !== accountId) continue

    const mgr = pickSingle<any>(dep.manager)
    const fromAcc = pickSingle<any>(dep.from_account)
    const toAcc = pickSingle<any>(dep.to_account)
    const conf = pickSingle<any>(dep.confirmer)

    const depNo = dep.deposit_number || `DEP-${dep.id}`
    seenKeys.add(depNo)

    rows.push({
      depositNumber: depNo,
      date: depDate || '—',
      managerName: mgr?.full_name || profileNameMap.get(dep.manager_id) || 'ম্যানেজার',
      fromAccountName: fromAcc?.account_name || 'Manager Cash Box',
      toAccountName: toAcc?.account_name || 'Hostel Main Account',
      amount: Number(dep.amount) || 0,
      paymentMethod: dep.payment_method || 'CASH',
      transactionRef: dep.transaction_reference || '—',
      status: dep.status || 'CONFIRMED',
      confirmedBy: conf?.full_name || profileNameMap.get(dep.confirmed_by) || '—',
      confirmedAt: dep.confirmed_at ? toDhakaDateKey(dep.confirmed_at) : '—',
    })
  }

  for (const tr of rawTransfers) {
    if (!isManagerToOwnerAccountTransfer(tr)) continue

    const trDate = toDhakaDateKey(tr.transfer_date || tr.created_at)
    if (!trDate || trDate < startDate || trDate > endDate) continue

    const fromAcc = pickSingle(tr.from_account)
    const toAcc = pickSingle(tr.to_account)
    const creator = pickSingle(tr.creator)
    const reviewer = pickSingle(tr.reviewer)

    if (managerId && tr.created_by !== managerId && fromAcc?.assigned_manager_id !== managerId) {
      continue
    }
    if (accountId && tr.from_account_id !== accountId && tr.to_account_id !== accountId) {
      continue
    }

    const depNo = tr.transfer_number || `TRF-${tr.id || ''}`
    if (seenKeys.has(depNo)) continue
    seenKeys.add(depNo)

    const rawStatus = String(tr.status || 'APPROVED').toUpperCase()
    const normalizedStatus =
      rawStatus === 'APPROVED' ? 'CONFIRMED' : rawStatus === 'REJECTED' ? 'REJECTED' : 'PENDING'

    const managerName =
      (fromAcc?.assigned_manager_id && profileNameMap.get(fromAcc.assigned_manager_id)) ||
      creator?.full_name ||
      (tr.created_by && profileNameMap.get(tr.created_by)) ||
      'ম্যানেজার'

    const confirmerName =
      reviewer?.full_name ||
      (tr.reviewed_by && profileNameMap.get(tr.reviewed_by)) ||
      (normalizedStatus === 'CONFIRMED' ? 'অ্যাডমিন / রিসিভ অনুমোদিত' : normalizedStatus === 'REJECTED' ? 'প্রত্যাখ্যাত' : 'অপেক্ষমাণ')

    const confirmedAtStr =
      normalizedStatus === 'PENDING'
        ? '—'
        : toDhakaDateKey(tr.reviewed_at || tr.updated_at || tr.transfer_date || tr.created_at) || '—'

    rows.push({
      depositNumber: depNo,
      date: trDate,
      managerName,
      fromAccountName: fromAcc?.account_name || 'ম্যানেজার ক্যাশ ড্রয়ার',
      toAccountName: toAcc?.account_name || 'Hostel Main Account (মেইন একাউন্ট)',
      amount: Number(tr.amount) || 0,
      paymentMethod: tr.reference ? `ট্রান্সফার (${tr.reference})` : 'ফান্ড ট্রান্সফার',
      transactionRef: tr.reference || tr.remarks || '—',
      status: normalizedStatus,
      confirmedBy: confirmerName,
      confirmedAt: confirmedAtStr,
    })
  }

  return rows.sort((a, b) => b.date.localeCompare(a.date))
}

export interface ReportMealBoarderInput {
  id: string
  full_name?: string | null
  boarder_code?: string | null
  admission_date?: string | null
  institution?: string | null
  status?: string | null
}

export interface ReportMealAllocationInput {
  id?: string
  boarder_id?: string | null
  start_date?: string | null
  end_date?: string | null
  status?: string | null
  remarks?: string | null
  boarder?: ReportMealBoarderInput | ReportMealBoarderInput[] | null
  seat?: {
    id?: string
    seat_name?: string | null
    room?: {
      id?: string
      flat?: {
        id?: string
        name?: string | null
        building_id?: string | null
        building?: { id?: string; name?: string | null } | Array<{ id?: string; name?: string | null }> | null
      } | Array<{
        id?: string
        name?: string | null
        building_id?: string | null
        building?: { id?: string; name?: string | null } | Array<{ id?: string; name?: string | null }> | null
      }> | null
    } | Array<any> | null
  } | Array<any> | null
}

export interface ReportMealSelectionInput {
  boarder_id?: string | null
  meal_date?: string | null
  breakfast?: boolean | null
  lunch?: boolean | null
  dinner?: boolean | null
}

export interface ReportGuestMealInput {
  boarder_id?: string | null
  meal_date?: string | null
  session?: string | null
  guest_count?: number | string | null
  status?: string | null
}

const STAFF_FREE_MEAL_KEYWORDS = ['কর্মচারী', 'স্টাফ', 'ফ্রি মিল']

export function hasStaffFreeMealKeyword(text: string | null | undefined): boolean {
  if (!text) return false
  return STAFF_FREE_MEAL_KEYWORDS.some((kw) => text.includes(kw))
}

/**
 * Computes total meals consumed (Breakfast = 0.5, Lunch = 1.0, Dinner = 1.0, plus confirmed Guest meals)
 * over any arbitrary [startDate, endDate] range under the Opt-Out meal policy.
 */
export function buildDateRangeMealSummaryRows(params: {
  rawBoarders: ReportMealBoarderInput[]
  rawAllocations: ReportMealAllocationInput[]
  rawSelections: ReportMealSelectionInput[]
  rawGuestBookings?: ReportGuestMealInput[]
  mealSettings?: {
    breakfast_enabled?: boolean | null
    lunch_enabled?: boolean | null
    dinner_enabled?: boolean | null
  } | null
  mealRate?: {
    breakfast_rate?: number | string | null
    lunch_rate?: number | string | null
    dinner_rate?: number | string | null
  } | null
  startDate: string
  endDate: string
  buildingId?: string
  flatId?: string
}): DateRangeMealSummaryRow[] {
  const {
    rawBoarders,
    rawAllocations,
    rawSelections,
    rawGuestBookings = [],
    mealSettings,
    mealRate,
    startDate,
    endDate,
    buildingId,
    flatId,
  } = params

  if (!startDate || !endDate || startDate > endDate) {
    return []
  }

  const bEnabled = mealSettings?.breakfast_enabled ?? true
  const lEnabled = mealSettings?.lunch_enabled ?? true
  const dEnabled = mealSettings?.dinner_enabled ?? true

  const bRate = Number(mealRate?.breakfast_rate ?? 26)
  const lRate = Number(mealRate?.lunch_rate ?? 52)
  const dRate = Number(mealRate?.dinner_rate ?? 52)

  // Enumerate all calendar days in [startDate, endDate] safely (capped at 400 days)
  const dateList: string[] = []
  let cursor = startDate
  for (let i = 0; i < 400 && cursor <= endDate; i++) {
    dateList.push(cursor)
    cursor = shiftDateByDays(cursor, 1)
  }

  const boarderMap = new Map<string, ReportMealBoarderInput>()
  rawBoarders.forEach((b) => {
    if (b?.id) boarderMap.set(b.id, b)
  })

  const allocsByBoarder = new Map<string, ReportMealAllocationInput[]>()
  rawAllocations.forEach((alloc) => {
    const embeddedBoarder = pickSingle(alloc.boarder)
    const bId = alloc.boarder_id || embeddedBoarder?.id
    if (!bId) return
    if (embeddedBoarder && !boarderMap.has(bId)) {
      boarderMap.set(bId, embeddedBoarder)
    }
    const list = allocsByBoarder.get(bId) || []
    list.push(alloc)
    allocsByBoarder.set(bId, list)
  })

  const selMap = new Map<string, ReportMealSelectionInput>()
  rawSelections.forEach((sel) => {
    if (!sel.boarder_id) return
    const dKey = toDhakaDateKey(sel.meal_date)
    if (!dKey || dKey < startDate || dKey > endDate) return
    selMap.set(`${sel.boarder_id}_${dKey}`, sel)
  })

  const guestMap = new Map<string, ReportGuestMealInput[]>()
  rawGuestBookings.forEach((gb) => {
    if (!gb.boarder_id) return
    if (String(gb.status || '').toUpperCase() !== 'CONFIRMED') return
    const dKey = toDhakaDateKey(gb.meal_date)
    if (!dKey || dKey < startDate || dKey > endDate) return
    const list = guestMap.get(gb.boarder_id) || []
    list.push(gb)
    guestMap.set(gb.boarder_id, list)
  })

  const rows: DateRangeMealSummaryRow[] = []

  for (const [boarderId, boarder] of boarderMap.entries()) {
    if (String(boarder.status || '').toUpperCase() === 'REJECTED') continue

    const allBoarderAllocs = allocsByBoarder.get(boarderId) || []
    const eligibleAllocs = allBoarderAllocs.filter((alloc) => {
      const allocStatus = String(alloc.status || '').toUpperCase()
      if (allocStatus === 'ACTIVE') {
        return String(boarder.status || 'ACTIVE').toUpperCase() === 'ACTIVE'
      }
      return (
        ['ENDED', 'TRANSFERRED', 'COMPLETED', 'CHECKED_OUT', 'RELEASED'].includes(allocStatus) &&
        Boolean(alloc.end_date)
      )
    })

    if (eligibleAllocs.length === 0) continue

    // Resolve location and date window per eligible allocation
    const parsedAllocs = eligibleAllocs.map((alloc) => {
      const seat = pickSingle<any>(alloc.seat)
      const room = pickSingle<any>(seat?.room)
      const flat = pickSingle<any>(room?.flat)
      const building = pickSingle<any>(flat?.building)
      const allocFlatId = flat?.id || ''
      const allocBuildingId = flat?.building_id || building?.id || ''
      const allocStart = (alloc.start_date || boarder.admission_date || startDate).slice(0, 10)
      const allocEnd = alloc.end_date ? alloc.end_date.slice(0, 10) : ''

      return {
        alloc,
        flatId: allocFlatId,
        buildingId: allocBuildingId,
        flatName: flat?.name || 'অনির্ধারিত',
        seatName: seat?.seat_name || 'সিট',
        allocStart,
        allocEnd,
      }
    })

    const matchingAllocs = parsedAllocs.filter((item) => {
      if (buildingId && item.buildingId !== buildingId) return false
      if (flatId && item.flatId !== flatId) return false
      return true
    })

    if (matchingAllocs.length === 0) continue

    const displayAlloc =
      matchingAllocs.find((a) => String(a.alloc.status || '').toUpperCase() === 'ACTIVE') ||
      matchingAllocs[0]

    let activeDays = 0
    let resB = 0
    let resL = 0
    let resD = 0

    for (const dStr of dateList) {
      const covered = matchingAllocs.some(
        (item) => dStr >= item.allocStart && (!item.allocEnd || dStr <= item.allocEnd)
      )
      if (!covered) continue

      activeDays += 1
      const sel = selMap.get(`${boarderId}_${dStr}`)
      if (sel) {
        if (sel.breakfast && bEnabled) resB += 1
        if (sel.lunch && lEnabled) resL += 1
        if (sel.dinner && dEnabled) resD += 1
      } else {
        if (bEnabled) resB += 1
        if (lEnabled) resL += 1
        if (dEnabled) resD += 1
      }
    }

    let guestB = 0
    let guestL = 0
    let guestD = 0
    const bdrGuests = guestMap.get(boarderId) || []
    bdrGuests.forEach((gb) => {
      const cnt = Number(gb.guest_count) || 1
      const sess = String(gb.session || '').toUpperCase()
      if (sess === 'BREAKFAST') guestB += cnt
      else if (sess === 'LUNCH') guestL += cnt
      else if (sess === 'DINNER') guestD += cnt
    })

    if (activeDays === 0 && guestB === 0 && guestL === 0 && guestD === 0) {
      continue
    }

    const breakfastCount = resB + guestB
    const lunchCount = resL + guestL
    const dinnerCount = resD + guestD

    const residentMeals = Math.round(((resB * 0.5) + resL + resD) * 10) / 10
    const guestMeals = Math.round(((guestB * 0.5) + guestL + guestD) * 10) / 10
    const totalMeals = Math.round((residentMeals + guestMeals) * 10) / 10

    const isStaffFreeMeal =
      hasStaffFreeMealKeyword(boarder.institution) ||
      matchingAllocs.some((item) => hasStaffFreeMealKeyword(item.alloc.remarks))

    const estimatedCost = isStaffFreeMeal
      ? 0
      : Math.round(((breakfastCount * bRate) + (lunchCount * lRate) + (dinnerCount * dRate)) * 100) / 100

    rows.push({
      boarderId,
      boarderName: boarder.full_name || 'অজ্ঞাত বোর্ডার',
      boarderCode: boarder.boarder_code || '—',
      flatName: displayAlloc.flatName,
      seatName: displayAlloc.seatName,
      activeDays,
      breakfastCount,
      lunchCount,
      dinnerCount,
      guestMeals,
      residentMeals,
      totalMeals,
      estimatedCost,
      isStaffFreeMeal,
    })
  }

  return rows.sort((a, b) => {
    const flatCmp = a.flatName.localeCompare(b.flatName)
    if (flatCmp !== 0) return flatCmp
    return a.boarderName.localeCompare(b.boarderName)
  })
}
