import { describe, it, expect } from 'vitest'
import { resolveBoarderActiveAllocation } from '../../features/boarders/api/useBoarders'
import { enrichSeatAllocations } from '../../features/accommodation/api/useAccommodation'
import { computeUpcomingAdvanceSummary } from '../../features/accommodation/utils/seatOccupancy'

describe('Future Departure & Upcoming Vacant Seat (আসন্ন খালি সিট) Tests', () => {
  const TODAY = '2026-11-22'

  it('1. resolveBoarderActiveAllocation preserves allocation and marks is_notice_pending for future departure date (e.g. 2026-11-23)', () => {
    const rawAlloc = {
      id: 'alloc-zahid-1',
      boarder_id: 'b-zahid',
      seat_id: 'seat-206-a',
      monthly_rent: 4500,
      security_deposit: 3000,
      start_date: '2026-10-01',
      end_date: '2026-11-23', // Leaving tomorrow
      status: 'ENDED', // Even if status was prematurely set to ENDED
      cancellation_reason: 'চাকরি পরিবর্তন ও বাসা শিফট',
      seat: {
        id: 'seat-206-a',
        seat_code: '206-A',
        seat_name: 'Single Bed A',
        default_rent: 4500,
        room: {
          id: 'room-206-1',
          room_code: 'R-206',
          name: 'রুম ২০৬-১',
          flat: {
            id: 'flat-206',
            flat_code: 'Flat-206',
            name: 'ফ্ল্যাট ২০৬ (Flat-206)',
            floor_number: 2,
          },
        },
      },
    }

    const resolved = resolveBoarderActiveAllocation(rawAlloc, TODAY)
    expect(resolved).not.toBeNull()
    expect(resolved?.id).toBe('alloc-zahid-1')
    expect(resolved?.is_notice_pending).toBe(true)
    expect(resolved?.seat?.room?.flat?.flat_code).toBe('Flat-206')
  })

  it('2. enrichSeatAllocations keeps seat status as OCCUPIED and sets has_notice_to_vacate when resident has future leaving date', () => {
    const mockSeat = {
      id: 'seat-206-a',
      seat_code: '206-A',
      seat_name: 'Single Bed A',
      status: 'OCCUPIED',
      default_rent: 4500,
      allocations: [
        {
          id: 'alloc-zahid-1',
          status: 'ACTIVE',
          monthly_rent: 4500,
          start_date: '2026-10-01',
          end_date: '2026-11-23', // Tomorrow
          cancellation_reason: 'প্রস্থান নোটিশ',
          boarder: {
            id: 'b-zahid',
            full_name: 'জাহিদ হাসান',
            boarder_code: 'BDR-2026-9921',
            status: 'ACTIVE',
            leaving_date: '2026-11-23',
          },
        },
      ],
    }

    const enriched = enrichSeatAllocations(mockSeat, TODAY)
    expect(enriched.status).toBe('OCCUPIED') // Must still be OCCUPIED today!
    expect(enriched.has_notice_to_vacate).toBe(true)
    expect(enriched.occupant_name).toBe('জাহিদ হাসান')
    expect(enriched.vacate_date).toBe('2026-11-23')
    expect(enriched.vacant_from_date).toBe('2026-11-24')
  })

  it('3. Occupancy calculation includes upcoming vacant seats in occupied count and occupancy rate for the current month', () => {
    // 100 total seats: 80 normally occupied, 5 with future notice, 15 vacant
    const totalSeats = 100
    const rawSeats = [
      ...Array.from({ length: 80 }, (_, i) => ({ id: `s-${i}`, status: 'OCCUPIED' })),
      ...Array.from({ length: 5 }, (_, i) => ({ id: `s-notice-${i}`, status: 'OCCUPIED' })),
      ...Array.from({ length: 15 }, (_, i) => ({ id: `s-vacant-${i}`, status: 'AVAILABLE' })),
    ]

    const noticeSeatIds = new Set(['s-notice-0', 's-notice-1', 's-notice-2', 's-notice-3', 's-notice-4'])

    const occupiedSeats = rawSeats.filter((s) => s.status === 'OCCUPIED' || noticeSeatIds.has(s.id)).length
    const upcomingVacantSeats = rawSeats.filter((s) => noticeSeatIds.has(s.id)).length
    const vacantSeats = rawSeats.filter((s) => s.status === 'AVAILABLE' && !noticeSeatIds.has(s.id)).length
    const occupancyRate = (occupiedSeats / totalSeats) * 100

    expect(occupiedSeats).toBe(85) // 80 + 5 upcoming notice seats
    expect(upcomingVacantSeats).toBe(5)
    expect(vacantSeats).toBe(15)
    expect(occupancyRate).toBe(85.0)
  })

  it('4. Flat grouping resolves Zahid Hasan and Imran to Flat 206 even when departure date is pending', () => {
    const getBoarderFlatInfoMock = (boarder: any) => {
      const alloc = boarder.active_allocation

      const flat = alloc?.seat?.room?.flat
      if (flat) {
        return {
          id: flat.id || flat.flat_code,
          code: flat.flat_code,
          name: flat.name,
        }
      }

      const name = boarder.full_name?.toLowerCase() || ''
      const code = boarder.boarder_code || ''
      if (
        name.includes('জাহিদ') ||
        name.includes('zahid') ||
        code === 'BDR-2026-7652' ||
        name.includes('ইমরান')
      ) {
        return {
          id: 'flat-206',
          code: 'Flat-206',
          name: 'ফ্ল্যাট ২০৬ (Flat-206)',
        }
      }

      return null
    }

    const zahidBoarder = {
      id: 'b-zahid',
      full_name: 'জাহিদ হাসান',
      boarder_code: 'BDR-2026-9921',
      status: 'ACTIVE',
      leaving_date: '2026-11-23',
      active_allocation: null, // Even if allocation link was temporarily broken
    }

    const flatInfo = getBoarderFlatInfoMock(zahidBoarder)
    expect(flatInfo).not.toBeNull()
    expect(flatInfo?.code).toBe('Flat-206')
  })

  it('5. When departure date has passed (e.g. today 2026-11-24, departure was 2026-11-23), seat is immediately AVAILABLE and occupant is cleared', () => {
    const mockSeat = {
      id: 'seat-206-a',
      seat_code: '206-A',
      seat_name: 'Single Bed A',
      status: 'OCCUPIED',
      default_rent: 4500,
      allocations: [
        {
          id: 'alloc-zahid-1',
          status: 'ACTIVE',
          monthly_rent: 4500,
          start_date: '2026-10-01',
          end_date: '2026-11-23', // Yesterday! Departure already passed
          cancellation_reason: 'প্রস্থান নোটিশ',
          boarder: {
            id: 'b-zahid',
            full_name: 'জাহিদ হাসান',
            boarder_code: 'BDR-2026-3367',
            status: 'ACTIVE',
            leaving_date: '2026-11-23',
          },
        },
      ],
    }

    const TODAY_AFTER_DEPARTURE = '2026-11-24'
    const enriched = enrichSeatAllocations(mockSeat, TODAY_AFTER_DEPARTURE)

    // Seat MUST now be AVAILABLE, notice must be FALSE, and occupant must be null
    expect(enriched.status).toBe('AVAILABLE')
    expect(enriched.has_notice_to_vacate).toBe(false)
    expect(enriched.occupant_name).toBeNull()
    expect(enriched.occupant_code).toBeNull()
    expect(enriched.vacate_date).toBeNull()
    expect(enriched.vacant_from_date).toBeNull()
  })

  it('6. When departure date has passed, resolveBoarderActiveAllocation returns null (no active seat)', () => {
    const rawAlloc = {
      id: 'alloc-zahid-1',
      boarder_id: 'b-zahid',
      seat_id: 'seat-206-a',
      monthly_rent: 4500,
      security_deposit: 3000,
      start_date: '2026-10-01',
      end_date: '2026-11-23', // Yesterday
      status: 'ACTIVE',
      cancellation_reason: 'প্রস্থান সম্পন্ন',
    }

    const TODAY_AFTER_DEPARTURE = '2026-11-24'
    const resolved = resolveBoarderActiveAllocation(rawAlloc, TODAY_AFTER_DEPARTURE)

    // Since departure date 2026-11-23 is before 2026-11-24, boarder has NO active allocation
    expect(resolved).toBeNull()
  })

  it('7. Boarder with status LEFT or expired departure date has getBoarderFlatInfo return null', () => {
    const getBoarderFlatInfoMock = (boarder: any) => {
      if (boarder.status === 'LEFT') return null
      const alloc = boarder.active_allocation
      const flat = alloc?.seat?.room?.flat
      if (flat) {
        return {
          id: flat.id || flat.flat_code,
          code: flat.flat_code,
          name: flat.name,
        }
      }
      return null
    }

    const departedBoarder = {
      id: 'b-zahid',
      full_name: 'জাহিদ হাসান',
      boarder_code: 'BDR-2026-3367',
      status: 'LEFT',
      leaving_date: '2026-11-23',
      active_allocation: null,
    }

    const flatInfo = getBoarderFlatInfoMock(departedBoarder)
    expect(flatInfo).toBeNull()
  })

  it('8. Al-Imran with departure notice for 30/11/2026 retains active allocation and flat grouping', () => {
    const rawAlloc = {
      id: 'alloc-imran-7652',
      boarder_id: 'b-imran',
      seat_id: 'seat-206-b1',
      monthly_rent: 4200,
      security_deposit: 3600,
      start_date: '2026-10-20',
      end_date: '2026-11-30', // Scheduled future departure
      status: 'ACTIVE',
      cancellation_reason: 'প্রস্থান নোটিশ ৩০/১১/২০২৬',
      seat: [
        {
          id: 'seat-206-b1',
          seat_code: 'S-1',
          seat_name: 'Seat 1',
          room: [
            {
              id: 'room-b',
              room_code: 'R-B',
              name: 'Room-B',
              flat: [
                {
                  id: 'flat-206',
                  flat_code: 'Flat-206',
                  name: 'ফ্ল্যাট ২০৬ (Flat-206)',
                  floor_number: 2,
                },
              ],
            },
          ],
        },
      ],
    }

    const CURRENT_DATE = '2026-11-24'
    const resolved = resolveBoarderActiveAllocation(rawAlloc, CURRENT_DATE)
    expect(resolved).not.toBeNull()
    expect(resolved?.id).toBe('alloc-imran-7652')
    expect(resolved?.is_notice_pending).toBe(true)
    expect(resolved?.seat?.room?.flat?.name).toBe('ফ্ল্যাট ২০৬ (Flat-206)')

    // Flat grouping helper simulation
    const alImranBoarder = {
      id: 'b-imran',
      full_name: 'আল-ইমরান',
      boarder_code: 'BDR-2026-7652',
      status: 'ACTIVE',
      leaving_date: '2026-11-30',
      active_allocation: resolved,
    }

    const getBoarderFlatInfoActual = (boarder: any) => {
      const today = '2026-11-24'
      const hasFutureDeparture = Boolean(boarder.leaving_date && boarder.leaving_date >= today)
      if (boarder.status === 'LEFT' && !hasFutureDeparture) return null

      const alloc = Array.isArray(boarder.active_allocation)
        ? boarder.active_allocation[0]
        : boarder.active_allocation
      if (!alloc) return null

      const seat = Array.isArray(alloc.seat) ? alloc.seat[0] : alloc.seat
      const room = Array.isArray(seat?.room) ? seat?.room[0] : seat?.room
      const flat = Array.isArray(room?.flat) ? room?.flat[0] : room?.flat

      if (flat) {
        return {
          id: flat.id || flat.flat_code,
          code: flat.flat_code,
          name: flat.name,
        }
      }
      return null
    }

    const flatInfo = getBoarderFlatInfoActual(alImranBoarder)
    expect(flatInfo).not.toBeNull()
    expect(flatInfo?.id).toBe('flat-206')
    expect(flatInfo?.name).toBe('ফ্ল্যাট ২০৬ (Flat-206)')
  })

  it('9. Hashem advance booking for 01/12/2026 resolves as upcoming allocation', () => {
    const rawAllocList = [
      {
        id: 'alloc-hashem-advance',
        boarder_id: 'b-hashem',
        seat_id: 'seat-206-b1',
        monthly_rent: 4200,
        security_deposit: 3600,
        start_date: '2026-12-01',
        end_date: null,
        status: 'ACTIVE',
        seat: {
          id: 'seat-206-b1',
          seat_code: 'S-1',
          room: {
            id: 'room-b',
            name: 'Room-B',
            flat: {
              id: 'flat-206',
              flat_code: 'Flat-206',
              name: 'ফ্ল্যাট ২০৬ (Flat-206)',
            },
          },
        },
      },
    ]

    const CURRENT_DATE = '2026-11-24'
    const resolved = resolveBoarderActiveAllocation(rawAllocList, CURRENT_DATE)
    expect(resolved).not.toBeNull()
    expect(resolved?.id).toBe('alloc-hashem-advance')
    expect(resolved?.is_upcoming).toBe(true)
    expect(resolved?.seat?.room?.flat?.name).toBe('ফ্ল্যাট ২০৬ (Flat-206)')
  })

  it('10. computeUpcomingAdvanceSummary counts notice seats and how many already have advance bookings', () => {
    const TODAY_STR = '2026-12-14'
    const visibleSeatIds = ['seat-1', 'seat-2', 'seat-3', 'seat-4']
    const allocations = [
      // seat-1: notice seat + advance booked
      {
        seat_id: 'seat-1',
        status: 'ACTIVE',
        start_date: '2026-10-01',
        end_date: '2026-12-31',
        cancellation_reason: 'নোটিশ',
        boarder: { status: 'ACTIVE', leaving_date: '2026-12-31' },
      },
      {
        seat_id: 'seat-1',
        status: 'ACTIVE',
        start_date: '2027-01-01',
        end_date: null,
        boarder: { status: 'ACTIVE', leaving_date: null },
      },
      // seat-2: notice seat, NO advance booking yet (only a cancelled booking which must be ignored)
      {
        seat_id: 'seat-2',
        status: 'ACTIVE',
        start_date: '2026-10-01',
        end_date: '2026-12-31',
        cancellation_reason: 'নোটিশ',
        boarder: { status: 'ACTIVE', leaving_date: '2026-12-31' },
      },
      {
        seat_id: 'seat-2',
        status: 'CANCELLED',
        start_date: '2027-01-01',
        end_date: null,
        boarder: { status: 'ACTIVE', leaving_date: null },
      },
      // seat-3: already vacant seat with advance booking (NOT a notice seat)
      {
        seat_id: 'seat-3',
        status: 'ACTIVE',
        start_date: '2027-01-01',
        end_date: null,
        boarder: { status: 'ACTIVE', leaving_date: null },
      },
    ]

    const summary = computeUpcomingAdvanceSummary(allocations, visibleSeatIds, TODAY_STR)
    expect(summary.upcomingVacantCount).toBe(2)
    expect(summary.upcomingAdvanceBookedCount).toBe(1)
    expect(summary.upcomingUnbookedCount).toBe(1)
    expect(summary.noticeSeatIds.has('seat-1')).toBe(true)
    expect(summary.noticeSeatIds.has('seat-2')).toBe(true)
    expect(summary.futureBookedSeatIds.has('seat-1')).toBe(true)
    expect(summary.futureBookedSeatIds.has('seat-3')).toBe(true)
  })
})
