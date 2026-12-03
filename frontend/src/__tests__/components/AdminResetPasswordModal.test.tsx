import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { AdminResetPasswordModal } from '@/features/governance/components/AdminResetPasswordModal'

const mockMutateAsync = vi.fn()

vi.mock('@/features/governance/api/useUserManagement', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/features/governance/api/useUserManagement')>()
  return {
    ...actual,
    useAdminResetUserPassword: () => ({
      mutateAsync: mockMutateAsync,
      isPending: false,
    }),
  }
})

function renderWithQuery(ui: React.ReactElement) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  return render(<QueryClientProvider client={client}>{ui}</QueryClientProvider>)
}

describe('AdminResetPasswordModal', () => {
  beforeEach(() => {
    mockMutateAsync.mockReset()
    mockMutateAsync.mockResolvedValue({
      success: true,
      user_id: 'user-99',
      email: 'sojib@example.com',
    })
  })

  it('renders target details and pre-fills a valid password', () => {
    renderWithQuery(
      <AdminResetPasswordModal
        isOpen={true}
        onClose={vi.fn()}
        target={{
          userId: 'user-99',
          fullName: 'মোঃ সজিব উদ্দিন',
          phoneNumber: '01518978025',
          email: 'sojib@example.com',
          subtitle: 'BDR-2026-1546',
        }}
      />
    )

    expect(screen.getByText('সুপার অ্যাডমিন পাসওয়ার্ড রিসেট')).toBeInTheDocument()
    expect(screen.getByText('মোঃ সজিব উদ্দিন')).toBeInTheDocument()
    expect(screen.getByText('BDR-2026-1546')).toBeInTheDocument()
    expect(screen.getByText('01518978025')).toBeInTheDocument()

    const input = screen.getByPlaceholderText('নতুন পাসওয়ার্ড লিখুন...') as HTMLInputElement
    expect(input.value).toMatch(/^Bhr@[a-z2-9]{4}26$/)
  })

  it('submits new password and shows copyable success card', async () => {
    renderWithQuery(
      <AdminResetPasswordModal
        isOpen={true}
        onClose={vi.fn()}
        target={{
          userId: 'user-99',
          fullName: 'মোঃ সজিব উদ্দিন',
          phoneNumber: '01518978025',
          email: 'sojib@example.com',
          subtitle: 'BDR-2026-1546',
        }}
      />
    )

    const input = screen.getByPlaceholderText('নতুন পাসওয়ার্ড লিখুন...')
    fireEvent.change(input, { target: { value: 'NewPass2026' } })
    fireEvent.click(screen.getByRole('button', { name: /পাসওয়ার্ড সেট করুন/i }))

    await waitFor(() => {
      expect(mockMutateAsync).toHaveBeenCalledWith({
        userId: 'user-99',
        email: 'sojib@example.com',
        phoneNumber: '01518978025',
        newPassword: 'NewPass2026',
      })
    })

    expect(await screen.findByText('নতুন পাসওয়ার্ড সফলভাবে সেট হয়েছে!')).toBeInTheDocument()
    expect(screen.getByText('NewPass2026')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /WhatsApp-এর জন্য কপি করুন/i })).toBeInTheDocument()
  })

  it('displays error message when mutation rejects', async () => {
    mockMutateAsync.mockRejectedValueOnce(new Error('অনুমতি নেই'))

    renderWithQuery(
      <AdminResetPasswordModal
        isOpen={true}
        onClose={vi.fn()}
        target={{
          userId: 'user-99',
          fullName: 'Test Boarder',
          phoneNumber: '01700000000',
        }}
      />
    )

    fireEvent.click(screen.getByRole('button', { name: /পাসওয়ার্ড সেট করুন/i }))
    expect(await screen.findByText('অনুমতি নেই')).toBeInTheDocument()
  })
})
