import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MonthlyUncollectedBoardersCard } from '@/features/dashboard/components/MonthlyUncollectedBoardersCard'

vi.mock('@/utils/date', async () => {
  const actual = await vi.importActual<typeof import('@/utils/date')>('@/utils/date')
  return {
    ...actual,
    getDhakaTodayStr: () => '2026-12-08',
  }
})

const MOCK_ACTIVE_BOARDERS = [
  {
    id: 'b-1',
    boarder_code: 'BDR-101',
    full_name: 'সাকিব আল হাসান',
    phone_number: '01711111111',
    status: 'ACTIVE',
    active_allocation: {
      id: 'a-1',
      monthly_rent: 2500,
      start_date: '2026-10-01',
      status: 'ACTIVE',
      seat: {
        id: 's-1',
        seat_code: '403-S1',
        seat_name: 'Seat 1',
        room: {
          id: 'r-1',
          name: 'Room A',
          flat: {
            id: 'flat-403',
            flat_code: '403',
            name: 'ফ্ল্যাট-৪০৩',
            floor_number: 4,
            building: { id: 'bld-1', name: 'Bachelor Home' },
          },
        },
      },
    },
  },
  {
    id: 'b-2',
    boarder_code: 'BDR-102',
    full_name: 'তামিম ইকবাল',
    phone_number: '01722222222',
    status: 'ACTIVE',
    active_allocation: {
      id: 'a-2',
      monthly_rent: 2700,
      start_date: '2026-10-01',
      status: 'ACTIVE',
      seat: {
        id: 's-2',
        seat_code: '303-S1',
        seat_name: 'Seat 1',
        room: {
          id: 'r-2',
          name: 'Room B',
          flat: {
            id: 'flat-303',
            flat_code: '303',
            name: 'ফ্ল্যাট-৩০৩',
            floor_number: 3,
            building: { id: 'bld-1', name: 'Bachelor Home' },
          },
        },
      },
    },
  },
  {
    id: 'b-paid',
    boarder_code: 'BDR-103',
    full_name: 'মুশফিকুর রহিম',
    phone_number: '01733333333',
    status: 'ACTIVE',
    active_allocation: {
      id: 'a-3',
      monthly_rent: 2700,
      start_date: '2026-10-01',
      status: 'ACTIVE',
      seat: {
        id: 's-3',
        seat_code: '303-S2',
        seat_name: 'Seat 2',
        room: {
          id: 'r-2',
          name: 'Room B',
          flat: {
            id: 'flat-303',
            flat_code: '303',
            name: 'ফ্ল্যাট-৩০৩',
            floor_number: 3,
            building: { id: 'bld-1', name: 'Bachelor Home' },
          },
        },
      },
    },
  },
]

const MOCK_DUES = [
  { boarder_id: 'b-1', outstanding_due: 2500, total_outstanding_due: 2500, advance_balance: 0, last_payment_date: '2026-11-10' },
  { boarder_id: 'b-2', outstanding_due: 0, total_outstanding_due: 0, advance_balance: 500, last_payment_date: null },
]

vi.mock('@/features/boarders/api/useBoarders', async () => {
  const actual = await vi.importActual<typeof import('@/features/boarders/api/useBoarders')>(
    '@/features/boarders/api/useBoarders'
  )
  return {
    ...actual,
    useBoarders: () => ({
      data: MOCK_ACTIVE_BOARDERS,
      isLoading: false,
    }),
  }
})

vi.mock('@/features/billing/api/useBilling', () => ({
  useBoarderDuesSummary: () => ({
    data: MOCK_DUES,
    isLoading: false,
  }),
}))

function renderCard(receipts: any[]) {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter>
        <MonthlyUncollectedBoardersCard receipts={receipts} />
      </MemoryRouter>
    </QueryClientProvider>
  )
}

