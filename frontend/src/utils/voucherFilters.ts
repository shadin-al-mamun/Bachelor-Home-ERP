export interface ManagerFilterOption {
  value: string
  label: string
}

/**
 * Builds sorted unique manager/actor filter options from expense payers or receipt collectors.
 * Deduplicates by display label so synthetic/legacy rows merge with UUID-backed rows cleanly.
 */
export function buildActorFilterOptions(
  records: Array<{ actorId?: string | null; actorName?: string | null }>
): ManagerFilterOption[] {
  const byLabel = new Map<string, ManagerFilterOption>()

  for (const rec of records) {
    const name = String(rec.actorName || '').trim()
    const id = String(rec.actorId || '').trim()
    const label = name || id
    if (!label) continue

    if (!byLabel.has(label)) {
      byLabel.set(label, {
        value: label,
        label,
      })
    }
  }

  return Array.from(byLabel.values()).sort((a, b) => a.label.localeCompare(b.label, 'bn'))
}

/**
 * Matches a record against the selected manager filter (by display name or user ID).
 */
export function matchesActorFilter(
  record: { actorId?: string | null; actorName?: string | null },
  selectedFilter: string
): boolean {
  if (!selectedFilter || selectedFilter === 'ALL') return true
  const id = String(record.actorId || '').trim()
  const name = String(record.actorName || '').trim()
  return name === selectedFilter || id === selectedFilter
}
