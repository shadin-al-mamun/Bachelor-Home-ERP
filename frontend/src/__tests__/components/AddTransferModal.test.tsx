import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import { AddTransferModal } from '@/features/finance/components/AddTransferModal'

const MOCK_ACCOUNTS = [
  {
    id: 'acc-mgr-1',
    account_name: 'ম্যানেজার ক্যাশ ড্রয়ার (বিথীকা)',
    account_type: 'CASH_MANAGER',
    current_balance: 15000,
    assigned_manager_id: 'mgr-1',
  },
  {
    id: 'acc-owner',
    account_name: 'হোস্টেল মেইন একাউন্ট',
    account_type: 'CASH_OWNER',
    current_balance: 250000,
  },
  {
    id: 'acc-bank',
    account_name: 'ইসলামী ব্যাংক',
    account_type: 'BANK',
    current_balance: 90000,
  },
]

let mockRole: 'MANAGER' | 'SUPER_ADMIN' = 'MANAGER'

vi.mock('@/app/store/useAuthStore', () => ({
  useAuthStore: () => ({
    profile: {
      id: 'mgr-1',
      role: mockRole,
      full_name: 'মোঃ এনামুল হক',
    },
  }),
}))

vi.mock('@/features/expenses/api/useExpenses', () => ({
  useExpenseAccounts: () => ({
    data: MOCK_ACCOUNTS,
  }),
}))

vi.mock('@/features/finance/api/useFinance', () => ({
  useRecordTransferMutation: () => ({
    mutateAsync: vi.fn().mockResolvedValue({ transfer_number: 'TRF-001', status: 'PENDING' }),
    isPending: false,
  }),
  useAccountTransfers: () => ({
    data: [],
  }),
}))

describe('AddTransferModal - Manager Destination Balance Privacy', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockRole = 'MANAGER'
  })

  it('hides destination account balances from MANAGER across dropdown, label, and simulation preview', () => {
    render(<AddTransferModal isOpen={true} onClose={vi.fn()} />)

    // Manager sees their own cash box balance
    expect(screen.getAllByText(/15,000/).length).toBeGreaterThan(0)

    // Manager must NOT see Main Account (2,50,000) or Bank (90,000) balances anywhere
    expect(screen.queryByText(/2,50,000/)).not.toBeInTheDocument()
    expect(screen.queryByText(/90,000/)).not.toBeInTheDocument()

    // Destination options show account names without balances
    const destSelect = screen.getByLabelText('গন্তব্য একাউন্ট') as HTMLSelectElement
    const optionTexts = Array.from(destSelect.options).map((o) => o.textContent)
    expect(optionTexts).toContain('হোস্টেল মেইন একাউন্ট')
    expect(optionTexts).toContain('ইসলামী ব্যাংক')
    expect(optionTexts.every((t) => !t?.includes('৳'))).toBe(true)

    // Simulation shows amount being sent without destination balance
    const amountInput = screen.getByPlaceholderText('০.০০')
    fireEvent.change(amountInput, { target: { value: '5000' } })
    expect(screen.getByText('(ব্যালেন্স সংরক্ষিত)')).toBeInTheDocument()
    expect(screen.queryByText(/2,55,000/)).not.toBeInTheDocument()
  })

  it('allows SUPER_ADMIN to see destination account balances', () => {
    mockRole = 'SUPER_ADMIN'
    render(<AddTransferModal isOpen={true} onClose={vi.fn()} />)

    expect(screen.getAllByText(/2,50,000/).length).toBeGreaterThan(0)
    expect(screen.getAllByText(/90,000/).length).toBeGreaterThan(0)
  })
})
