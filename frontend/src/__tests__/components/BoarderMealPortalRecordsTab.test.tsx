import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { BoarderMealPortal } from '@/features/meals/BoarderMealPortal'

vi.mock('@/app/store/useAuthStore', () => ({
  useAuthStore: () => ({
    profile: {
      id: 'usr-1',
      full_name: 'মোঃ রাসেল মাহমুদ',
      phone_number: '01711111111',
      role: 'BOARDER',
    },
  }),
}))

vi.mock('@/features/boarders/api/useCurrentBoarder', () => ({
  useCurrentBoarder: () => ({
    currentBoarder: {
      id: 'bdr-1',
      user_id: 'usr-1',
      boarder_code: 'BDR-2026-4669',
      full_name: 'মোঃ রাসেল মাহমুদ',
      phone_number: '01711111111',
      admission_date: '2026-12-01',
      room_name: 'Room-B',
      flat_id: 'flat-306',
      status: 'ACTIVE',
      active_allocation: {
        id: 'alloc-1',
        boarder_id: 'bdr-1',
        start_date: '2026-12-01',
        status: 'ACTIVE',
      },
    },
    activeBoarderId: 'bdr-1',
    hasActiveSeat: true,
    isLoading: false,
    refetch: vi.fn(),
  }),
}))

vi.mock('@/features/meals/api/useMeals', async () => {
  const actual = await vi.importActual<typeof import('@/features/meals/api/useMeals')>(
    '@/features/meals/api/useMeals'
  )
  return {
    ...actual,
    getDhakaNow: () => new Date('2026-12-30T12:00:00Z'),
    formatDhakaDate: (d: Date) => d.toISOString().slice(0, 10),
    useMealSettings: () => ({
      data: {
        is_meal_module_enabled: true,
        breakfast_enabled: true,
        lunch_enabled: true,
        dinner_enabled: true,
        cutoff_time: '22:00:00',
      },
    }),
    useActiveMealRates: () => ({
      data: { breakfast_rate: 26, lunch_rate: 52, dinner_rate: 52 },
    }),
    useMealBoardersList: () => ({ data: [] }),
    useBoarderMealSelections: () => ({ data: [], isLoading: false }),
    useToggleMealMutation: () => ({ mutateAsync: vi.fn(), isPending: false }),
    useBatchToggleMealsMutation: () => ({ mutateAsync: vi.fn(), isPending: false }),
  }
})

vi.mock('@/features/meals/api/useGuestMeals', () => ({
  useGuestMealBookings: () => ({ data: [] }),
  useBookGuestMealMutation: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useCancelGuestMealMutation: () => ({ mutateAsync: vi.fn(), isPending: false }),
}))

describe('BoarderMealPortal Monthly Meal Records Tab', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('preserves the Date Strip on selection tab and lets boarders switch to full-month read-only meal records', () => {
    const qc = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })

    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={['/portal/my-meals']}>
          <BoarderMealPortal />
        </MemoryRouter>
      </QueryClientProvider>
    )

    // Default tab shows Date Strip (unchanged)
    expect(screen.getByText(/তারিখ নির্বাচন করুন \(Date Strip\):/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /মিল নির্বাচন \(অন\/অফ\)/ })).toBeInTheDocument()

    // Switch to Monthly Records tab
    fireEvent.click(screen.getByRole('button', { name: /পুরো মাসের মিল রেকর্ড/ }))

    expect(screen.getByText('বোর্ডারের মাসিক মিল রেকর্ড ও উপস্থিতি লেজার')).toBeInTheDocument()
    expect(screen.getByText(/দৈনিক মিল রেকর্ড ও বিস্তারিত বিবরণী/)).toBeInTheDocument()
    // Read-only portal guarantees staff-only override button, admin audit link & meal audit history section are hidden
    expect(screen.queryByText(/Staff Override/)).not.toBeInTheDocument()
    expect(screen.queryByText(/সম্পূর্ণ অডিট লগ/)).not.toBeInTheDocument()
    expect(screen.queryByText(/মিল অন\/অফ পরিবর্তন ইতিহাস/)).not.toBeInTheDocument()
  })
})
