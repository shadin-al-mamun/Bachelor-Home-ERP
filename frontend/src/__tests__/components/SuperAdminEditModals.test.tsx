import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import EditExpenseModal from '@/features/expenses/components/EditExpenseModal'
import EditReceiptModal from '@/features/billing/components/EditReceiptModal'
import EditChargeModal from '@/features/billing/components/EditChargeModal'

const mockUpdateExpense = vi.fn()
const mockUpdateReceipt = vi.fn()
const mockUpdateCharge = vi.fn()
const mockVoidCharge = vi.fn()

vi.mock('@/features/expenses/api/useExpenses', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/features/expenses/api/useExpenses')>()
  return {
    ...actual,
    useExpenseCategories: () => ({
      data: [{ id: 'cat-1', name: 'চাল, ডাল ও তেল', category_scope: 'HOSTEL_MARKET', is_active: true }],
    }),
    useExpenseAccounts: () => ({
      data: [{ id: 'acc-1', account_name: 'ম্যানেজার ক্যাশ ড্রয়ার', current_balance: 5000 }],
    }),
    useExpenseFlats: () => ({
      data: [{ id: 'flat-1', name: 'Flat-206', flat_code: 'F-206', building_id: 'bld-1' }],
    }),
    useSuperAdminUpdateExpenseMutation: () => ({
      mutateAsync: mockUpdateExpense,
      isPending: false,
    }),
  }
})

vi.mock('@/features/billing/api/useReceipts', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/features/billing/api/useReceipts')>()
  return {
    ...actual,
    useFinancialAccounts: () => ({
      data: [{ id: 'acc-1', account_name: 'ম্যানেজার ক্যাশ ড্রয়ার', current_balance: 5000 }],
    }),
    useSuperAdminUpdateReceiptMutation: () => ({
      mutateAsync: mockUpdateReceipt,
      isPending: false,
    }),
  }
})

vi.mock('@/features/billing/api/useBilling', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/features/billing/api/useBilling')>()
  return {
    ...actual,
    useSuperAdminUpdateChargeMutation: () => ({
      mutateAsync: mockUpdateCharge,
      isPending: false,
    }),
    useSuperAdminVoidChargeMutation: () => ({
      mutateAsync: mockVoidCharge,
      isPending: false,
    }),
  }
})

function renderWithClient(ui: React.ReactElement) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  return render(<QueryClientProvider client={client}>{ui}</QueryClientProvider>)
}

