import { describe, it, expect } from 'vitest'
import {
  buildDateRangeMealSummaryRows,
  type ReportMealAllocationInput,
  type ReportMealBoarderInput,
  type ReportMealSelectionInput,
  type ReportGuestMealInput,
} from '../../features/reports/utils/reportCalculations'
import { getReportExportData } from '../../features/reports/reportExportData'
import { fetchAllSupabaseRows } from '../../utils/supabasePagination'

describe('Date-Range Meal Summary Report', () => {
  const baseBoarders: ReportMealBoarderInput[] = [
    {
      id: 'bdr-1',
      full_name: 'মোঃ সজিব উদ্দিন',
      boarder_code: 'BDR-2026-1546',
      admission_date: '2026-01-01',
      status: 'ACTIVE',
    },
    {
      id: 'bdr-2',
      full_name: 'মোঃ জাহিদ হাসান',
      boarder_code: 'BDR-2026-2001',
      admission_date: '2026-12-10',
      status: 'ACTIVE',
    },
    {
      id: 'bdr-staff',
      full_name: 'রহিম মিয়া',
      boarder_code: 'BDR-STAFF-01',
      admission_date: '2026-01-01',
      institution: 'হোস্টেল স্টাফ',
      status: 'ACTIVE',
    },
    {
      id: 'bdr-left',
      full_name: 'আরিফ হোসেন',
      boarder_code: 'BDR-2026-1100',
      admission_date: '2026-05-01',
      status: 'INACTIVE',
    },
  ]

  const baseAllocations: ReportMealAllocationInput[] = [
    {
      id: 'alloc-1',
      boarder_id: 'bdr-1',
      start_date: '2026-01-01',
      status: 'ACTIVE',
      seat: {
        id: 's1',
        seat_name: 'S-1',
        room: {
          id: 'r1',
          flat: {
            id: 'flat-304',
            name: 'ফ্ল্যাট-৩০৪',
            building_id: 'bld-1',
            building: { id: 'bld-1', name: 'সাত্তার টাওয়ার' },
          },
        },
      },
    },
    {
      id: 'alloc-2',
      boarder_id: 'bdr-2',
      start_date: '2026-12-10',
      status: 'ACTIVE',
      seat: {
        id: 's2',
        seat_name: 'S-2',
        room: {
          id: 'r2',
          flat: {
            id: 'flat-403',
            name: 'ফ্ল্যাট-৪০৩',
            building_id: 'bld-2',
            building: { id: 'bld-2', name: 'বিথীকা হাউজ' },
          },
        },
      },
    },
    {
      id: 'alloc-staff',
      boarder_id: 'bdr-staff',
      start_date: '2026-01-01',
      status: 'ACTIVE',
      remarks: 'ফ্রি মিল সুবিধা',
      seat: {
        id: 's3',
        seat_name: 'Staff-1',
        room: {
          id: 'r1',
          flat: {
            id: 'flat-304',
            name: 'ফ্ল্যাট-৩০৪',
            building_id: 'bld-1',
            building: { id: 'bld-1', name: 'সাত্তার টাওয়ার' },
          },
        },
      },
    },
    {
      id: 'alloc-left',
      boarder_id: 'bdr-left',
      start_date: '2026-05-01',
      end_date: '2026-12-05',
      status: 'ENDED',
      seat: {
        id: 's4',
        seat_name: 'S-4',
        room: {
          id: 'r1',
          flat: {
            id: 'flat-304',
            name: 'ফ্ল্যাট-৩০৪',
            building_id: 'bld-1',
            building: { id: 'bld-1', name: 'সাত্তার টাওয়ার' },
          },
        },
      },
    },
  ]

  it('counts only the selected date range [2026-12-01..2026-12-17], honors opt-outs, mid-month joins/leaves, and guest meals', () => {
    const selections: ReportMealSelectionInput[] = [
      // bdr-1 skipped breakfast and lunch on 2026-12-05 (-1.5 meals)
      {
        boarder_id: 'bdr-1',
        meal_date: '2026-12-05',
        breakfast: false,
        lunch: false,
        dinner: true,
      },
      // Opt-out after endDate (Dec 20) MUST NOT affect [Dec 1..Dec 17]
      {
        boarder_id: 'bdr-1',
        meal_date: '2026-12-20',
        breakfast: false,
        lunch: false,
        dinner: false,
      },
    ]

    const guestBookings: ReportGuestMealInput[] = [
      // Confirmed lunch guest (+1) for bdr-1 inside range
      {
        boarder_id: 'bdr-1',
        meal_date: '2026-12-12',
        session: 'LUNCH',
        guest_count: 2,
        status: 'CONFIRMED',
      },
      // Cancelled guest meal ignored
      {
        boarder_id: 'bdr-1',
        meal_date: '2026-12-13',
        session: 'DINNER',
        guest_count: 3,
        status: 'CANCELLED',
      },
      // Out-of-range guest meal on Dec 25 ignored
      {
        boarder_id: 'bdr-1',
        meal_date: '2026-12-25',
        session: 'DINNER',
        guest_count: 1,
        status: 'CONFIRMED',
      },
    ]

    const rows = buildDateRangeMealSummaryRows({
      rawBoarders: baseBoarders,
      rawAllocations: baseAllocations,
      rawSelections: selections,
      rawGuestBookings: guestBookings,
      mealSettings: { breakfast_enabled: true, lunch_enabled: true, dinner_enabled: true },
      mealRate: { breakfast_rate: 26, lunch_rate: 52, dinner_rate: 52 },
      startDate: '2026-12-01',
      endDate: '2026-12-17',
    })

    expect(rows).toHaveLength(4)

    // bdr-1: 17 days active -> 16B + 16L (+2 guest) + 17D => residentMeals = 16*0.5 + 16 + 17 = 41.0, guestMeals = 2.0, total = 43.0
    const sajib = rows.find((r) => r.boarderId === 'bdr-1')!
    expect(sajib.activeDays).toBe(17)
    expect(sajib.breakfastCount).toBe(16)
    expect(sajib.lunchCount).toBe(18)
    expect(sajib.dinnerCount).toBe(17)
    expect(sajib.residentMeals).toBe(41)
    expect(sajib.guestMeals).toBe(2)
    expect(sajib.totalMeals).toBe(43)
    expect(sajib.estimatedCost).toBe(16 * 26 + 18 * 52 + 17 * 52)
    expect(sajib.isStaffFreeMeal).toBe(false)

    // bdr-2 joined Dec 10 -> Dec 10..Dec 17 = 8 days * 2.5 = 20.0 meals
    const zahid = rows.find((r) => r.boarderId === 'bdr-2')!
    expect(zahid.activeDays).toBe(8)
    expect(zahid.totalMeals).toBe(20)

    // bdr-left stayed Dec 1..Dec 5 -> 5 days * 2.5 = 12.5 meals
    const arif = rows.find((r) => r.boarderId === 'bdr-left')!
    expect(arif.activeDays).toBe(5)
    expect(arif.totalMeals).toBe(12.5)

    // bdr-staff: 17 days * 2.5 = 42.5 meals, but estimatedCost = 0 and isStaffFreeMeal = true
    const staff = rows.find((r) => r.boarderId === 'bdr-staff')!
    expect(staff.activeDays).toBe(17)
    expect(staff.totalMeals).toBe(42.5)
    expect(staff.estimatedCost).toBe(0)
    expect(staff.isStaffFreeMeal).toBe(true)
  })

  it('filters cleanly by buildingId and flatId and handles reversed date range', () => {
    const flat403Rows = buildDateRangeMealSummaryRows({
      rawBoarders: baseBoarders,
      rawAllocations: baseAllocations,
      rawSelections: [],
      startDate: '2026-12-01',
      endDate: '2026-12-17',
      flatId: 'flat-403',
    })

    expect(flat403Rows).toHaveLength(1)
    expect(flat403Rows[0].boarderId).toBe('bdr-2')

    const bld1Rows = buildDateRangeMealSummaryRows({
      rawBoarders: baseBoarders,
      rawAllocations: baseAllocations,
      rawSelections: [],
      startDate: '2026-12-01',
      endDate: '2026-12-17',
      buildingId: 'bld-1',
    })

    expect(bld1Rows.map((r) => r.boarderId).sort()).toEqual(['bdr-1', 'bdr-left', 'bdr-staff'])

    const reversedRows = buildDateRangeMealSummaryRows({
      rawBoarders: baseBoarders,
      rawAllocations: baseAllocations,
      rawSelections: [],
      startDate: '2026-12-20',
      endDate: '2026-12-10',
    })
    expect(reversedRows).toEqual([])
  })

  it('builds export columns and summary totals via getReportExportData', () => {
    const rows = buildDateRangeMealSummaryRows({
      rawBoarders: [baseBoarders[0]],
      rawAllocations: [baseAllocations[0]],
      rawSelections: [],
      mealRate: { breakfast_rate: 26, lunch_rate: 52, dinner_rate: 52 },
      startDate: '2026-12-01',
      endDate: '2026-12-10',
    })

    const exportData = getReportExportData('DATE_RANGE_MEAL_SUMMARY', {
      dateRangeMealSummary: rows,
    })

    expect(exportData.rows).toHaveLength(1)
    expect(exportData.summaryRow?.totalMeals).toBe(25)
    expect(exportData.summaryRow?.breakfastCount).toBe(10)
    expect(exportData.summaryRow?.lunchCount).toBe(10)
    expect(exportData.summaryRow?.dinnerCount).toBe(10)
    expect(exportData.summaryRow?.estimatedCost).toBe(10 * (26 + 52 + 52))
  })

  it('fetchAllSupabaseRows collects all batches past 1000 rows so late opt-outs are never truncated', async () => {
    const pageSize = 3
    const fakeTable = Array.from({ length: 7 }, (_, i) => ({
      boarder_id: i === 6 ? 'monir' : `b-${i}`,
      meal_date: '2026-12-28',
      breakfast: false,
      lunch: false,
      dinner: false,
    }))

    const rangesCalled: Array<[number, number]> = []
    const res = await fetchAllSupabaseRows(async (from, to) => {
      rangesCalled.push([from, to])
      return {
        data: fakeTable.slice(from, to + 1),
        error: null,
      }
    }, pageSize)

    expect(res.error).toBeNull()
    expect(res.data).toHaveLength(7)
    expect(rangesCalled).toEqual([
      [0, 2],
      [3, 5],
      [6, 8],
    ])
    expect(res.data.find((r) => r.boarder_id === 'monir')?.breakfast).toBe(false)
  })
})
