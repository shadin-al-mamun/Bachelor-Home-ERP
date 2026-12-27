export interface MealSelectionLike {
  meal_date: string
  breakfast?: boolean | null
  lunch?: boolean | null
  dinner?: boolean | null
}

export interface GuestBookingLike {
  meal_date: string
  session: string
  guest_count?: number | null
  total_amount?: number | null
  status?: string | null
}

export interface OptOutMonthMealSummaryInput {
  todayStr: string
  maxDateStr?: string
  hasActiveSeat: boolean
  admissionDate?: string | null
  allocationStartDate?: string | null
  allocationEndDate?: string | null
  selections: MealSelectionLike[]
  guestBookings?: GuestBookingLike[]
  breakfastEnabled?: boolean
  lunchEnabled?: boolean
  dinnerEnabled?: boolean
  breakfastRate?: number
  lunchRate?: number
  dinnerRate?: number
  officialMealBillAmount?: number
}

export interface OptOutMonthMealSummaryResult {
  residentMealsCount: number
  guestMealsCount: number
  totalCompletedMeals: number
  estimatedMealCost: number
  totalCalculatedCost: number
}

export function getMonthLastDateStr(yearMonth: string): string {
  const [y, m] = yearMonth.slice(0, 7).split('-').map(Number)
  if (!y || !m) return `${yearMonth}-28`
  const lastDay = new Date(y, m, 0).getDate()
  return `${y}-${String(m).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`
}

function shiftIsoDateDays(dateStr: string, deltaDays: number): string {
  const [y, m, d] = dateStr.slice(0, 10).split('-').map(Number)
  if (!y || !m || !d) return dateStr
  const dt = new Date(Date.UTC(y, m - 1, d + deltaDays))
  return dt.toISOString().slice(0, 10)
}

/**
 * Returns a [startDate, endDate] query range covering BOTH:
 * - The full current billing month (YYYY-MM-01 .. YYYY-MM-lastDay) so all
 *   Opt-Out records from the 1st of the month onward are always included, AND
 * - At least [today - 2 days, today + 14 days] for cross-month date strips/toggles.
 */
export function getPortalMealSelectionsRange(todayStr: string): {
  startDate: string
  endDate: string
} {
  const safeToday = todayStr.slice(0, 10)
  const monthPrefix = safeToday.slice(0, 7)
  const monthStart = `${monthPrefix}-01`
  const monthEnd = getMonthLastDateStr(monthPrefix)
  const twoDaysAgo = shiftIsoDateDays(safeToday, -2)
  const fourteenDaysAhead = shiftIsoDateDays(safeToday, 14)

  return {
    startDate: twoDaysAgo < monthStart ? twoDaysAgo : monthStart,
    endDate: fourteenDaysAhead > monthEnd ? fourteenDaysAhead : monthEnd,
  }
}

/**
 * Computes current-month Opt-Out meal count & cost from month/admission start
 * up to maxDateStr (defaults to todayStr, or month-end when computing forecast).
 * Any unrecorded resident day between effectiveStart and effectiveEnd defaults
 * to enabled sessions ON, matching BoarderMealRecordsTab & monthly meal sheets.
 */
