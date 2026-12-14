import { isNonCashAccountReceipt } from '@/features/billing/api/useReceipts'
import { decomposeReceiptAmounts, type ReceiptClassificationInput } from '@/utils/receiptClassification'
import type {
  DailyIncomeExpenseRow,
  WeeklyIncomeExpenseRow,
  MonthlyOperatingStatementRow,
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
