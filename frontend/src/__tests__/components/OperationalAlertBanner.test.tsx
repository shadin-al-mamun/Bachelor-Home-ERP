import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { OperationalAlertBanner } from '@/components/layout/OperationalAlertBanner'
import type { SystemNotification } from '@/types/database'

const mockMarkAsRead = vi.fn()
const mockNavigate = vi.fn()
let mockOperationalAlerts: SystemNotification[] = []

vi.mock('react-router-dom', async () => {
  const actual = await vi.importActual<typeof import('react-router-dom')>('react-router-dom')
  return {
    ...actual,
    useNavigate: () => mockNavigate,
  }
})

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (_key: string, defaultValue?: string) => defaultValue || _key,
  }),
}))

vi.mock('@/features/notifications/api/useNotifications', () => ({
  useNotifications: () => ({
    operationalAlerts: mockOperationalAlerts,
    markAsRead: mockMarkAsRead,
  }),
}))

describe('OperationalAlertBanner', () => {
  beforeEach(() => {
    mockMarkAsRead.mockClear()
    mockNavigate.mockClear()
    mockOperationalAlerts = []
  })

  it('displays transfer approval badge and action label for pending transfer notifications instead of overdue dues', () => {
    mockOperationalAlerts = [
      {
        id: 'notif-trf-1',
        recipient_id: 'admin-1',
        title: 'নতুন টাকা ট্রান্সফার অনুমোদনের অপেক্ষায়',
        message: 'এস এম আনিসুজ্জামান ৳13,000.00 টাকা ট্রান্সফার করেছেন (TRF-001004)। বাস্তবে টাকা বুঝে পেয়ে রিসিভ অনুমোদন করুন।',
        type: 'ALERT',
        is_read: false,
        action_url: '/dashboard',
        created_at: '2026-12-13T09:00:00Z',
      },
    ]

    render(
      <MemoryRouter>
        <OperationalAlertBanner />
      </MemoryRouter>
    )

    expect(screen.getByText('টাকা ট্রান্সফার রিসিভ অপেক্ষমাণ')).toBeInTheDocument()
    expect(screen.queryByText(/বকেয়া/i)).not.toBeInTheDocument()

    const actionButton = screen.getByRole('button', { name: /ট্রান্সফার রিসিভ অনুমোদন/i })
    fireEvent.click(actionButton)
    expect(mockMarkAsRead).toHaveBeenCalledWith('notif-trf-1')
    expect(mockNavigate).toHaveBeenCalledWith('/dashboard')
  })

  it('displays transfer rejected badge for rejected transfer notifications', () => {
    mockOperationalAlerts = [
      {
        id: 'notif-trf-rej',
        recipient_id: 'mgr-1',
        title: 'টাকা ট্রান্সফার প্রত্যাখ্যাত হয়েছে',
        message: 'আপনার TRF-001004 নং ট্রান্সফার প্রত্যাখ্যাত হয়েছে।',
        type: 'WARNING',
        is_read: false,
        action_url: '/finance/transfers',
        created_at: '2026-12-13T09:00:00Z',
      },
    ]

    render(
      <MemoryRouter>
        <OperationalAlertBanner />
      </MemoryRouter>
    )

    expect(screen.getByText('টাকা ট্রান্সফার প্রত্যাখ্যাত')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /ট্রান্সফার তালিকা দেখুন/i })).toBeInTheDocument()
  })

  it('preserves overdue dues badge only when title actually relates to overdue dues', () => {
    mockOperationalAlerts = [
      {
        id: 'notif-due-1',
        recipient_id: 'bdr-1',
        title: 'বকেয়া ভাড়া তাগাদা (Overdue Dues Notice)',
        message: 'মোট বকেয়া পরিশোধ করুন।',
        type: 'WARNING',
        is_read: false,
        action_url: '/billing/dues',
        created_at: '2026-12-13T09:00:00Z',
      },
    ]

    render(
      <MemoryRouter>
        <OperationalAlertBanner />
      </MemoryRouter>
    )

    expect(screen.getByText('বকেয়া বিল তাগাদা')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /বকেয়া বিবরণ দেখুন/i })).toBeInTheDocument()
  })
})
