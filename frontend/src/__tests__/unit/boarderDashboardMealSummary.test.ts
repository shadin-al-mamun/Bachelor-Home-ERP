import { describe, it, expect } from 'vitest'
import {
  computeOptOutMonthMealSummary,
  computeOptOutMonthMealForecast,
  getPortalMealSelectionsRange,
} from '@/utils/mealSummary'

describe('boarderDashboardMealSummary (Opt-Out month summary)', () => {
  it('counts unrecorded resident days up to today using Opt-Out default when meal_selections is empty', () => {
    const res = computeOptOutMonthMealSummary({
      todayStr: '2026-12-05',
      hasActiveSeat: true,
      admissionDate: '2026-12-01',
      selections: [],
      guestBookings: [],
      breakfastRate: 26,
      lunchRate: 52,
      dinnerRate: 52,
    })

    // 5 days * (0.5 breakfast + 1.0 lunch + 1.0 dinner) = 12.5 meals; 5 * (26+52+52) = 650
    expect(res.residentMealsCount).toBe(12.5)
    expect(res.totalCompletedMeals).toBe(12.5)
    expect(res.estimatedMealCost).toBe(650)
    expect(res.totalCalculatedCost).toBe(650)
  })

  it('respects explicit opt-out rows and mid-month admission date', () => {
    const res = computeOptOutMonthMealSummary({
      todayStr: '2026-12-05',
      hasActiveSeat: true,
      admissionDate: '2026-12-03',
      selections: [
        { meal_date: '2026-12-04', breakfast: false, lunch: true, dinner: false },
      ],
      guestBookings: [
        { meal_date: '2026-12-05', session: 'LUNCH', guest_count: 1, total_amount: 52, status: 'CONFIRMED' },
      ],
      breakfastRate: 26,
      lunchRate: 52,
      dinnerRate: 52,
    })

    // Dec 3: 2.5 (130), Dec 4: 1.0 (52), Dec 5: 2.5 (130) => 6.0 resident + 1.0 guest = 7.0; cost = 312 + 52 = 364
    expect(res.residentMealsCount).toBe(6)
    expect(res.guestMealsCount).toBe(1)
    expect(res.totalCompletedMeals).toBe(7)
    expect(res.totalCalculatedCost).toBe(364)
  })

  it('uses officialMealBillAmount when already generated instead of double-counting estimated cost', () => {
    const res = computeOptOutMonthMealSummary({
      todayStr: '2026-12-05',
      hasActiveSeat: true,
      admissionDate: '2026-12-01',
      selections: [],
      breakfastRate: 26,
      lunchRate: 52,
      dinnerRate: 52,
      officialMealBillAmount: 900,
    })

    expect(res.totalCompletedMeals).toBe(12.5)
    expect(res.totalCalculatedCost).toBe(900)
  })

  it('computes full-month forecast using live rates, Opt-Out defaults, and explicitly toggled-off days', () => {
    const { soFar, forecast } = computeOptOutMonthMealForecast({
      todayStr: '2026-12-05',
      hasActiveSeat: true,
      admissionDate: '2026-12-01',
      selections: [
        // Tomorrow (Dec 6) breakfast toggled OFF -> deducts 0.5 meal (26 BDT) from full month forecast
        { meal_date: '2026-12-06', breakfast: false, lunch: true, dinner: true },
      ],
      guestBookings: [],
      breakfastRate: 26,
      lunchRate: 52,
      dinnerRate: 52,
    })

    // Dec 1-5 all ON => 5 * 2.5 = 12.5 meals, 5 * 130 = 650
    expect(soFar.totalCompletedMeals).toBe(12.5)
    expect(soFar.totalCalculatedCost).toBe(650)

    // Full December (31 days): 31 * 2.5 - 0.5 (Dec 6 breakfast off) = 77 meals; 31 * 130 - 26 = 4004
    expect(forecast.totalCompletedMeals).toBe(77)
    expect(forecast.totalCalculatedCost).toBe(4004)
  })

  it('getPortalMealSelectionsRange covers the full current month from day 1 plus cross-month buffer', () => {
    // Late month (Dec 27): includes Dec 1..24 opt-outs AND extends 14 days into Jan
    expect(getPortalMealSelectionsRange('2026-12-27')).toEqual({
      startDate: '2026-12-01',
      endDate: '2027-01-10',
    })

    // Early month (Dec 1): includes 2 days prior AND extends through Dec 31 for full-month forecast
    expect(getPortalMealSelectionsRange('2026-12-01')).toEqual({
      startDate: '2026-11-29',
      endDate: '2026-12-31',
    })

    // Mid-month (Feb 15, non-leap year): covers Feb 1..28/Mar 1
    expect(getPortalMealSelectionsRange('2027-02-15')).toEqual({
      startDate: '2027-02-01',
      endDate: '2027-03-01',
    })
  })
})
