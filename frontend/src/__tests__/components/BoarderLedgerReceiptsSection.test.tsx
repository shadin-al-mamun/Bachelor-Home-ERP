import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import { BoarderLedgerReceiptsSection } from '@/features/boarders/components/BoarderLedgerReceiptsSection'

const mockCurrentMonth = '2026-12'

const MOCK_RECEIPTS = [
  {
    id: 'rct-1',
    receipt_number: 'RCT-2612-52557',
    boarder_id: 'bdr-1',
    received_by: 'mgr-1',
    destination_account_id: 'acc-1',
    amount: 2700,
    payment_method: 'CASH',
    receipt_date: '2026-12-06T09:00:00+06:00',
    is_void: false,
    remarks: '[SECURITY_DEPOSIT] জামানত সংগ্রহ',
    created_at: '2026-12-06T09:00:00+06:00',
    boarder_name: 'Md Alamin Islam',
    boarder_code: 'BDR-2026-8486',
    collector_name: 'ম্যানেজার',
    account_name: 'ম্যানেজার ক্যাশ ড্রয়ার (বিথীকা)',
    items: [
      {
        id: 'it-1',
        receipt_id: 'rct-1',
        head_code: 'SECURITY_DEPOSIT',
        head_name: 'জামানত সংগ্রহ (Security Deposit)',
        amount: 2700,
        created_at: '2026-12-06T09:00:00+06:00',
      },
    ],
  },
  {
    id: 'rct-2',
    receipt_number: 'RCT-2612-47666',
    boarder_id: 'bdr-1',
    received_by: 'mgr-1',
    destination_account_id: 'acc-1',
    amount: 500,
    payment_method: 'CASH',
    receipt_date: '2026-12-06T08:30:00+06:00',
    is_void: false,
    remarks: 'সার্ভিস চার্জ',
    created_at: '2026-12-06T08:30:00+06:00',
    boarder_name: 'Md Alamin Islam',
    boarder_code: 'BDR-2026-8486',
    collector_name: 'ম্যানেজার',
    account_name: 'ম্যানেজার ক্যাশ ড্রয়ার (বিথীকা)',
    items: [
      {
        id: 'it-2',
        receipt_id: 'rct-2',
        head_code: 'ADMISSION_FEE',
        head_name: 'এককালীন অফেরতযোগ্য সার্ভিস চার্জ',
        amount: 500,
        created_at: '2026-12-06T08:30:00+06:00',
      },
    ],
  },
  {
    id: 'rct-3',
    receipt_number: 'RCT-2611-10001',
    boarder_id: 'bdr-1',
    received_by: 'mgr-1',
    destination_account_id: 'acc-1',
    amount: 4000,
    payment_method: 'MFS',
    receipt_date: '2026-11-15T10:00:00+06:00',
    is_void: false,
    remarks: 'নভেম্বর ভাড়া',
    created_at: '2026-11-15T10:00:00+06:00',
    boarder_name: 'Md Alamin Islam',
    boarder_code: 'BDR-2026-8486',
    collector_name: 'ম্যানেজার',
    account_name: 'bKash',
    items: [
      {
        id: 'it-3',
        receipt_id: 'rct-3',
        head_code: 'SEAT_RENT',
        head_name: 'সিট ভাড়া',
        amount: 4000,
        created_at: '2026-11-15T10:00:00+06:00',
      },
    ],
  },
]

vi.mock('@/utils/date', async () => {
  const actual = await vi.importActual<typeof import('@/utils/date')>('@/utils/date')
  return {
    ...actual,
    getDhakaTodayStr: () => `${mockCurrentMonth}-08`,
  }
})

vi.mock('@/features/billing/api/useReceipts', async () => {
  const actual = await vi.importActual<typeof import('@/features/billing/api/useReceipts')>(
    '@/features/billing/api/useReceipts'
  )
  return {
    ...actual,
    useReceipts: () => ({
      data: MOCK_RECEIPTS,
      isLoading: false,
    }),
  }
})

vi.mock('@/app/store/useBrandingStore', () => ({
  useBrandingStore: () => ({
    orgName: 'Bachelor Home',
    tagline: '',
    address: '',
    phone: '',
    logoUrl: '',
    receiptFooterNote: '',
  }),
}))

describe('BoarderLedgerReceiptsSection', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('defaults to the current month and displays matching receipt count, total, and items', () => {
    render(<BoarderLedgerReceiptsSection boarderId="bdr-1" />)

    const monthSelect = screen.getByLabelText('মাস অনুযায়ী রিসিপ্ট ফিল্টার') as HTMLSelectElement
    expect(monthSelect.value).toBe('2026-12')

    // Shows December receipts (2 valid receipts = ৳3,200.00), excludes November receipt
    expect(screen.getByText('RCT-2612-52557')).toBeInTheDocument()
    expect(screen.getByText('RCT-2612-47666')).toBeInTheDocument()
    expect(screen.queryByText('RCT-2611-10001')).not.toBeInTheDocument()
    expect(screen.getByText(/ডিসেম্বর ২০২৬: 2 টি রিসিপ্ট/)).toBeInTheDocument()
    expect(screen.getByText(/সর্বমোট \(সব মাস\): 3 টি রিসিপ্ট/)).toBeInTheDocument()
  })

  it('allows filtering by previous months and switching to ALL months', () => {
    render(<BoarderLedgerReceiptsSection boarderId="bdr-1" />)

    const monthSelect = screen.getByLabelText('মাস অনুযায়ী রিসিপ্ট ফিল্টার') as HTMLSelectElement

    // Switch to November 2026
    fireEvent.change(monthSelect, { target: { value: '2026-11' } })
    expect(screen.getByText('RCT-2611-10001')).toBeInTheDocument()
    expect(screen.queryByText('RCT-2612-52557')).not.toBeInTheDocument()
    expect(screen.getByText(/নভেম্বর ২০২৬: 1 টি রিসিপ্ট/)).toBeInTheDocument()

    // Switch to ALL months
    fireEvent.change(monthSelect, { target: { value: 'ALL' } })
    expect(screen.getByText('RCT-2612-52557')).toBeInTheDocument()
    expect(screen.getByText('RCT-2612-47666')).toBeInTheDocument()
    expect(screen.getByText('RCT-2611-10001')).toBeInTheDocument()
    expect(screen.getByText(/সর্বমোট: 3 টি রিসিপ্ট/)).toBeInTheDocument()
  })
})