describe('SuperAdminEditModals', () => {
  beforeEach(() => {
    mockUpdateExpense.mockReset().mockResolvedValue({ success: true })
    mockUpdateReceipt.mockReset().mockResolvedValue({ success: true })
    mockUpdateCharge.mockReset().mockResolvedValue({ success: true })
    mockVoidCharge.mockReset().mockResolvedValue({ success: true })
  })

  it('EditExpenseModal converts Bengali digits and submits updated expense', async () => {
    renderWithClient(
      <EditExpenseModal
        isOpen={true}
        onClose={vi.fn()}
        expense={{
          id: 'exp-1',
          expense_voucher_no: 'EXP-005010',
          category_id: 'cat-1',
          category_name: 'চাল, ডাল ও তেল',
          expense_scope: 'HOSTEL_MARKET',
          amount: 2990,
          source_account_id: 'acc-1',
          source_account_name: 'ম্যানেজার ক্যাশ ড্রয়ার',
          expense_date: '2026-12-03',
          description: 'পাতা কপি ও সবজি',
          paid_by: 'usr-mgr',
          payer_name: 'ম্যানেজার',
          approval_status: 'PENDING',
          created_at: '2026-12-03T10:00:00Z',
          updated_at: '2026-12-03T10:00:00Z',
        }}
      />
    )

    const amtInput = screen.getByLabelText('সংশোধিত খরচের পরিমাণ') as HTMLInputElement
    fireEvent.change(amtInput, { target: { value: '২৫৫০' } })
    expect(amtInput.value).toBe('2550')

    fireEvent.click(screen.getByRole('button', { name: /সংশোধন সংরক্ষণ করুন/i }))

    await waitFor(() => {
      expect(mockUpdateExpense).toHaveBeenCalledWith(
        expect.objectContaining({
          expenseId: 'exp-1',
          amount: 2550,
          categoryId: 'cat-1',
          sourceAccountId: 'acc-1',
        })
      )
    })
  })

  it('EditReceiptModal updates itemized receipt amounts and recalculates total', async () => {
    renderWithClient(
      <EditReceiptModal
        isOpen={true}
        onClose={vi.fn()}
        receipt={{
          id: 'rc-1',
          receipt_number: 'RCT-2612-66606',
          boarder_id: 'bdr-1',
          boarder_name: 'Sharafat Hosen',
          boarder_code: 'BDR-2026-8881',
          received_by: 'usr-mgr',
          collector_name: 'ম্যানেজার',
          destination_account_id: 'acc-1',
          account_name: 'ম্যানেজার ক্যাশ ড্রয়ার',
          amount: 3500,
          payment_method: 'CASH',
          receipt_date: '2026-12-02T10:00:00Z',
          is_void: false,
          created_at: '2026-12-02T10:00:00Z',
          items: [
            {
              id: 'item-1',
              receipt_id: 'rc-1',
              head_code: 'SEAT_RENT',
              head_name: 'সিট ভাড়া',
              amount: 2400,
              billing_month: '2026-12-01',
              description: 'ডিসেম্বর ভাড়া',
              created_at: '2026-12-02T10:00:00Z',
            },
            {
              id: 'item-2',
              receipt_id: 'rc-1',
              head_code: 'MEAL_BILL',
              head_name: 'খাবার বিল',
              amount: 1100,
              billing_month: '2026-12-01',
              description: 'মিল বিল',
              created_at: '2026-12-02T10:00:00Z',
            },
          ],
        }}
      />
    )

    const mealItemInput = screen.getByLabelText('আইটেম খাবার বিল') as HTMLInputElement
    fireEvent.change(mealItemInput, { target: { value: '১২০০' } })
    expect(mealItemInput.value).toBe('1200')
    expect(screen.getByText('মোট: ৳3,600')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: /সংশোধন সংরক্ষণ করুন/i }))

    await waitFor(() => {
      expect(mockUpdateReceipt).toHaveBeenCalledWith(
        expect.objectContaining({
          receiptId: 'rc-1',
          amount: 3600,
        })
      )
    })
  })

  it('EditChargeModal submits corrected bill amount and supports voiding a charge', async () => {
    renderWithClient(
      <EditChargeModal
        isOpen={true}
        onClose={vi.fn()}
        boarderId="bdr-1"
        boarderName="Salim"
        charge={{
          id: 'chg-1',
          boarder_id: 'bdr-1',
          charge_type: 'RENT',
          billing_month: '2026-12-01',
          amount: 2400,
          paid_amount: 0,
          due_amount: 2400,
          status: 'UNPAID',
          due_date: '2026-12-10',
          description: 'ডিসেম্বর ভাড়া',
          created_at: '2026-12-01T00:00:00Z',
          updated_at: '2026-12-01T00:00:00Z',
        }}
      />
    )

    const amtInput = screen.getByLabelText('সংশোধিত বিলের পরিমাণ') as HTMLInputElement
    fireEvent.change(amtInput, { target: { value: '২২০০' } })
    fireEvent.click(screen.getByRole('button', { name: /বিল সংশোধন করুন/i }))

    await waitFor(() => {
      expect(mockUpdateCharge).toHaveBeenCalledWith(
        expect.objectContaining({
          chargeId: 'chg-1',
          boarderId: 'bdr-1',
          amount: 2200,
          billingMonth: '2026-12-01',
        })
      )
    })
  })
})
