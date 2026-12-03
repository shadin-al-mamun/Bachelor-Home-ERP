import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import {
  AddExpenseModal,
  calculateExpenseItemsTotal,
  buildExpenseDescription,
  sanitizeDecimalAmountInput,
} from '@/features/expenses/components/AddExpenseModal'

const mockMutateAsync = vi.fn().mockResolvedValue({ expense_voucher_no: 'EXP-999001' })

const mockAccounts = [
  {
    id: 'acc-1',
    account_name: 'Manager Cash Box (ম্যানেজার ক্যাশ)',
    account_type: 'CASH_MANAGER',
    current_balance: 2000,
  },
]

const mockCategories = [
  {
    id: 'cat-1',
    name: 'মেস মিল বাজার',
    category_scope: 'HOSTEL_MARKET',
  },
]

const mockFlats = [
  {
    id: 'flat-1',
    name: 'Flat-206',
    flat_code: 'F-206',
    building_id: 'bld-1',
  },
]

vi.mock('@/features/expenses/api/useExpenses', () => ({
  useExpenseCategories: () => ({ data: mockCategories }),
  useExpenseAccounts: () => ({ data: mockAccounts }),
  useExpenseFlats: () => ({ data: mockFlats }),
  useRecordExpenseMutation: () => ({
    mutateAsync: mockMutateAsync,
    isPending: false,
  }),
  useCreateExpenseCategoryMutation: () => ({
    mutateAsync: vi.fn(),
    isPending: false,
  }),
}))

vi.mock('@/features/finance/api/useFinance', () => ({
  useIncomeCategories: () => ({
    data: [],
    isLoading: false,
  }),
  useCreateIncomeCategoryMutation: () => ({
    mutateAsync: vi.fn(),
    isPending: false,
  }),
}))

vi.mock('@/app/store/useAuthStore', () => ({
  useAuthStore: () => ({
    profile: {
      id: 'usr-mgr1',
      role: 'MANAGER',
      full_name: 'টেস্ট ম্যানেজার',
    },
  }),
}))