export function computeOptOutMonthMealSummary({
  todayStr,
  maxDateStr,
  hasActiveSeat,
  admissionDate,
  allocationStartDate,
  allocationEndDate,
  selections,
  guestBookings = [],
  breakfastEnabled = true,
  lunchEnabled = true,
  dinnerEnabled = true,
  breakfastRate = 0,
  lunchRate = 0,
  dinnerRate = 0,
  officialMealBillAmount = 0,
}: OptOutMonthMealSummaryInput): OptOutMonthMealSummaryResult {
  const currentMonthStr = todayStr.slice(0, 7)
  const monthStart = `${currentMonthStr}-01`
  const boundaryDate = (maxDateStr || todayStr).slice(0, 10)

  const rawStart = (admissionDate || allocationStartDate || '').slice(0, 10)
  const rawEnd = (allocationEndDate || '').slice(0, 10)

  const effectiveStart = rawStart && rawStart > monthStart ? rawStart : monthStart
  const effectiveEnd = rawEnd && rawEnd < boundaryDate ? rawEnd : boundaryDate

  let residentMealsCount = 0
  let estimatedResidentCost = 0

  if (hasActiveSeat && effectiveStart <= effectiveEnd && effectiveStart.startsWith(currentMonthStr)) {
    const selMap = new Map<string, MealSelectionLike>()
    selections.forEach((s) => {
      if (s.meal_date) {
        selMap.set(s.meal_date.slice(0, 10), s)
      }
    })

    const [y, m, startDay] = effectiveStart.split('-').map(Number)
    const [endY, endM, endDay] = effectiveEnd.split('-').map(Number)

    if (y === endY && m === endM && startDay >= 1 && endDay >= startDay) {
      for (let day = startDay; day <= endDay; day++) {
        const dStr = `${currentMonthStr}-${String(day).padStart(2, '0')}`
        const sel = selMap.get(dStr)

        const bActive = sel ? Boolean(sel.breakfast) && breakfastEnabled : breakfastEnabled
        const lActive = sel ? Boolean(sel.lunch) && lunchEnabled : lunchEnabled
        const dActive = sel ? Boolean(sel.dinner) && dinnerEnabled : dinnerEnabled

        if (bActive) {
          residentMealsCount += 0.5
          estimatedResidentCost += breakfastRate
        }
        if (lActive) {
          residentMealsCount += 1.0
          estimatedResidentCost += lunchRate
        }
        if (dActive) {
          residentMealsCount += 1.0
          estimatedResidentCost += dinnerRate
        }
      }
    }
  }

  // Deduplicate confirmed guest meal bookings by date + session
  const seenMonthKeys = new Set<string>()
  let guestMealsCount = 0
  let guestMealsCost = 0

  guestBookings.forEach((b) => {
    if (!b.meal_date || !b.meal_date.startsWith(currentMonthStr) || b.meal_date > boundaryDate) return
    if (b.status && b.status !== 'CONFIRMED') return
    const sess = String(b.session || '').toUpperCase()
    const key = `${b.meal_date.slice(0, 10)}_${sess}`
    if (seenMonthKeys.has(key)) return
    seenMonthKeys.add(key)

    const rawCount = Number(b.guest_count) || 0
    const weight = sess === 'BREAKFAST' ? 0.5 : 1.0
    guestMealsCount += rawCount * weight

    const fallbackRate = sess === 'BREAKFAST' ? breakfastRate : sess === 'LUNCH' ? lunchRate : dinnerRate
    guestMealsCost += Number(b.total_amount) || rawCount * fallbackRate
  })

  const roundedResident = Math.round(residentMealsCount * 10) / 10
  const roundedGuest = Math.round(guestMealsCount * 10) / 10
  const totalCompletedMeals = Math.round((roundedResident + roundedGuest) * 10) / 10
  const estimatedMealCost = Math.round((estimatedResidentCost + guestMealsCost) * 100) / 100
  const totalCalculatedCost =
    officialMealBillAmount > 0 ? officialMealBillAmount : estimatedMealCost

  return {
    residentMealsCount: roundedResident,
    guestMealsCount: roundedGuest,
    totalCompletedMeals,
    estimatedMealCost,
    totalCalculatedCost,
  }
}

export function computeOptOutMonthMealForecast(
  input: Omit<OptOutMonthMealSummaryInput, 'maxDateStr'>
): {
  soFar: OptOutMonthMealSummaryResult
  forecast: OptOutMonthMealSummaryResult
} {
  const monthEndStr = getMonthLastDateStr(input.todayStr.slice(0, 7))
  const soFar = computeOptOutMonthMealSummary({
    ...input,
    maxDateStr: input.todayStr,
  })
  const forecast = computeOptOutMonthMealSummary({
    ...input,
    maxDateStr: monthEndStr,
  })
  return { soFar, forecast }
}
