export function normalizePhoneTrailing10(phone?: string | null): string {
  if (!phone) return ''
  const bnDigits = ['০', '১', '২', '৩', '৪', '৫', '৬', '৭', '৮', '৯']
  let s = String(phone)
  for (let i = 0; i < 10; i++) {
    s = s.replaceAll(bnDigits[i], String(i))
  }
  const digits = s.replace(/\D/g, '')
  return digits.length >= 10 ? digits.slice(-10) : digits
}

export interface BoarderAllocMaps {
  allocsByBoarderId: Map<string, any[]>
  allocsByUserId: Map<string, any[]>
}

/**
 * Strictly attaches active allocations belonging to this exact boarder identity
 * (`boarder.id` or linked `boarder.user_id`). Never borrows another boarder ID's
 * seat allocation via phone_number or full_name matching, which would falsely
 * show two boarder rows occupying the exact same seat.
 */
export function resolveStrictAllocationsForBoarder(boarder: any, maps: BoarderAllocMaps): any[] | null {
  const byId = maps.allocsByBoarderId.get(boarder.id)
  if (byId && byId.length > 0) return byId

  if (boarder.user_id) {
    const byUser = maps.allocsByUserId.get(boarder.user_id) || maps.allocsByBoarderId.get(boarder.user_id)
    if (byUser && byUser.length > 0) return byUser
  }

  return null
}

/**
 * Deduplicates boarders list safely without touching valid distinct-person advance bookings:
 * 1. Drops unseated PENDING/duplicate rows whose user_id, valid 10-digit phone, or name already
 *    belongs to an ACTIVE seated boarder.
 * 2. If two rows still represent the SAME person (matching valid 10-digit phone) on the SAME seat,
 *    keeps only the canonical record (preferring linked user_id / earlier admission).
 */
export function deduplicateBoarderRows<T extends Record<string, any>>(rawList: T[]): T[] {
  const activeAllocatedUserIds = new Set<string>()
  const activeAllocatedPhones = new Set<string>()
  const activeAllocatedNames = new Set<string>()

  rawList.forEach((b) => {
    if (b.status === 'ACTIVE' && b.active_allocation) {
      if (b.user_id) activeAllocatedUserIds.add(b.user_id)
      const p = normalizePhoneTrailing10(b.phone_number)
      if (p.length === 10) activeAllocatedPhones.add(p)
      if (b.full_name) activeAllocatedNames.add(b.full_name.trim().toLowerCase())
    }
  })

  // Step 1: Drop unseated duplicates (PENDING or unallocated orphan row) when same identity has active seat
  const step1 = rawList.filter((b) => {
    const hasSeat = Boolean(b.active_allocation)
    if (!hasSeat) {
      const p = normalizePhoneTrailing10(b.phone_number)
      if (b.status === 'PENDING') {
        if (b.user_id && activeAllocatedUserIds.has(b.user_id)) return false
        if (p.length === 10 && activeAllocatedPhones.has(p)) return false
        if (b.full_name && activeAllocatedNames.has(b.full_name.trim().toLowerCase())) return false
      } else if (b.status === 'ACTIVE') {
        if (b.user_id && activeAllocatedUserIds.has(b.user_id)) return false
        if (p.length === 10 && activeAllocatedPhones.has(p)) return false
      }
    }
    return true
  })

  // Step 2: Collapse identical-person + identical-seat duplicates if both somehow exist in legacy DB
  // Preserves distinct people on the same seat (e.g. departing resident + upcoming advance-booked resident).
  const seenPhoneSeat = new Map<string, number>()
  const result: T[] = []

  for (const b of step1) {
    const phone = normalizePhoneTrailing10(b.phone_number)
    const alloc = Array.isArray(b.active_allocation) ? b.active_allocation[0] : b.active_allocation
    const seatId = alloc?.seat_id || alloc?.seat?.id || ''

    if (phone.length === 10 && seatId) {
      const key = `${phone}::${seatId}`
      const existingIdx = seenPhoneSeat.get(key)
      if (existingIdx !== undefined) {
        const prev = result[existingIdx]
        // Keep whichever has user_id, or earlier admission_date; enrich missing metadata
        const bScore = (b.user_id ? 2 : 0) + (b.institution && b.institution.length > (prev.institution || '').length ? 1 : 0)
        const pScore = (prev.user_id ? 2 : 0) + ((prev.institution || '').length > (b.institution || '').length ? 1 : 0)

        if (bScore > pScore) {
          result[existingIdx] = {
            ...prev,
            ...b,
            admission_date:
              prev.admission_date && b.admission_date
                ? prev.admission_date < b.admission_date
                  ? prev.admission_date
                  : b.admission_date
                : b.admission_date || prev.admission_date,
          }
        }
        continue
      }
      seenPhoneSeat.set(key, result.length)
    }

    result.push(b)
  }

  return result
}

/**
 * Preserves an earlier boarder admission date when allocating or re-allocating a seat,
 * preventing a later seat-assignment date (e.g. 24 Dec) from overwriting an earlier
 * admission date (e.g. 01 Dec).
 */
export function resolvePreservedAdmissionDate(
  existingAdmissionDate?: string | null,
  allocationStartDate?: string | null,
  fallbackToday?: string
): string {
  const existing = existingAdmissionDate ? existingAdmissionDate.slice(0, 10) : ''
  const start = allocationStartDate ? allocationStartDate.slice(0, 10) : ''
  if (existing && start) {
    return existing <= start ? existing : start
  }
  return existing || start || (fallbackToday ? fallbackToday.slice(0, 10) : '')
}
