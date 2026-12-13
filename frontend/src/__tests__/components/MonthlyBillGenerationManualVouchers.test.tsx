import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { MonthlyBillGenerationPage } from '@/features/billing/MonthlyBillGenerationPage'

const mockMutateAsync = vi.fn().mockResolvedValue({
  success: true,
  message: 'সফলভাবে সম্পন্ন!',
})

const MOCK_FLATS = [
  {
    flat_id: 'flat-301',
    flat_code: 'Flat-301',
    flat_name: 'ফ্ল্যাট-৩০১',
    floor_number: 3,
    building_name: 'প্রধান ভবন',
    total_seats: 6,
    active_boarders_count: 6,
    boarders: [],
    total_voucher_amount: 1200,
    vouchers: [
      {
        id: 'v-1',
        voucher_no: 'EXP-1001',
        expense_date: '05/12/2026',
        category_name: 'পানির বিল',
        description: 'ওয়াসা বিল',
        amount: 1200,
      },
    ],
    prev_prepaid_closing: null,
    existing_distribution: null,
  },
]

vi.mock('@/lib/supabaseClient', () => ({
  isSupabaseConfigured: false,
  supabase: {},
}))

vi.mock('@/features/boarders/api/useBoarders', () => ({
  useBoarders: () => ({ data: [], isLoading: false }),
}))

vi.mock('@/features/billing/api/useBilling', () => ({
  useBoarderDuesSummary: () => ({ data: [], refetch: vi.fn() }),
  useGenerateMonthlyCharges: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useAddManualCharge: () => ({ mutateAsync: vi.fn(), isPending: false }),
}))

vi.mock('@/features/meals/api/useMealSettingsAndRates', () => ({
  useMonthlyMealBillingPreview: () => ({ data: [], isLoading: false, refetch: vi.fn() }),
  useGenerateMonthlyMealChargesMutation: () => ({ mutateAsync: vi.fn(), isPending: false }),
}))

vi.mock('@/features/billing/api/useFlatUtilityBilling', async () => {
  const actual = await vi.importActual<typeof import('@/features/billing/api/useFlatUtilityBilling')>(
    '@/features/billing/api/useFlatUtilityBilling'
  )
  return {
    ...actual,
    useFlatUtilityBillingPreview: () => ({
      data: MOCK_FLATS,
      isLoading: false,
      refetch: vi.fn(),
    }),
    useGenerateBatchFlatUtilityBills: () => ({
      mutateAsync: mockMutateAsync,
      isPending: false,
    }),
  }
})

describe('MonthlyBillGenerationPage - Manual Flat Voucher Items UI', () => {
  beforeEach(() => {
    localStorage.clear()
    mockMutateAsync.mockClear()
  })

  it('renders 1 default manual row, adds to voucher total per seat, allows adding/deleting rows, and submits payload', async () => {
    render(
      <MemoryRouter initialEntries={['/billing/generate?tab=flat-utility']}>
        <MonthlyBillGenerationPage />
      </MemoryRouter>
    )

    // Initial state: 1200 system / 6 seats = 200 utility + 600 cook = ৳800
    expect(screen.getByText('৳800')).toBeInTheDocument()

    // 1 default manual row exists
    const descInputs = screen.getAllByLabelText('ম্যানুয়াল খরচের বিবরণ')
    const amountInputs = screen.getAllByLabelText('ম্যানুয়াল খরচের টাকার পরিমাণ')
    expect(descInputs).toHaveLength(1)
    expect(amountInputs).toHaveLength(1)

    // Fill description and amount = 600 => combined 1800 / 6 = 300 + 600 cook = ৳900
    fireEvent.change(descInputs[0], { target: { value: 'ময়লা অপসারণ' } })
    fireEvent.change(amountInputs[0], { target: { value: '600' } })
    expect(screen.getByText('৳900')).toBeInTheDocument()

    // Add 2nd manual row and enter 600 => combined 2400 / 6 = 400 + 600 cook = ৳1,000
    fireEvent.click(screen.getByRole('button', { name: /সারি যোগ করুন/i }))
    const updatedDescInputs = screen.getAllByLabelText('ম্যানুয়াল খরচের বিবরণ')
    const updatedAmountInputs = screen.getAllByLabelText('ম্যানুয়াল খরচের টাকার পরিমাণ')
    expect(updatedDescInputs).toHaveLength(2)

    fireEvent.change(updatedDescInputs[1], { target: { value: 'পানির ফিল্টার' } })
    fireEvent.change(updatedAmountInputs[1], { target: { value: '600' } })
    expect(screen.getByText('৳1,000')).toBeInTheDocument()

    // Submit and verify payload includes both manual items & combined voucher total
    fireEvent.click(screen.getByRole('button', { name: /সকল ফ্ল্যাটের বিল জেনারেট করুন/i }))
    await waitFor(() => {
      expect(mockMutateAsync).toHaveBeenCalledTimes(1)
    })

    const submittedConfig = mockMutateAsync.mock.calls[0][0].flatConfigs[0]
    expect(submittedConfig.total_voucher_amount).toBe(2400)
    expect(submittedConfig.manual_vouchers_total).toBe(1200)
    expect(submittedConfig.manual_items).toHaveLength(2)
    expect(submittedConfig.utility_per_head).toBe(400)
    expect(submittedConfig.grand_total_per_head).toBe(1000)

    // Delete both rows => drops back to 1200 / 6 + 600 = ৳800
    const deleteButtons = screen.getAllByLabelText('সারি বাদ দিন')
    fireEvent.click(deleteButtons[1])
    expect(screen.getByText('৳900')).toBeInTheDocument()
    fireEvent.click(screen.getAllByLabelText('সারি বাদ দিন')[0])
    expect(screen.queryAllByLabelText('ম্যানুয়াল খরচের বিবরণ')).toHaveLength(0)
    expect(screen.getByText('৳800')).toBeInTheDocument()
  })
})
