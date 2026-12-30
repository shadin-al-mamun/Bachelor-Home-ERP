export interface SupabasePagedResult<T> {
  data: T[] | null
  error: { message: string } | null
}

/**
 * Fetches all rows for a Supabase query in batches of `pageSize` (default 1000)
 * so PostgREST's default 1000-row cap never truncates multi-boarder date ranges.
 * Callers must pass a deterministic `.order(...)` (e.g. ending with `id`).
 */
export async function fetchAllSupabaseRows<T = any>(
  buildPagedQuery: (from: number, to: number) => PromiseLike<SupabasePagedResult<T>>,
  pageSize = 1000,
  maxPages = 500
): Promise<{ data: T[]; error: { message: string } | null }> {
  const allRows: T[] = []
  let from = 0

  for (let page = 0; page < maxPages; page++) {
    const to = from + pageSize - 1
    const { data, error } = await buildPagedQuery(from, to)
    if (error) {
      return { data: allRows, error }
    }
    const batch = Array.isArray(data) ? data : []
    allRows.push(...batch)
    if (batch.length < pageSize) {
      break
    }
    from += pageSize
  }

  return { data: allRows, error: null }
}
