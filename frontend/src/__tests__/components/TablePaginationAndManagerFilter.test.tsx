import { describe, it, expect, vi } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import { TablePagination, paginateItems } from '@/components/common/TablePagination'
import { buildActorFilterOptions, matchesActorFilter } from '@/utils/voucherFilters'

describe('TablePagination & Manager Filter Utilities', () => {
  it('paginates records into 10-item pages cleanly without altering underlying data', () => {
    const items = Array.from({ length: 25 }, (_, i) => ({ id: i + 1, amount: 100 }))

    const page1 = paginateItems(items, 1, 10)
    expect(page1.paginatedItems).toHaveLength(10)
    expect(page1.paginatedItems[0].id).toBe(1)
    expect(page1.paginatedItems[9].id).toBe(10)
    expect(page1.totalPages).toBe(3)
    expect(page1.safePage).toBe(1)

    const page3 = paginateItems(items, 3, 10)
    expect(page3.paginatedItems).toHaveLength(5)
    expect(page3.paginatedItems[0].id).toBe(21)

    // Clamps out-of-range page when filter narrows items
    const clamped = paginateItems(items.slice(0, 8), 5, 10)
    expect(clamped.safePage).toBe(1)
    expect(clamped.paginatedItems).toHaveLength(8)

    // Page size 0 displays all records
    const all = paginateItems(items, 1, 0)
    expect(all.paginatedItems).toHaveLength(25)
    expect(all.totalPages).toBe(1)
  })

  it('builds unique sorted manager filter options and matches by name or id', () => {
    const options = buildActorFilterOptions([
      { actorId: 'u-2', actorName: 'মোঃ এনামুল হক' },
      { actorId: 'u-1', actorName: 'এস এম আনিসুজ্জামান' },
      { actorId: 'legacy-2', actorName: 'মোঃ এনামুল হক' },
      { actorId: 'u-3', actorName: 'আল ইমরান' },
    ])

    expect(options.map((o) => o.label)).toHaveLength(3)
    expect(
      matchesActorFilter({ actorId: 'u-2', actorName: 'মোঃ এনামুল হক' }, 'মোঃ এনামুল হক')
    ).toBe(true)
    expect(
      matchesActorFilter({ actorId: 'u-1', actorName: 'এস এম আনিসুজ্জামান' }, 'মোঃ এনামুল হক')
    ).toBe(false)
    expect(matchesActorFilter({ actorId: 'u-1', actorName: 'এস এম আনিসুজ্জামান' }, 'ALL')).toBe(
      true
    )
  })

  it('renders TablePagination controls and fires page & page-size callbacks', () => {
    const onPageChange = vi.fn()
    const onPageSizeChange = vi.fn()

    render(
      <TablePagination
        totalItems={25}
        currentPage={1}
        pageSize={10}
        onPageChange={onPageChange}
        onPageSizeChange={onPageSizeChange}
        itemLabel="টি খরচ ভাউচার"
      />
    )

    expect(screen.getByText('25')).toBeInTheDocument()
    expect(screen.getByText('1–10')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: /পরের/i }))
    expect(onPageChange).toHaveBeenCalledWith(2)

    const sizeSelect = screen.getByLabelText('প্রতি পেজে দেখানোর সংখ্যা')
    fireEvent.change(sizeSelect, { target: { value: '25' } })
    expect(onPageSizeChange).toHaveBeenCalledWith(25)
    expect(onPageChange).toHaveBeenCalledWith(1)
  })
})