describe('AddExpenseModal - Voucher Attachment without Page Reload or Exit', () => {
  let queryClient: QueryClient

  beforeEach(() => {
    queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    // Mock window.URL.createObjectURL and revokeObjectURL
    window.URL.createObjectURL = vi.fn(() => 'blob:mock-image-url')
    window.URL.revokeObjectURL = vi.fn()
  })

  const renderComponent = (onClose = vi.fn()) => {
    return render(
      <QueryClientProvider client={queryClient}>
        <AddExpenseModal isOpen={true} onClose={onClose} />
      </QueryClientProvider>
    )
  }

  it('renders voucher attachment section with accessible label options and dropzone', () => {
    const handleClose = vi.fn()
    renderComponent(handleClose)

    expect(screen.getByText('খরচ ভাউচার এন্ট্রি (Simplified Expense Entry)')).toBeInTheDocument()
    expect(screen.getByText('ক্যাশ মেমো / ভাউচার সংযুক্তি (ছবি বা পিডিএফ)')).toBeInTheDocument()
    expect(screen.getByText('ছবি বা PDF ফাইল সিলেক্ট করুন')).toBeInTheDocument()
    expect(screen.getByText('ক্যামেরা দিয়ে ছবি তুলুন')).toBeInTheDocument()
    expect(handleClose).not.toHaveBeenCalled()
  })

  it('attaches a voucher file via file input and displays file info without closing modal', async () => {
    const handleClose = vi.fn()
    const { container } = renderComponent(handleClose)

    const fileInput = container.querySelector('#expense-voucher-file') as HTMLInputElement
    expect(fileInput).toBeInTheDocument()

    const mockFile = new File(['dummy voucher content'], 'receipt_memo.jpg', { type: 'image/jpeg' })

    fireEvent.change(fileInput, { target: { files: [mockFile] } })

    await waitFor(() => {
      expect(screen.getByText('receipt_memo.jpg')).toBeInTheDocument()
      expect(screen.getByAltText('Voucher preview')).toBeInTheDocument()
    })

    // Modal must NOT have closed!
    expect(handleClose).not.toHaveBeenCalled()
  })

  it('allows removing the attached voucher and resets input safely', async () => {
    const handleClose = vi.fn()
    const { container } = renderComponent(handleClose)

    const fileInput = container.querySelector('#expense-voucher-file') as HTMLInputElement
    const mockFile = new File(['test pdf'], 'invoice.pdf', { type: 'application/pdf' })

    fireEvent.change(fileInput, { target: { files: [mockFile] } })

    await waitFor(() => {
      expect(screen.getByText('invoice.pdf')).toBeInTheDocument()
    })

    // Click remove button
    const removeBtn = screen.getByTitle('ফাইল মুছুন')
    fireEvent.click(removeBtn)

    await waitFor(() => {
      expect(screen.queryByText('invoice.pdf')).not.toBeInTheDocument()
      expect(screen.getByText('ছবি বা PDF ফাইল সিলেক্ট করুন')).toBeInTheDocument()
    })

    expect(handleClose).not.toHaveBeenCalled()
  })

  it('handles drag and drop attachment of voucher files', async () => {
    const handleClose = vi.fn()
    renderComponent(handleClose)

    const dropZone = screen.getByText('এখানে ফাইল ড্রপ করুন অথবা নিচের যেকোনো অপশন ব্যবহার করুন').closest('div')
    expect(dropZone).toBeInTheDocument()

    const dropFile = new File(['receipt data'], 'voucher_grocery.png', { type: 'image/png' })

    fireEvent.drop(dropZone!, {
      dataTransfer: {
        files: [dropFile],
      },
    })

    await waitFor(() => {
      expect(screen.getByText('voucher_grocery.png')).toBeInTheDocument()
    })

    expect(handleClose).not.toHaveBeenCalled()
  })

  it('defaults to 1 itemized row, adds rows via যোগ করুন, auto-calculates total, and submits itemized payload', async () => {
    mockMutateAsync.mockClear()
    localStorage.clear()
    renderComponent(vi.fn())

    expect(screen.getByLabelText('আইটেম বিবরণ 1')).toBeInTheDocument()
    expect(screen.queryByLabelText('আইটেম বিবরণ 2')).not.toBeInTheDocument()

    // Click "যোগ করুন" twice for 3 items: চাল, ডাল, মাছ
    const addBtn = screen.getByRole('button', { name: /যোগ করুন/i })
    fireEvent.click(addBtn)
    fireEvent.click(addBtn)

    fireEvent.change(screen.getByLabelText('আইটেম বিবরণ 1'), { target: { value: 'চাল' } })
    fireEvent.change(screen.getByLabelText('আইটেম টাকা 1'), { target: { value: '1200' } })

    fireEvent.change(screen.getByLabelText('আইটেম বিবরণ 2'), { target: { value: 'ডাল' } })
    fireEvent.change(screen.getByLabelText('আইটেম টাকা 2'), { target: { value: '300' } })

    fireEvent.change(screen.getByLabelText('আইটেম বিবরণ 3'), { target: { value: 'মাছ' } })
    fireEvent.change(screen.getByLabelText('আইটেম টাকা 3'), { target: { value: '500' } })

    expect(screen.getByText('৳2,000')).toBeInTheDocument()
    expect(screen.getByText('আইটেম থেকে স্বয়ংক্রিয়')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: /খরচ এন্ট্রি সম্পন্ন করুন/i }))

    await waitFor(() => {
      expect(mockMutateAsync).toHaveBeenCalledWith(
        expect.objectContaining({
          amount: 2000,
          description: 'চাল: ৳1,200, ডাল: ৳300, মাছ: ৳500',
        })
      )
    })
  })

  it('toggles from closed (isOpen=false) to open (isOpen=true) without hook-order errors', () => {
    const { rerender } = render(
      <QueryClientProvider client={queryClient}>
        <AddExpenseModal isOpen={false} onClose={vi.fn()} />
      </QueryClientProvider>
    )
    expect(screen.queryByText('খরচ ভাউচার এন্ট্রি (Simplified Expense Entry)')).not.toBeInTheDocument()

    rerender(
      <QueryClientProvider client={queryClient}>
        <AddExpenseModal isOpen={true} onClose={vi.fn()} />
      </QueryClientProvider>
    )
    expect(screen.getByText('খরচ ভাউচার এন্ট্রি (Simplified Expense Entry)')).toBeInTheDocument()
  })

  it('pure helpers calculateExpenseItemsTotal and buildExpenseDescription handle multi-items and Bengali numerals', () => {
    const items = [
      { id: '1', title: 'চাল', amount: '১৫০০' },
      { id: '2', title: 'ডাল', amount: '350.5' },
    ]
    expect(calculateExpenseItemsTotal(items)).toBe(1850.5)
    expect(buildExpenseDescription(items, 'সকাল বাজার')).toBe('চাল: ৳1,500, ডাল: ৳350.5 — সকাল বাজার')
  })

  it('allows typing Bengali digits directly in itemized and total amount inputs without switching keyboard', async () => {
    mockMutateAsync.mockClear()
    localStorage.clear()
    renderComponent(vi.fn())

    expect(sanitizeDecimalAmountInput('১২৫০.৫০abc..২')).toBe('1250.502')

    const itemAmountInput = screen.getByLabelText('আইটেম টাকা 1') as HTMLInputElement
    expect(itemAmountInput.type).toBe('text')
    expect(itemAmountInput.inputMode).toBe('decimal')

    fireEvent.change(screen.getByLabelText('আইটেম বিবরণ 1'), { target: { value: 'মাছ' } })
    fireEvent.change(itemAmountInput, { target: { value: '১২৫০.৫' } })

    expect(itemAmountInput.value).toBe('1250.5')
    const totalInput = screen.getByLabelText('মোট ব্যয়ের পরিমাণ') as HTMLInputElement
    expect(totalInput.value).toBe('1250.5')

    fireEvent.click(screen.getByRole('button', { name: /খরচ এন্ট্রি সম্পন্ন করুন/i }))

    await waitFor(() => {
      expect(mockMutateAsync).toHaveBeenCalledWith(
        expect.objectContaining({
          amount: 1250.5,
          description: 'মাছ: ৳1,250.5',
        })
      )
    })
  })
})
