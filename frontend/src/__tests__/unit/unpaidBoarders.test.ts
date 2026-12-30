import { describe, it, expect } from 'vitest'
import { computeRunningMonthUnpaidBoardersByFlat } from '@/features/dashboard/utils/unpaidBoarders'
import type { BoarderWithRelations } from '@/features/boarders/api/useBoarders'
import type { BoarderCharge } from '@/types/database'

function makeBoarder(overrides: Partial<BoarderWithRelations> & { flatId?: string; flatName?: string; floor?: number; seatCode?: string; rent?: number; startDate?: string }): BoarderWithRelations {
  const {
    flatId = 'flat-403',
    flatName = 'ফ্ল্যাট-৪০৩',
    floor = 4,
    seatCode = '403-S1',
    rent = 2000,
    startDate = '2026-10-01',
    ...rest
  } = overrides

  return {
    id: 'bdr-1',
    boarder_code: 'BDR-101',
    full_name: 'Test Boarder',
    phone_number: '01700000001',
    guardian_name: 'Guardian',
    guardian_phone: '01700000002',
    permanent_address: 'Dhaka',
    status: 'ACTIVE',
    admission_date: startDate,
    created_at: '2026-10-01T00:00:00Z',
    updated_at: '2026-10-01T00:00:00Z',
    active_allocation: {
      id: `alloc-${rest.id || '1'}`,
      boarder_id: rest.id || 'bdr-1',
      seat_id: `seat-${seatCode}`,
      monthly_rent: rent,
      security_deposit: 2000,
      start_date: startDate,
      status: 'ACTIVE',
      created_at: '2026-10-01T00:00:00Z',
      updated_at: '2026-10-01T00:00:00Z',
      seat: {
        id: `seat-${seatCode}`,
        room_id: 'room-1',
        seat_code: seatCode,
        seat_name: seatCode,
        seat_type: 'SINGLE_BED',
        default_rent: rent,
        status: 'OCCUPIED',
        created_at: '',
        updated_at: '',
        room: {
          id: 'room-1',
          flat_id: flatId,
          room_code: 'R-A',
          name: 'Room-A',
          room_type: 'SHARED',
          total_beds: 2,
          status: 'ACTIVE',
          created_at: '',
          updated_at: '',
          flat: {
            id: flatId,
            building_id: 'bld-1',
            flat_code: flatId,
            name: flatName,
            floor_number: floor,
            total_rooms: 3,
            status: 'ACTIVE',
            created_at: '',
            updated_at: '',
            building: {
              id: 'bld-1',
              name: 'Bachelor Home',
              total_floors: 6,
              address: 'Dhaka',
              status: 'ACTIVE',
              created_at: '',
              updated_at: '',
            },
          },
        },
      },
    } as any,
    ...rest,
  }
}

