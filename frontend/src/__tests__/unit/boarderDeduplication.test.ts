import { describe, it, expect } from 'vitest'
import {
  normalizePhoneTrailing10,
  resolveStrictAllocationsForBoarder,
  deduplicateBoarderRows,
  resolvePreservedAdmissionDate,
} from '../../utils/boarderDeduplication'

describe('Boarder Deduplication & Strict Seat Allocation Resolution', () => {
  it('normalizes Bengali/English phone numbers and +880 prefixes to trailing 10 digits', () => {
    expect(normalizePhoneTrailing10('01751059261')).toBe('1751059261')
    expect(normalizePhoneTrailing10('+8801751-059261')).toBe('1751059261')
    expect(normalizePhoneTrailing10('০১৭৫১০৫৯২৬১')).toBe('1751059261')
    expect(normalizePhoneTrailing10('')).toBe('')
  })

  it('never borrows another boarder ID seat allocation via matching phone number or name', () => {
    const seatAlloc = {
      id: 'alloc-s4',
      boarder_id: 'bdr-original',
      seat_id: 'seat-s4',
      status: 'ACTIVE',
    }
    const allocsByBoarderId = new Map<string, any[]>([['bdr-original', [seatAlloc]]])
    const allocsByUserId = new Map<string, any[]>([['usr-shafin', [seatAlloc]]])

    // Original boarder gets the allocation
    expect(
      resolveStrictAllocationsForBoarder(
        { id: 'bdr-original', phone_number: '01751059261', full_name: 'Md.Shafin Ahmed Sumon' },
        { allocsByBoarderId, allocsByUserId }
      )
    ).toEqual([seatAlloc])

    // Duplicate unlinked boarder with same phone/name MUST NOT inherit the seat allocation
    expect(
      resolveStrictAllocationsForBoarder(
        { id: 'bdr-duplicate', phone_number: '01751059261', full_name: 'Md.Shafin Ahmed Sumon' },
        { allocsByBoarderId, allocsByUserId }
      )
    ).toBeNull()

    // Profile-linked lookup resolves cleanly when user_id matches
    expect(
      resolveStrictAllocationsForBoarder(
        { id: 'other-id', user_id: 'usr-shafin', phone_number: '01751059261' },
        { allocsByBoarderId, allocsByUserId }
      )
    ).toEqual([seatAlloc])
  })

  it('drops unseated duplicate boarder rows sharing phone/user_id with an ACTIVE seated boarder', () => {
    const rows = [
      {
        id: 'bdr-1',
        boarder_code: 'BDR-2026-5143',
        full_name: 'Md.Shafin Ahmed Sumon',
        phone_number: '01751059261',
        admission_date: '2026-12-01',
        status: 'ACTIVE',
        active_allocation: { id: 'alloc-1', seat_id: 'seat-408-s4', status: 'ACTIVE' },
      },
      {
        id: 'bdr-2',
        boarder_code: 'BDR-2026-1273',
        full_name: 'মোঃ সাফিন আহমেদ সুমন',
        phone_number: '01751059261',
        admission_date: '2026-12-14',
        status: 'PENDING',
        active_allocation: null,
      },
      {
        id: 'bdr-3',
        boarder_code: 'BDR-2026-9999',
        full_name: 'মোঃ সাফিন আহমেদ সুমন',
        phone_number: '+8801751059261',
        admission_date: '2026-12-14',
        status: 'ACTIVE',
        active_allocation: null,
      },
    ]

    const result = deduplicateBoarderRows(rows)
    expect(result).toHaveLength(1)
    expect(result[0].boarder_code).toBe('BDR-2026-5143')
  })

  it('collapses same-person same-seat duplicates while preserving distinct-person advance bookings on notice seats', () => {
    const rows = [
      // Duplicate person on same seat
      {
        id: 'bdr-1',
        boarder_code: 'BDR-2026-5143',
        full_name: 'Md.Shafin Ahmed Sumon',
        phone_number: '01751059261',
        admission_date: '2026-12-01',
        institution: 'Uttara University',
        status: 'ACTIVE',
        active_allocation: { id: 'alloc-1', seat_id: 'seat-408-a-s4', status: 'ACTIVE' },
      },
      {
        id: 'bdr-2',
        boarder_code: 'BDR-2026-1273',
        user_id: 'usr-shafin',
        full_name: 'মোঃ সাফিন আহমেদ সুমন',
        phone_number: '01751059261',
        admission_date: '2026-12-14',
        institution: 'Uttara University • Assistant Architect',
        status: 'ACTIVE',
        active_allocation: { id: 'alloc-2', seat_id: 'seat-408-a-s4', status: 'ACTIVE' },
      },
      // Two DIFFERENT people sharing a seat via departure notice + advance booking (MUST keep both!)
      {
        id: 'bdr-departing',
        boarder_code: 'BDR-2026-3001',
        full_name: 'বিদায়ী বোর্ডার',
        phone_number: '01711111111',
        status: 'ACTIVE',
        active_allocation: { id: 'alloc-dep', seat_id: 'seat-408-rb', status: 'ACTIVE', end_date: '2026-12-31' },
      },
      {
        id: 'bdr-incoming',
        boarder_code: 'BDR-2026-6446',
        full_name: 'মোঃ রিফাত',
        phone_number: '01335584774',
        status: 'ACTIVE',
        active_allocation: { id: 'alloc-inc', seat_id: 'seat-408-rb', status: 'ACTIVE', is_upcoming: true, start_date: '2027-01-01' },
      },
    ]

    const result = deduplicateBoarderRows(rows)
    // Shafin collapsed from 2 rows to 1; departing + incoming both preserved (total 3)
    expect(result).toHaveLength(3)
    const shafins = result.filter((r) => normalizePhoneTrailing10(r.phone_number) === '1751059261')
    expect(shafins).toHaveLength(1)
    expect(shafins[0].admission_date).toBe('2026-12-01')
    expect(result.some((r) => r.boarder_code === 'BDR-2026-3001')).toBe(true)
    expect(result.some((r) => r.boarder_code === 'BDR-2026-6446')).toBe(true)
  })

  it('resolvePreservedAdmissionDate preserves earlier admission date when allocating on a later date', () => {
    expect(resolvePreservedAdmissionDate('2026-12-01', '2026-12-24', '2026-12-30')).toBe('2026-12-01')
    expect(resolvePreservedAdmissionDate('2026-12-24', '2026-12-01', '2026-12-30')).toBe('2026-12-01')
    expect(resolvePreservedAdmissionDate(null, '2026-12-24', '2026-12-30')).toBe('2026-12-24')
    expect(resolvePreservedAdmissionDate(undefined, undefined, '2026-12-30')).toBe('2026-12-30')
  })
})
