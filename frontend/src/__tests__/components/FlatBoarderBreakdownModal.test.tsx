import { describe, it, expect, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import { FlatBoarderBreakdownModal } from '@/features/meals/components/FlatBoarderBreakdownModal'

vi.mock('@/app/store/useAuthStore', () => ({
  useAuthStore: () => ({
    profile: { role: 'SUPER_ADMIN' },
  }),
}))

vi.mock('@/features/meals/api/useKitchenMeals', () => ({
  useFlatBoarderMeals: () => ({
    data: [
      {
        boarder_id: 'bdr-1',
        boarder_name: 'Rabbikul Barik',
        boarder_code: 'BDR-2026-4243',
        room_name: 'Room-A',
        seat_name: 'Seat-2',
        breakfast: true,
        lunch: true,
        dinner: true,
        guest_breakfast: 0,
        guest_lunch: 0,
        guest_dinner: 0,
        is_staff: false,
        has_free_meal: false,
        is_override: false,
      },
    ],
    isLoading: false,
    refetch: vi.fn(),
  }),
  updateMockFlatBoarderMeal: vi.fn(),
}))

vi.mock('@/features/meals/api/useMeals', () => ({
  useToggleMealMutation: () => ({ mutateAsync: vi.fn(), isPending: false }),
  isMealManagerRole: (role?: string) => role === 'SUPER_ADMIN' || role === 'ADMIN' || role === 'MANAGER',
}))

describe('FlatBoarderBreakdownModal - Mobile Horizontal & Vertical Scrollability', () => {
  it('enables both horizontal and vertical scrolling on the boarder table container without overflow-hidden clipping', () => {
    render(
      <FlatBoarderBreakdownModal
        flatId="flat-206"
        flatName="ফ্ল্যাট-২০৬"
        buildingName="সাত্তার টাওয়ার"
        mealDate="2026-12-14"
        isOpen={true}
        onClose={vi.fn()}
      />
    )

    const scrollContainer = screen.getByTestId('flat-boarder-table-scroll')
    expect(scrollContainer.className).toContain('overflow-x-auto')
    expect(scrollContainer.className).toContain('overflow-y-auto')
    expect(scrollContainer.className).not.toContain('overflow-hidden')

    const table = scrollContainer.querySelector('table')
    expect(table?.className).toContain('min-w-[660px]')
    expect(screen.getByRole('button', { name: /মিল ও গেস্ট নিয়ন্ত্রণ/i })).toBeInTheDocument()
  })
})
