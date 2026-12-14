export interface UpcomingSeatAllocationLike {
  seat_id?: string | null
  seat?: { id?: string | null } | null
  status?: string | null
  start_date?: string | null
  end_date?: string | null
  cancellation_reason?: string | null
  boarder?: {
    status?: string | null
    leaving_date?: string | null
  } | null
}

export interface UpcomingAdvanceSummary {
  noticeSeatIds: Set<string>
  futureBookedSeatIds: Set<string>
  upcomingVacantCount: number
  upcomingAdvanceBookedCount: number
  upcomingUnbookedCount: number
}

/**
 * Computes which active seats have a future departure notice (`noticeSeatIds`)
 * and how many of those upcoming-vacant seats already have a confirmed future
 * advance booking (`futureBookedSeatIds`, start_date > todayStr).
 */
export function computeUpcomingAdvanceSummary(
  allocations: UpcomingSeatAllocationLike[],
  visibleSeatIds: Iterable<string>,
  todayStr: string
): UpcomingAdvanceSummary {
  const visibleSet = new Set(visibleSeatIds)
  const noticeSeatIds = new Set<string>()
  const futureBookedSeatIds = new Set<string>()

  for (const a of allocations) {
    const seatId = a.seat?.id || a.seat_id
    if (!seatId || !visibleSet.has(seatId)) continue

    const isFutureBooking = Boolean(
      a.start_date &&
        a.start_date > todayStr &&
        a.status !== 'CANCELLED' &&
        a.status !== 'ENDED' &&
        a.boarder?.status !== 'LEFT'
    )
    if (isFutureBooking) {
      futureBookedSeatIds.add(seatId)
      continue
    }

    const isCurrentResident =
      (!a.start_date || a.start_date <= todayStr) &&
      (!a.end_date || a.end_date >= todayStr) &&
      (a.boarder?.status === 'ACTIVE' || (a.boarder?.leaving_date && a.boarder.leaving_date >= todayStr))

    const hasNotice = Boolean(
      (a.end_date && a.end_date >= todayStr) ||
        (a.boarder?.leaving_date && a.boarder.leaving_date >= todayStr) ||
        a.cancellation_reason
    )

    if (isCurrentResident && hasNotice) {
      noticeSeatIds.add(seatId)
    }
  }

  let upcomingAdvanceBookedCount = 0
  for (const seatId of noticeSeatIds) {
    if (futureBookedSeatIds.has(seatId)) {
      upcomingAdvanceBookedCount += 1
    }
  }

  const upcomingVacantCount = noticeSeatIds.size
  return {
    noticeSeatIds,
    futureBookedSeatIds,
    upcomingVacantCount,
    upcomingAdvanceBookedCount,
    upcomingUnbookedCount: Math.max(0, upcomingVacantCount - upcomingAdvanceBookedCount),
  }
}