describe('MonthlyUncollectedBoardersCard', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('displays uncollected running-month boarders grouped flat-wise with dues and supports flat & due filters', () => {
    const receipts = [
      {
        id: 'rct-1',
        boarder_id: 'b-paid',
        receipt_number: 'RCT-2612-001',
        amount: 2700,
        payment_method: 'CASH',
        receipt_date: '2026-12-05T10:00:00+06:00',
        is_void: false,
        created_at: '2026-12-05T10:00:00+06:00',
      },
    ]

    renderCard(receipts)

    // Paid boarder must NOT be listed; unpaid boarders in flat-303 and flat-403 MUST be listed
    expect(screen.queryByText('মুশফিকুর রহিম')).not.toBeInTheDocument()
    expect(screen.getByText('সাকিব আল হাসান')).toBeInTheDocument()
    expect(screen.getByText('তামিম ইকবাল')).toBeInTheDocument()
    expect(screen.getByText(/রিসিপ্টবিহীন: 2 জন \(2 টি ফ্ল্যাট\)/)).toBeInTheDocument()
    expect(screen.getByText(/মোট বকেয়া: ৳2,500\.00 \(1 জন বকেয়াসহ\)/)).toBeInTheDocument()

    // Filter to only boarders with dues
    fireEvent.click(screen.getByRole('button', { name: /শুধু বকেয়া আছে/ }))
    expect(screen.getByText('সাকিব আল হাসান')).toBeInTheDocument()
    expect(screen.queryByText('তামিম ইকবাল')).not.toBeInTheDocument()

    // Reset to all and filter by flat-303
    fireEvent.click(screen.getByRole('button', { name: /সকল \(2\)/ }))
    const flatSelect = screen.getByLabelText('ফ্ল্যাটওয়ারী ফিল্টার') as HTMLSelectElement
    fireEvent.change(flatSelect, { target: { value: 'flat-303' } })
    expect(screen.getByText('তামিম ইকবাল')).toBeInTheDocument()
    expect(screen.queryByText('সাকিব আল হাসান')).not.toBeInTheDocument()
  })

  it('shows partial running-month payers who still have remaining dues and filters them cleanly', () => {
    MOCK_DUES.push({
      boarder_id: 'b-partial',
      outstanding_due: 1500,
      total_outstanding_due: 1500,
      advance_balance: 0,
      last_payment_date: '2026-12-06',
    })
    MOCK_ACTIVE_BOARDERS.push({
      id: 'b-partial',
      boarder_code: 'BDR-104',
      full_name: 'মাহমুদুল্লাহ রিয়াদ',
      phone_number: '01744444444',
      status: 'ACTIVE',
      active_allocation: {
        id: 'a-4',
        monthly_rent: 2700,
        start_date: '2026-10-01',
        status: 'ACTIVE',
        seat: {
          id: 's-4',
          seat_code: '403-S2',
          seat_name: 'Seat 2',
          room: {
            id: 'r-1',
            name: 'Room A',
            flat: {
              id: 'flat-403',
              flat_code: '403',
              name: 'ফ্ল্যাট-৪০৩',
              floor_number: 4,
              building: { id: 'bld-1', name: 'Bachelor Home' },
            },
          },
        },
      },
    })

    const receipts = [
      {
        id: 'rct-1',
        boarder_id: 'b-paid',
        receipt_number: 'RCT-2612-001',
        amount: 2700,
        payment_method: 'CASH',
        receipt_date: '2026-12-05T10:00:00+06:00',
        is_void: false,
        created_at: '2026-12-05T10:00:00+06:00',
      },
      {
        id: 'rct-partial',
        boarder_id: 'b-partial',
        receipt_number: 'RCT-2612-002',
        amount: 1200,
        payment_method: 'CASH',
        receipt_date: '2026-12-06T10:00:00+06:00',
        is_void: false,
        created_at: '2026-12-06T10:00:00+06:00',
      },
    ]

    renderCard(receipts)

    expect(screen.getByText('মাহমুদুল্লাহ রিয়াদ')).toBeInTheDocument()
    expect(screen.getByText(/আংশিক জমা: ৳1,200\.00/)).toBeInTheDocument()
    expect(screen.getByText(/আংশিক জমা \(বকেয়া বাকি\): 1 জন/)).toBeInTheDocument()

    // Filter to partial payers only
    fireEvent.click(screen.getByRole('button', { name: /আংশিক জমা \(1\)/ }))
    expect(screen.getByText('মাহমুদুল্লাহ রিয়াদ')).toBeInTheDocument()
    expect(screen.queryByText('সাকিব আল হাসান')).not.toBeInTheDocument()

    // Filter to zero-receipt boarders only
    fireEvent.click(screen.getByRole('button', { name: /রিসিপ্টবিহীন \(2\)/ }))
    expect(screen.getByText('সাকিব আল হাসান')).toBeInTheDocument()
    expect(screen.queryByText('মাহমুদুল্লাহ রিয়াদ')).not.toBeInTheDocument()

    MOCK_DUES.pop()
    MOCK_ACTIVE_BOARDERS.pop()
  })
})
