import { describe, it, expect, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { Modal } from '@/components/common/Modal'
import { MobileNav } from '@/components/layout/MobileNav'
import { ReceiptPrintView } from '@/features/billing/components/ReceiptPrintView'
import { ChargeBreakdownModal } from '@/features/portal/components/ChargeBreakdownModal'

vi.mock('@/app/store/useAuthStore', () => ({
  useAuthStore: () => ({
    profile: { role: 'SUPER_ADMIN' },
  }),
}))

vi.mock('@/app/store/useBrandingStore', () => ({
  useBrandingStore: () => ({
    orgName: 'ব্যাচেলর হোম',
    tagline: 'স্মার্ট হোস্টেল',
    address: 'ঢাকা',
    phone: '01700000000',
    logoUrl: '',
    receiptFooterNote: '',
  }),
}))

describe('Print Layout & White-Paper Voucher Safety', () => {
  it('marks Modal header with no-print so modal chrome does not clutter printed vouchers', () => {
    render(
      <Modal isOpen onClose={vi.fn()} title="Test Modal">
        <div>Printable Content</div>
      </Modal>
    )

    const dialogContent = screen.getByTestId('radix-dialog-content')
    const header = dialogContent.querySelector('.no-print')
    expect(header).not.toBeNull()
  })

  it('renders ReceiptPrintView on white paper and hides action buttons during print', () => {
    render(
      <ReceiptPrintView
        isOpen
        onClose={vi.fn()}
        receipt={{
          id: 'rec-1',
          receipt_number: 'RCT-101',
          receipt_date: '2026-12-14',
          amount: 1700,
          payment_method: 'CASH',
          account_name: 'Hostel Main',
          boarder_id: 'b-1',
          boarder_name: 'জাহিদ হাসান',
          boarder_code: 'BDR-01',
          collector_name: 'ম্যানেজার',
          is_void: false,
          items: [
            {
              id: 'it-1',
              head_code: 'SEAT_RENT',
              head_name: 'সিট ভাড়া',
              amount: 1700,
            },
          ],
        } as any}
      />
    )

    const card = document.getElementById('printable-receipt-card')
    expect(card).not.toBeNull()
    expect(card?.className).toContain('bg-white')
    expect(card?.className).toContain('text-slate-900')

    const printBtn = screen.getByRole('button', { name: /প্রিন্ট ভাউচার/i })
    expect(printBtn.closest('.no-print')).not.toBeNull()
  })

  it('renders ChargeBreakdownModal with white-paper and unclipped scroll classes on print', () => {
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    const { container } = render(
      <QueryClientProvider client={queryClient}>
        <ChargeBreakdownModal
          isOpen
          onClose={vi.fn()}
          charge={{
            id: 'chg-1',
            boarder_id: 'b-1',
            charge_type: 'SEAT_RENT',
            billing_month: '2026-12-01',
            amount: 1700,
            paid_amount: 0,
            due_amount: 1700,
            status: 'UNPAID',
            description: 'সিট ভাড়া',
          } as any}
          boarder={{
            id: 'b-1',
            full_name: 'জাহিদ হাসান',
            boarder_code: 'BDR-01',
          } as any}
        />
      </QueryClientProvider>
    )

    const whiteBackdrop = container.querySelector('.print\\:bg-white')
    expect(whiteBackdrop).not.toBeNull()
    const unclippedBody = container.querySelector('.print\\:max-h-none.print\\:overflow-visible')
    expect(unclippedBody).not.toBeNull()
  })

  it('marks MobileNav with no-print so mobile bottom navigation is excluded from prints', () => {
    const { container } = render(
      <MemoryRouter>
        <MobileNav onOpenMobileMenu={vi.fn()} />
      </MemoryRouter>
    )
    const nav = container.querySelector('nav')
    expect(nav?.className).toContain('no-print')
  })
})