describe('computeRunningMonthUnpaidBoardersByFlat', () => {
  it('excludes boarders with valid running-month receipts, keeps void/opening/previous-month boarders, and groups flat-wise with dues', () => {
    const boarders: BoarderWithRelations[] = [
      // Paid in Dec 2026 -> should NOT appear
      makeBoarder({ id: 'b-paid', boarder_code: 'BDR-01', full_name: 'Paid Dec', flatId: 'f-206', flatName: 'ফ্ল্যাট-২০৬', floor: 2, seatCode: '206-S1' }),
      // Only paid in Nov 2026, has Dec rent due -> SHOULD appear under ফ্ল্যাট-২০৬
      makeBoarder({ id: 'b-unpaid-rent', boarder_code: 'BDR-02', full_name: 'Unpaid Dec Rent', flatId: 'f-206', flatName: 'ফ্ল্যাট-২০৬', floor: 2, seatCode: '206-S2' }),
      // Only has voided receipt in Dec + opening deposit migration -> SHOULD appear under ফ্ল্যাট-৩০৩ with deposit + rent due
      makeBoarder({ id: 'b-void-open', boarder_code: 'BDR-03', full_name: 'Void And Opening Only', flatId: 'f-303', flatName: 'ফ্ল্যাট-৩০৩', floor: 3, seatCode: '303-S1' }),
      // Free rent staff with 0 due -> should NOT appear
      makeBoarder({ id: 'b-staff', boarder_code: 'STF-01', full_name: 'Cook', flatId: 'f-303', flatName: 'ফ্ল্যাট-৩০৩', floor: 3, seatCode: '303-STF', rent: 0 }),
      // Future booking starting tomorrow with 0 due -> should NOT appear
      makeBoarder({ id: 'b-future', boarder_code: 'BDR-04', full_name: 'Future Booking', flatId: 'f-303', flatName: 'ফ্ল্যাট-৩০৩', floor: 3, seatCode: '303-S2', startDate: '2026-12-15' }),
    ]

    const receipts = [
      { id: 'r-1', boarder_id: 'b-paid', amount: 2000, receipt_date: '2026-12-05T10:00:00+06:00', is_void: false, payment_method: 'CASH' },
      { id: 'r-2', boarder_id: 'b-unpaid-rent', amount: 2000, receipt_date: '2026-11-10T10:00:00+06:00', is_void: false, payment_method: 'CASH' },
      { id: 'r-3', boarder_id: 'b-void-open', amount: 1500, receipt_date: '2026-12-02T10:00:00+06:00', is_void: true, payment_method: 'CASH' },
      {
        id: 'r-4',
        boarder_id: 'b-void-open',
        amount: 2000,
        receipt_date: '2026-12-01T10:00:00+06:00',
        is_void: false,
        payment_method: 'ADJUSTMENT',
        remarks: '[SECURITY_DEPOSIT] [OPENING_DEPOSIT] অফলাইন প্রারম্ভিক জামানত মাইগ্রেশন',
      },
    ]

    const charges: BoarderCharge[] = [
      {
        id: 'c-0-nov',
        boarder_id: 'b-unpaid-rent',
        charge_type: 'RENT',
        billing_month: '2026-11-01',
        amount: 2000,
        paid_amount: 2000,
        due_amount: 0,
        status: 'PAID',
        due_date: '2026-11-10',
        created_at: '',
        updated_at: '',
      },
      {
        id: 'c-1',
        boarder_id: 'b-unpaid-rent',
        charge_type: 'RENT',
        billing_month: '2026-12-01',
        amount: 2000,
        paid_amount: 0,
        due_amount: 2000,
        status: 'UNPAID',
        due_date: '2026-12-10',
        created_at: '',
        updated_at: '',
      },
      {
        id: 'c-2',
        boarder_id: 'b-void-open',
        charge_type: 'MEAL',
        billing_month: '2026-12-01',
        amount: 1200,
        paid_amount: 0,
        due_amount: 1200,
        status: 'UNPAID',
        due_date: '2026-12-10',
        created_at: '',
        updated_at: '',
      },
    ]

    const report = computeRunningMonthUnpaidBoardersByFlat({
      boarders,
      receipts,
      charges,
      targetMonth: '2026-12',
      todayStr: '2026-12-08',
    })

    expect(report.totalUncollectedBoarders).toBe(2)
    expect(report.totalWithDuesCount).toBe(2)
    expect(report.totalDueAmount).toBe(3200)
    expect(report.flatGroups).toHaveLength(2)

    expect(report.flatGroups[0].flatName).toBe('ফ্ল্যাট-২০৬')
    expect(report.flatGroups[0].boarders[0]).toMatchObject({
      boarderId: 'b-unpaid-rent',
      totalDue: 2000,
      lastPaymentDate: '2026-11-10T10:00:00+06:00',
    })

    expect(report.flatGroups[1].flatName).toBe('ফ্ল্যাট-৩০৩')
    expect(report.flatGroups[1].boarders[0]).toMatchObject({
      boarderId: 'b-void-open',
      totalDue: 1200,
      lastPaymentDate: null,
      paymentStatus: 'NO_RECEIPT',
      runningMonthPaid: 0,
    })
  })

  it('includes partial payers who paid in the running month but still owe dues, while excluding fully paid boarders', () => {
    const boarders: BoarderWithRelations[] = [
      makeBoarder({ id: 'b-full', boarder_code: 'BDR-11', full_name: 'Full Paid', flatId: 'f-206', flatName: 'ফ্ল্যাট-২০৬', floor: 2, seatCode: '206-S1' }),
      makeBoarder({ id: 'b-partial', boarder_code: 'BDR-12', full_name: 'Partial Paid With Due', flatId: 'f-206', flatName: 'ফ্ল্যাট-২০৬', floor: 2, seatCode: '206-S2' }),
      makeBoarder({ id: 'b-zero', boarder_code: 'BDR-13', full_name: 'No Receipt', flatId: 'f-303', flatName: 'ফ্ল্যাট-৩০৩', floor: 3, seatCode: '303-S1' }),
    ]

    const receipts = [
      { id: 'r-full', boarder_id: 'b-full', amount: 2500, receipt_date: '2026-12-03T10:00:00+06:00', is_void: false, payment_method: 'CASH' },
      { id: 'r-partial', boarder_id: 'b-partial', amount: 1200, receipt_date: '2026-12-06T10:00:00+06:00', is_void: false, payment_method: 'CASH' },
    ]

    const charges: BoarderCharge[] = [
      {
        id: 'c-full',
        boarder_id: 'b-full',
        charge_type: 'RENT',
        billing_month: '2026-12-01',
        amount: 2500,
        paid_amount: 2500,
        due_amount: 0,
        status: 'PAID',
        due_date: '2026-12-10',
        created_at: '',
        updated_at: '',
      },
      {
        id: 'c-partial',
        boarder_id: 'b-partial',
        charge_type: 'RENT',
        billing_month: '2026-12-01',
        amount: 3000,
        paid_amount: 1200,
        due_amount: 1800,
        status: 'PARTIALLY_PAID',
        due_date: '2026-12-10',
        created_at: '',
        updated_at: '',
      },
      {
        id: 'c-zero',
        boarder_id: 'b-zero',
        charge_type: 'RENT',
        billing_month: '2026-12-01',
        amount: 2000,
        paid_amount: 0,
        due_amount: 2000,
        status: 'UNPAID',
        due_date: '2026-12-10',
        created_at: '',
        updated_at: '',
      },
    ]

    const report = computeRunningMonthUnpaidBoardersByFlat({
      boarders,
      receipts,
      charges,
      targetMonth: '2026-12',
      todayStr: '2026-12-08',
    })

    expect(report.totalUncollectedBoarders).toBe(2)
    expect(report.totalNoReceiptCount).toBe(1)
    expect(report.noReceiptFlatCount).toBe(1)
    expect(report.totalPartialPaidWithDuesCount).toBe(1)
    expect(report.totalDueAmount).toBe(3800)

    const partialRow = report.flatGroups[0].boarders[0]
    expect(partialRow).toMatchObject({
      boarderId: 'b-partial',
      paymentStatus: 'PARTIAL_DUE',
      runningMonthPaid: 1200,
      totalDue: 1800,
    })
  })
})
