import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import PendingExpensesApprovalCard, {
  canViewPendingExpenseApprovalCard,
} from '@/features/dashboard/components/PendingExpensesApprovalCard'
import type { ExtendedExpense } from '@/features/expenses/api/useExpenses'

const mockMutateAsync = vi.fn()

vi.mock('@/features/expenses/api/useExpenses', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/features/expenses/api/useExpenses')>()
  return {
    ...actual,
    useReviewExpenseMutation: () => ({
      mutateAsync: mockMutateAsync,
      isPending: false,
    }),
  }
})

const samplePendingExpense: ExtendedExpense = {
  id: 'exp-1',
  expense_voucher_no: 'EXP-2612-001',
  category_id: 'cat-1',
  category_name: 'মেস মিল বাজার',
  expense_scope: 'HOSTEL_MARKET',
  expense_date: '2026-12-03',
  amount: 2450,
  description: 'মুরগির মাংস ও সবজি বাজার',
  source_account_id: 'acc-1',
  source_account_name: 'ম্যানেজার ক্যাশ ড্রয়ার (বিথীকা)',
  paid_by: 'usr-mgr1',
  payer_name: 'মোঃ এনামুল হক',
  approval_status: 'PENDING',
  created_at: '2026-12-03T10:00:00Z',
  updated_at: '2026-12-03T10:00:00Z',
}

const sampleApprovedExpense: ExtendedExpense = {
  ...samplePendingExpense,
  id: 'exp-2',
  expense_voucher_no: 'EXP-2612-002',
  approval_status: 'APPROVED',
}

function renderCard(ui: React.ReactElement) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter>{ui}</MemoryRouter>
    </QueryClientProvider>
  )
}

describe('PendingExpensesApprovalCard', () => {
  beforeEach(() => {
    mockMutateAsync.mockReset()
    mockMutateAsync.mockResolvedValue({ success: true, status: 'APPROVED' })
  })

  it('authorizes only SUPER_ADMIN and ADMIN roles', () => {
    expect(canViewPendingExpenseApprovalCard('SUPER_ADMIN')).toBe(true)
    expect(canViewPendingExpenseApprovalCard('ADMIN')).toBe(true)
    expect(canViewPendingExpenseApprovalCard('MANAGER')).toBe(false)
    expect(canViewPendingExpenseApprovalCard('ACCOUNTANT')).toBe(false)
    expect(canViewPendingExpenseApprovalCard('AUDITOR')).toBe(false)
    expect(canViewPendingExpenseApprovalCard('BOARDER')).toBe(false)
    expect(canViewPendingExpenseApprovalCard(null)).toBe(false)
  })

  it('does not render for non-admin roles even when pending expenses exist', () => {
    const { container } = renderCard(
      <PendingExpensesApprovalCard userRole="MANAGER" expenses={[samplePendingExpense]} />
    )
    expect(container.firstChild).toBeNull()
  })

  it('does not render when there are no pending expenses', () => {
    const { container } = renderCard(
      <PendingExpensesApprovalCard userRole="SUPER_ADMIN" expenses={[sampleApprovedExpense]} />
    )
    expect(container.firstChild).toBeNull()
  })

  it('renders for ADMIN/SUPER_ADMIN and removes the card once approved', async () => {
    const onReviewed = vi.fn()
    renderCard(
      <PendingExpensesApprovalCard
        userRole="ADMIN"
        expenses={[samplePendingExpense, sampleApprovedExpense]}
        onReviewed={onReviewed}
      />
    )

    expect(screen.getByText('নতুন খরচের ভাউচার অনুমোদন (1টি অপেক্ষমান)')).toBeInTheDocument()
    expect(screen.getByText('EXP-2612-001')).toBeInTheDocument()
    expect(screen.queryByText('EXP-2612-002')).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: /অনুমোদন করুন/i }))

    await waitFor(() => {
      expect(mockMutateAsync).toHaveBeenCalledWith({
        expenseId: 'exp-1',
        status: 'APPROVED',
      })
    })

    await waitFor(() => {
      expect(screen.queryByText('EXP-2612-001')).not.toBeInTheDocument()
    })
    expect(onReviewed).toHaveBeenCalledTimes(1)
  })
})
