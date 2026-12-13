import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { StaffMealControlModal } from '@/features/meals/components/StaffMealControlModal'

const mockBatchToggle = vi.fn().mockResolvedValue({ success: true })
const mockSyncGuestMeals = vi.fn().mockResolvedValue({ success: true })

const MOCK_BOARDERS = [
  {
    id: 'bdr-1',
    full_name: 'Md Alamin Islam',
    boarder_code: 'BDR-2026-8486',
    phone_number: '01619548677',
    room_name: 'Room-B',
    flat_id: 'flat-303',
    flat_name: 'ফ্ল্যাট-৩০৩',
  },
]

const MOCK_GUEST_BOOKINGS = [
  {
    id: 'gb-1',
    boarder_id: 'bdr-1',
    meal_date: '2026-12-13',
    session: 'LUNCH',
    guest_count: 1,
    unit_rate: 52,
    total_amount: 52,
    status: 'CONFIRMED',
    created_at: '2026-12-13T08:00:00Z',
  },
]

vi.mock('@/features/meals/api/useMeals', async () => {
  const actual = await vi.importActual<typeof import('@/features/meals/api/useMeals')>(
    '@/features/meals/api/useMeals'
  )
  return {
    ...actual,
    useMealBoardersList: () => ({ data: MOCK_BOARDERS }),
    useActiveMealRates: () => ({
      data: { breakfast_rate: 26, lunch_rate: 52, dinner_rate: 52 },
    }),
    useBoarderMealSelections: () => ({
      data: [{ meal_date: '2026-12-13', breakfast: true, lunch: true, dinner: true }],
    }),
    useBatchToggleMealsMutation: () => ({
      mutateAsync: mockBatchToggle,
      isPending: false,
    }),
  }
})

vi.mock('@/features/meals/api/useGuestMeals', () => ({
  useGuestMealBookings: () => ({
    data: MOCK_GUEST_BOOKINGS,
  }),
  useSyncBoarderGuestMealsMutation: () => ({
    mutateAsync: mockSyncGuestMeals,
    isPending: false,
  }),
}))

describe('StaffMealControlModal - Guest Meal Controls & Override', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('pre-fills existing guest meal counts and submits increased/added guest meals as Admin/Manager override', async () => {
    render(
      <StaffMealControlModal
        isOpen={true}
        onClose={vi.fn()}
        initialBoarderId="bdr-1"
        initialDate="2026-12-13"
      />
    )

    const breakfastInput = screen.getByLabelText('🍳 নাস্তা গেস্ট সংখ্যা') as HTMLInputElement
    const lunchInput = screen.getByLabelText('🍛 দুপুর গেস্ট সংখ্যা') as HTMLInputElement
    const dinnerInput = screen.getByLabelText('🍲 রাত গেস্ট সংখ্যা') as HTMLInputElement

    expect(breakfastInput.value).toBe('0')
    expect(lunchInput.value).toBe('1')
    expect(dinnerInput.value).toBe('0')

    // Increase Lunch guest from 1 to 2, and add 1 Dinner guest
    fireEvent.click(screen.getByLabelText('🍛 দুপুর গেস্ট বাড়ান'))
    fireEvent.click(screen.getByLabelText('🍲 রাত গেস্ট বাড়ান'))

    expect(lunchInput.value).toBe('2')
    expect(dinnerInput.value).toBe('1')

    fireEvent.click(screen.getByRole('button', { name: /পরিবর্তন সংরক্ষণ করুন/ }))

    await waitFor(() => {
      expect(mockBatchToggle).toHaveBeenCalledWith(
        expect.objectContaining({
          mealDate: '2026-12-13',
          targetBoarderId: 'bdr-1',
        })
      )
      expect(mockSyncGuestMeals).toHaveBeenCalledWith(
        expect.objectContaining({
          boarderId: 'bdr-1',
          flatId: 'flat-303',
          mealDate: '2026-12-13',
          guests: {
            BREAKFAST: 0,
            LUNCH: 2,
            DINNER: 1,
          },
          rates: {
            BREAKFAST: 26,
            LUNCH: 52,
            DINNER: 52,
          },
          isAdminOverride: true,
        })
      )
    })
  })
})
