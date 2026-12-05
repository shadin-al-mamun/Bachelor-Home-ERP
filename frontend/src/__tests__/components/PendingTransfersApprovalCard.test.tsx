import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import PendingTransfersApprovalCard, {
  canViewPendingTransferApprovalCard,
} from '@/features/dashboard/components/PendingTransfersApprovalCard'
import type { ExtendedAccountTransfer } from '@/features/finance/api/useFinance'

const mockMutateAsync = vi.fn()

vi.mock('@/features/finance/api/useFinance', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/features/finance/api/useFinance')>()
  return {
    ...actual,
    useReviewTransferMutation: () => ({
      mutateAsync: mockMutateAsync,
      isPending: false,
    }),
  }
})

const samplePendingTransfer: ExtendedAccountTransfer = {
  id: 'trf-1',
  transfer_number: 'TRF-000101',
  from_account_id: 'acc-mgr-1',
  from_account_name: 'ম্যানেজার ক্যাশ ড্রয়ার',
  to_account_id: 'acc-owner-1',
  to_account_name: 'হোস্টেল মেইন একাউন্ট',
  amount: 5000,
  transfer_date: '2026-12-05T10:00:00Z',
  reference: 'DEP-101',
  remarks: 'নগদ জমা হস্তান্তর',
  status: 'PENDING',
  created_by: 'usr-mgr1',
  creator_name: 'মোঃ এনামুল হক',
  created_at: '2026-12-05T10:00:00Z',
}

const sampleApprovedTransfer: ExtendedAccountTransfer = {
  ...samplePendingTransfer,
  id: 'trf-2',
  transfer_number: 'TRF-000102',
  status: 'APPROVED',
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

describe('PendingTransfersApprovalCard', () => {
  beforeEach(() => {
    mockMutateAsync.mockReset()
    mockMutateAsync.mockResolvedValue({ success: true, status: 'APPROVED' })
  })

  it('authorizes only SUPER_ADMIN and ADMIN roles', () => {
    expect(canViewPendingTransferApprovalCard('SUPER_ADMIN')).toBe(true)
    expect(canViewPendingTransferApprovalCard('ADMIN')).toBe(true)
    expect(canViewPendingTransferApprovalCard('MANAGER')).toBe(false)
    expect(canViewPendingTransferApprovalCard('ACCOUNTANT')).toBe(false)
    expect(canViewPendingTransferApprovalCard('AUDITOR')).toBe(false)
    expect(canViewPendingTransferApprovalCard('BOARDER')).toBe(false)
    expect(canViewPendingTransferApprovalCard(null)).toBe(false)
  })

  it('does not render for non-admin roles even when pending transfers exist', () => {
    const { container } = renderCard(
      <PendingTransfersApprovalCard userRole="MANAGER" transfers={[samplePendingTransfer]} />
    )
    expect(container.firstChild).toBeNull()
  })

  it('does not render when there are no pending transfers', () => {
    const { container } = renderCard(
      <PendingTransfersApprovalCard userRole="SUPER_ADMIN" transfers={[sampleApprovedTransfer]} />
    )
    expect(container.firstChild).toBeNull()
  })

  it('confirms pending transfer receive and invokes onReviewed', async () => {
    const onReviewed = vi.fn()
    renderCard(
      <PendingTransfersApprovalCard
        userRole="SUPER_ADMIN"
        transfers={[samplePendingTransfer, sampleApprovedTransfer]}
        onReviewed={onReviewed}
      />
    )

    expect(screen.getByText('নতুন টাকা ট্রান্সফার রিসিভ অনুমোদন (1টি অপেক্ষমান)')).toBeInTheDocument()
    expect(screen.getByText('TRF-000101')).toBeInTheDocument()
    expect(screen.queryByText('TRF-000102')).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: /রিসিভ অনুমোদন করুন/i }))

    await waitFor(() => {
      expect(mockMutateAsync).toHaveBeenCalledWith({
        transferId: 'trf-1',
        status: 'APPROVED',
      })
    })

    await waitFor(() => {
      expect(screen.queryByText('TRF-000101')).not.toBeInTheDocument()
    })
    expect(onReviewed).toHaveBeenCalledTimes(1)
  })

  it('rejects pending transfer with reason and invokes onReviewed', async () => {
    mockMutateAsync.mockResolvedValue({ success: true, status: 'REJECTED' })
    const onReviewed = vi.fn()
    renderCard(
      <PendingTransfersApprovalCard
        userRole="ADMIN"
        transfers={[samplePendingTransfer]}
        onReviewed={onReviewed}
      />
    )

    fireEvent.click(screen.getByRole('button', { name: /প্রত্যাখ্যান/i }))
    const reasonInput = screen.getByPlaceholderText(/বাস্তবে টাকা এখনও হাতে/i)
    fireEvent.change(reasonInput, { target: { value: 'টাকা এখনও হাতে আসেনি' } })
    fireEvent.click(screen.getByRole('button', { name: /প্রত্যাখ্যান নিশ্চিত করুন/i }))

    await waitFor(() => {
      expect(mockMutateAsync).toHaveBeenCalledWith({
        transferId: 'trf-1',
        status: 'REJECTED',
        rejectionReason: 'টাকা এখনও হাতে আসেনি',
      })
    })

    await waitFor(() => {
      expect(screen.queryByText('TRF-000101')).not.toBeInTheDocument()
    })
    expect(onReviewed).toHaveBeenCalledTimes(1)
  })
})
