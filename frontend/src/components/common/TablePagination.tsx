import React from 'react'
import { ChevronLeft, ChevronRight } from 'lucide-react'

export interface PaginatedResult<T> {
  paginatedItems: T[]
  safePage: number
  totalPages: number
  totalItems: number
  startIndex: number
  endIndex: number
}

/**
 * Slices an array for table display without altering upstream metric or running-balance totals.
 * A pageSize <= 0 returns all items ("ALL" view).
 */
export function paginateItems<T>(
  items: T[],
  currentPage: number,
  pageSize: number
): PaginatedResult<T> {
  const totalItems = items.length
  if (totalItems === 0) {
    return {
      paginatedItems: [],
      safePage: 1,
      totalPages: 1,
      totalItems: 0,
      startIndex: 0,
      endIndex: 0,
    }
  }

  if (pageSize <= 0) {
    return {
      paginatedItems: items,
      safePage: 1,
      totalPages: 1,
      totalItems,
      startIndex: 0,
      endIndex: totalItems,
    }
  }

  const totalPages = Math.max(1, Math.ceil(totalItems / pageSize))
  const safePage = Math.min(Math.max(1, currentPage), totalPages)
  const startIndex = (safePage - 1) * pageSize
  const endIndex = Math.min(startIndex + pageSize, totalItems)

  return {
    paginatedItems: items.slice(startIndex, endIndex),
    safePage,
    totalPages,
    totalItems,
    startIndex,
    endIndex,
  }
}

export interface TablePaginationProps {
  totalItems: number
  currentPage: number
  pageSize: number
  onPageChange: (page: number) => void
  onPageSizeChange: (size: number) => void
  itemLabel?: string
}

function getVisiblePageNumbers(safePage: number, totalPages: number): Array<number | 'ellipsis'> {
  if (totalPages <= 5) {
    return Array.from({ length: totalPages }, (_, idx) => idx + 1)
  }

  const pages: Array<number | 'ellipsis'> = [1]
  const start = Math.max(2, safePage - 1)
  const end = Math.min(totalPages - 1, safePage + 1)

  if (start > 2) pages.push('ellipsis')
  for (let p = start; p <= end; p++) pages.push(p)
  if (end < totalPages - 1) pages.push('ellipsis')
  pages.push(totalPages)

  return pages
}

export const TablePagination: React.FC<TablePaginationProps> = ({
  totalItems,
  currentPage,
  pageSize,
  onPageChange,
  onPageSizeChange,
  itemLabel = 'টি রেকর্ড',
}) => {
  if (totalItems === 0) return null

  const totalPages = pageSize <= 0 ? 1 : Math.max(1, Math.ceil(totalItems / pageSize))
  const safePage = Math.min(Math.max(1, currentPage), totalPages)
  const startItem = pageSize <= 0 ? 1 : (safePage - 1) * pageSize + 1
  const endItem = pageSize <= 0 ? totalItems : Math.min(safePage * pageSize, totalItems)
  const pageNumbers = getVisiblePageNumbers(safePage, totalPages)

  return (
    <div className="no-print flex flex-col sm:flex-row items-center justify-between gap-3 px-4 py-3 border-t border-slate-800/80 bg-slate-950/40 text-xs text-slate-400">
      <div className="flex flex-wrap items-center gap-3">
        <span>
          মোট <strong className="text-slate-200 font-mono">{totalItems}</strong> {itemLabel} এর মধ্যে{' '}
          <strong className="text-white font-mono">
            {startItem}–{endItem}
          </strong>{' '}
          দেখানো হচ্ছে
        </span>

        <label className="inline-flex items-center gap-1.5 text-[11px] text-slate-400">
          <span>প্রতি পেজ:</span>
          <select
            aria-label="প্রতি পেজে দেখানোর সংখ্যা"
            value={pageSize}
            onChange={(e) => {
              onPageSizeChange(Number(e.target.value))
              onPageChange(1)
            }}
            className="px-2 py-1 rounded-lg bg-slate-900 border border-slate-700 text-slate-200 text-xs focus:outline-none focus:border-indigo-500 cursor-pointer"
          >
            <option value={10}>১০টি</option>
            <option value={25}>২৫টি</option>
            <option value={50}>৫০টি</option>
            <option value={0}>সবগুলো</option>
          </select>
        </label>
      </div>

      {totalPages > 1 && (
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => onPageChange(Math.max(1, safePage - 1))}
            disabled={safePage <= 1}
            className="px-2.5 py-1 rounded-lg border border-slate-800 bg-slate-900/80 text-slate-300 hover:bg-slate-800 hover:text-white disabled:opacity-40 disabled:cursor-not-allowed inline-flex items-center gap-1 transition-colors cursor-pointer"
          >
            <ChevronLeft className="w-3.5 h-3.5" />
            <span>আগের</span>
          </button>

          {pageNumbers.map((entry, idx) =>
            entry === 'ellipsis' ? (
              <span key={`e-${idx}`} className="px-1.5 text-slate-500">
                …
              </span>
            ) : (
              <button
                key={entry}
                type="button"
                onClick={() => onPageChange(entry)}
                className={`min-w-[28px] h-7 px-2 rounded-lg font-mono text-xs font-semibold transition-colors cursor-pointer ${
                  entry === safePage
                    ? 'bg-indigo-600 text-white shadow-sm shadow-indigo-600/30'
                    : 'bg-slate-900/80 border border-slate-800 text-slate-300 hover:bg-slate-800 hover:text-white'
                }`}
              >
                {entry}
              </button>
            )
          )}

          <button
            type="button"
            onClick={() => onPageChange(Math.min(totalPages, safePage + 1))}
            disabled={safePage >= totalPages}
            className="px-2.5 py-1 rounded-lg border border-slate-800 bg-slate-900/80 text-slate-300 hover:bg-slate-800 hover:text-white disabled:opacity-40 disabled:cursor-not-allowed inline-flex items-center gap-1 transition-colors cursor-pointer"
          >
            <span>পরের</span>
            <ChevronRight className="w-3.5 h-3.5" />
          </button>
        </div>
      )}
    </div>
  )
}
export default TablePagination
