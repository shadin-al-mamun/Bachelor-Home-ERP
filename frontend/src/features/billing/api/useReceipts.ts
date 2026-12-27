import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { supabase, isSupabaseConfigured } from '@/lib/supabaseClient'
import { convertBengaliDigits } from '@/utils/phone'
import { useAuthStore } from '@/app/store/useAuthStore'
import type {
  Receipt,
  PaymentMethod,
  FinancialAccount,
  BoarderCharge,
} from '@/types/database'
import { getStoredBoarders, INITIAL_MOCK_BOARDERS } from '@/features/boarders/api/useBoarders'

// ==============================================================================
// Mock Data for Receipts & Accounts
// ==============================================================================

export interface ExtendedReceipt extends Receipt {
  boarder_name: string
  boarder_code: string
  boarder_phone?: string
  seat_code?: string
  flat_name?: string
  collector_name: string
  account_name: string
  allocations?: {
    id?: string
    charge_id: string
    charge_type: string
    billing_month: string
    description?: string
    amount: number
  }[]
}

export const DEFAULT_BILLING_HEADS: import('@/types/database').BillingHead[] = [
  { id: 'bh-0', code: 'REGULAR_BILL', name_bn: 'নিয়মিত বিল আদায়', name_en: 'Regular Bill Collection', category: 'REGULAR', description: 'মাসিক নিয়মিত সিট, মিল ও অন্যান্য বিল আদায়', is_active: true, display_order: 0, created_at: '', updated_at: '' },
  { id: 'bh-1', code: 'SEAT_RENT', name_bn: 'সিট ভাড়া', name_en: 'Seat Rent', category: 'RENT', description: 'মাসিক নির্ধারিত রুম ও সিট ভাড়া', is_active: true, display_order: 1, created_at: '', updated_at: '' },
  { id: 'bh-2', code: 'MEAL_BILL', name_bn: 'খাবার বিল', name_en: 'Meal Bill', category: 'MEAL', description: 'মাসিক খাবার চার্জ', is_active: true, display_order: 2, created_at: '', updated_at: '' },
  { id: 'bh-3', code: 'MISC_BILL', name_bn: 'বিবিধ বিল', name_en: 'Miscellaneous Bill', category: 'MISC', description: 'ফ্ল্যাটভিত্তিক আনুপাতিক বিল', is_active: true, display_order: 3, created_at: '', updated_at: '' },
  { id: 'bh-4', code: 'ADVANCE', name_bn: 'অগ্রিম', name_en: 'Advance', category: 'ADVANCE', description: 'ভবিষ্যত মাসের জন্য অগ্রিম জমা', is_active: true, display_order: 4, created_at: '', updated_at: '' },
  { id: 'bh-5', code: 'SERVICE_CHARGE', name_bn: 'এককালীন সার্ভিস চার্জ', name_en: 'One-time Service Charge', category: 'SERVICE_CHARGE', description: 'হোস্টেল ভর্তি বা সিট বরাদ্দকালীন এককালীন ফি', is_active: true, display_order: 5, created_at: '', updated_at: '' },
  { id: 'bh-6', code: 'OTHER_BILL', name_bn: 'অন্যান্য বোর্ডার বিল', name_en: 'Other Border Bill', category: 'OTHER', description: 'বিলম্ব জরিমানা বা অন্যান্য বোর্ডার সার্ভিস বিল', is_active: true, display_order: 6, created_at: '', updated_at: '' },
]

export function useBillingHeads() {
  return useQuery({
    queryKey: ['billing-heads'],
    queryFn: async (): Promise<import('@/types/database').BillingHead[]> => {
      if (!isSupabaseConfigured) {
        return DEFAULT_BILLING_HEADS
      }
      try {
        const { data, error } = await supabase
          .from('billing_heads')
          .select('*')
          .eq('is_active', true)
          .order('display_order', { ascending: true })

        if (error || !data || data.length === 0) {
          return DEFAULT_BILLING_HEADS
        }
        return data as import('@/types/database').BillingHead[]
      } catch {
        return DEFAULT_BILLING_HEADS
      }
    },
  })
}

export const ACCOUNTS_STORAGE_KEY = 'bachelor_erp_financial_accounts'

export const MOCK_ACCOUNTS: FinancialAccount[] = [
  {
    id: '11111111-0000-0000-0000-000000000002',
    account_name: 'Manager Cash Box (ম্যানেজার ক্যাশ)',
    account_type: 'CASH_MANAGER',
    account_number: 'MGR-CASH-01',
    bank_name: 'Manager Shift Cash Drawer',
    opening_balance: 0,
    current_balance: 0,
    is_active: true,
    assigned_manager_id: 'p-manager-1',
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-10-15T00:00:00Z',
  },
  {
    id: '11111111-0000-0000-0000-000000000004',
    account_name: 'ম্যানেজার ক্যাশ ড্রয়ার',
    account_type: 'CASH_MANAGER',
    account_number: 'MGR-CASH-02',
    bank_name: 'Cash Safe',
    opening_balance: 0,
    current_balance: 0,
    is_active: true,
    assigned_manager_id: 'p-manager-2',
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-10-15T00:00:00Z',
  },
  {
    id: '11111111-0000-0000-0000-000000000001',
    account_name: 'Hostel Main Account (মেইন একাউন্ট)',
    account_type: 'CASH_OWNER',
    account_number: 'MAIN-VAULT-01',
    bank_name: 'Hostel Central Safe / Vault',
    opening_balance: 0,
    current_balance: 0,
    is_active: true,
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-10-15T00:00:00Z',
  },
  {
    id: '11111111-0000-0000-0000-000000000003',
    account_name: 'Owner/Admin Account (এডমিন একাউন্ট)',
    account_type: 'BANK',
    account_number: 'ADM-BANK-01',
    bank_name: 'Hostel Operating Bank Account',
    opening_balance: 0,
    current_balance: 0,
    is_active: true,
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-10-15T00:00:00Z',
  },
]

export function getStoredFinancialAccounts(): FinancialAccount[] {
  if (typeof window === 'undefined') return MOCK_ACCOUNTS
  try {
    const raw = localStorage.getItem(ACCOUNTS_STORAGE_KEY)
    if (raw) {
      const parsed = JSON.parse(raw)
      if (Array.isArray(parsed) && parsed.length > 0) {
        // Automatically sanitize legacy test balances so live launch starts clean
        const sanitized = parsed.map((acc: FinancialAccount) => {
          if (
            acc.current_balance === 24050 ||
            acc.current_balance === 10000 ||
            acc.current_balance === 12404 ||
            acc.opening_balance === 2000 ||
            acc.opening_balance === 5000
          ) {
            return { ...acc, current_balance: 0, opening_balance: 0 }
          }
          return acc
        })
        return sanitized
      }
    }
  } catch (e) {
    console.warn('Failed to parse local financial accounts:', e)
  }
  return MOCK_ACCOUNTS
}

export function saveStoredFinancialAccounts(accounts: FinancialAccount[]) {
  if (typeof window === 'undefined') return
  try {
    localStorage.setItem(ACCOUNTS_STORAGE_KEY, JSON.stringify(accounts))
  } catch (e) {
    console.warn('Failed to save local financial accounts:', e)
  }
}

/**
 * Resolves the designated manager cash account assigned to a specific manager.
 */
export function getManagerAssignedAccount(
  accounts: FinancialAccount[],
  managerUserId?: string
): FinancialAccount | null {
  if (!managerUserId) return null
  // 1. Explicitly assigned account
  const assigned = accounts.find((a) => a.assigned_manager_id === managerUserId)
  if (assigned) return assigned

  // 2. Fallback for demo/legacy: match by manager role/order
  const managerCashAccounts = accounts.filter(
    (a) =>
      a.account_type === 'CASH_MANAGER' ||
      a.account_name.toLowerCase().includes('manager') ||
      a.account_name.includes('ম্যানেজার')
  )

  if (managerUserId === 'p-manager-2' || managerUserId.endsWith('0002')) {
    return managerCashAccounts[1] || managerCashAccounts[0] || null
  }

  return managerCashAccounts[0] || null
}

/**
 * Filters visible accounts based on the current user's role and identity.
 * Super Admin, Admin, Accountant, Auditor can see ALL accounts.
 * Managers can ONLY see their assigned account.
 */
export function getVisibleFinancialAccounts(
  accounts: FinancialAccount[],
  user?: import('@/types/database').Profile | null
): FinancialAccount[] {
  if (!user) return accounts

  // Admin, Super Admin, Accountant, Auditor can see ALL accounts
  if (['SUPER_ADMIN', 'ADMIN', 'ACCOUNTANT', 'AUDITOR'].includes(user.role)) {
    return accounts
  }

  // Manager: ONLY see their assigned account!
  if (user.role === 'MANAGER') {
    const assigned = accounts.filter((a) => a.assigned_manager_id === user.id)
    if (assigned.length > 0) return assigned

    // Fallback if not yet explicitly mapped
    const fallback = getManagerAssignedAccount(accounts, user.id)
    return fallback ? [fallback] : []
  }

  return []
}

// Test financial transaction data reset for fresh baseline as instructed by user
let MOCK_RECEIPTS: ExtendedReceipt[] = []
export const RECEIPTS_STORAGE_KEY = 'bachelor_erp_receipts'

export function getStoredReceipts(): ExtendedReceipt[] {
  if (isSupabaseConfigured) {
    return []
  }
  try {
    const raw = localStorage.getItem(RECEIPTS_STORAGE_KEY)
    if (raw) {
      const parsed = JSON.parse(raw)
      if (Array.isArray(parsed) && parsed.length > 0) {
        return parsed
      }
    }
  } catch (err) {
    console.error('Failed to load receipts from localStorage:', err)
  }
  return [...MOCK_RECEIPTS]
}

export function saveStoredReceipts(receipts: ExtendedReceipt[]) {
  try {
    localStorage.setItem(RECEIPTS_STORAGE_KEY, JSON.stringify(receipts))
  } catch (err) {
    console.error('Failed to save receipts to localStorage:', err)
  }
}

// ==============================================================================
// Hooks
// ==============================================================================

export interface ReceiptFilters {
  search?: string
  status?: 'ALL' | 'VALID' | 'VOID'
  boarderId?: string
  paymentMethod?: PaymentMethod | 'ALL'
  assignedAccountIds?: string[]
}

/**
 * Robust multi-term search filtering for receipts, supporting:
 * - Receipt number (RCT-..., English/Bengali digits)
 * - Boarder full name
 * - Boarder code (BDR-..., English/Bengali digits)
 * - Mobile / phone number (English and Bengali digits)
 * - Transaction reference / notes
 * - Account name
 * - Collector name
 * - Amount (English/Bengali digits)
 */
export function filterReceiptsBySearch(
  receipts: ExtendedReceipt[],
  search?: string
): ExtendedReceipt[] {
  if (!search || !search.trim()) return receipts

  const qNorm = convertBengaliDigits(search.toLowerCase().trim())
  const terms = qNorm.split(/\s+/).filter(Boolean)
  if (terms.length === 0) return receipts

  return receipts.filter((r) => {
    const fields = [
      convertBengaliDigits((r.receipt_number || '').toLowerCase()),
      (r.boarder_name || '').toLowerCase(),
      convertBengaliDigits((r.boarder_code || '').toLowerCase()),
      convertBengaliDigits((r.boarder_phone || '').toLowerCase()),
      convertBengaliDigits((r.transaction_reference || '').toLowerCase()),
      (r.account_name || '').toLowerCase(),
      (r.collector_name || '').toLowerCase(),
      (r.remarks || '').toLowerCase(),
      convertBengaliDigits(String(r.amount || '')),
    ]

    return terms.every((term) => fields.some((field) => field.includes(term)))
  })
}

export function isOpeningOrOfflineDepositReceipt(r: {
  remarks?: string | null
  transaction_reference?: string | null
  items?: Array<{ description?: string | null }> | null
}): boolean {
  const remarks = r.remarks || ''
  const ref = r.transaction_reference || ''
  return (
    remarks.includes('[OPENING_DEPOSIT]') ||
    ref.includes('[OPENING_DEPOSIT]') ||
    remarks.includes('[OFFLINE_DEPOSIT]') ||
    ref.includes('[OFFLINE_DEPOSIT]') ||
    remarks.includes('প্রারম্ভিক জামানত মাইগ্রেশন') ||
    Boolean(
      r.items?.some(
        (it) =>
          it.description?.includes('OPENING_DEPOSIT') ||
          it.description?.includes('প্রারম্ভিক জামানত মাইগ্রেশন')
      )
    )
  )
}

export function isNonCashAccountReceipt(r: {
  payment_method?: string | null
  remarks?: string | null
  transaction_reference?: string | null
  items?: Array<{ description?: string | null }> | null
}): boolean {
  if (isOpeningOrOfflineDepositReceipt(r)) return true
  const remarks = r.remarks || ''
  const ref = r.transaction_reference || ''
  return (
    r.payment_method === 'ADJUSTMENT' ||
    remarks.includes('[DEPOSIT_ADJUSTMENT]') ||
    ref.includes('[DEPOSIT_ADJUSTMENT]') ||
    remarks.includes('জামানত থেকে সমন্বয়') ||
    ref.includes('জামানত থেকে সমন্বয়')
  )
}

export function useReceipts(filters?: ReceiptFilters) {
  const { profile, assignedFlats } = useAuthStore()
  const isManager = profile?.role === 'MANAGER'

  return useQuery({
    queryKey: ['receipts', filters, isManager, profile?.id, assignedFlats],
    queryFn: async (): Promise<ExtendedReceipt[]> => {
      if (!isSupabaseConfigured) {
        let result = getStoredReceipts()
        if (filters?.status === 'VALID') {
          result = result.filter((r) => !r.is_void)
        } else if (filters?.status === 'VOID') {
          result = result.filter((r) => r.is_void)
        }
        if (filters?.boarderId) {
          result = result.filter((r) => r.boarder_id === filters.boarderId)
        }
        if (filters?.paymentMethod && filters.paymentMethod !== 'ALL') {
          result = result.filter((r) => r.payment_method === filters.paymentMethod)
        }
        if (filters?.search?.trim()) {
          result = filterReceiptsBySearch(result, filters.search)
        }

        if (isManager) {
          const resolvedAccIds =
            filters?.assignedAccountIds ??
            getVisibleFinancialAccounts(getStoredFinancialAccounts(), profile).map((a) => a.id)
          const assignedAccSet = new Set(resolvedAccIds)

          result = result.filter((r: any) => {
            const collectorId = r.received_by || r.collected_by
            if (profile?.id && collectorId === profile.id) return true
            if (r.destination_account_id && assignedAccSet.has(r.destination_account_id)) return true
            if (collectorId && profile?.id && collectorId !== profile.id) return false
            return true
          })
        }

        return result
      }

      let query = supabase
        .from('receipts')
        .select(`
          *,
          boarder:boarders (full_name, boarder_code, phone_number),
          destination_account:financial_accounts (account_name),
          receipt_items (
            id,
            head_code,
            head_name,
            amount,
            billing_month,
            description
          ),
          receipt_allocations (
            id,
            allocated_amount,
            charge:boarder_charges (id, charge_type, billing_month, description)
          )
        `)
        .order('created_at', { ascending: false })

      if (filters?.status === 'VALID') {
        query = query.eq('is_void', false)
      } else if (filters?.status === 'VOID') {
        query = query.eq('is_void', true)
      }
      if (filters?.boarderId) {
        query = query.eq('boarder_id', filters.boarderId)
      }
      if (filters?.paymentMethod && filters.paymentMethod !== 'ALL') {
        query = query.eq('payment_method', filters.paymentMethod)
      }

      let { data, error } = await query
      if (error && error.message?.includes('receipt_items')) {
        // Fallback gracefully without receipt_items if relation not present
        let fallbackQuery = supabase
          .from('receipts')
          .select(`
            *,
            boarder:boarders (full_name, boarder_code, phone_number),
            destination_account:financial_accounts (account_name),
            receipt_allocations (
              id,
              allocated_amount,
              charge:boarder_charges (id, charge_type, billing_month, description)
            )
          `)
          .order('created_at', { ascending: false })

        if (filters?.status === 'VALID') {
          fallbackQuery = fallbackQuery.eq('is_void', false)
        } else if (filters?.status === 'VOID') {
          fallbackQuery = fallbackQuery.eq('is_void', true)
        }
        if (filters?.boarderId) {
          fallbackQuery = fallbackQuery.eq('boarder_id', filters.boarderId)
        }
        if (filters?.paymentMethod && filters.paymentMethod !== 'ALL') {
          fallbackQuery = fallbackQuery.eq('payment_method', filters.paymentMethod)
        }

        const res = await fallbackQuery
        data = res.data
        error = res.error
      }

      if (error) {
        console.warn('Failed to fetch receipts from Supabase:', error.message)
        return []
      }

      const rawRows = data || []
      const collectorMap = new Map<string, string>()
      const collectorIds = Array.from(
        new Set(
          rawRows
            .map((r: any) => r.received_by || r.collected_by)
            .filter((id: unknown): id is string => typeof id === 'string' && id.length > 0)
        )
      )
      if (collectorIds.length > 0) {
        try {
          const { data: profs } = await supabase
            .from('profiles')
            .select('id, full_name')
            .in('id', collectorIds)
          profs?.forEach((p: any) => {
            if (p?.id && p?.full_name) {
              collectorMap.set(p.id, p.full_name)
            }
          })
        } catch (profErr) {
          console.warn('Receipt collector profile lookup warning:', profErr)
        }
      }

      let list = rawRows.map((r: any) => {
        let b = r.boarder
        if (Array.isArray(b)) b = b.length > 0 ? b[0] : null
        let acc = r.destination_account
        if (Array.isArray(acc)) acc = acc.length > 0 ? acc[0] : null

        const items = (r.receipt_items || []).map((it: any) => ({
          id: it.id,
          receipt_id: it.receipt_id || r.id,
          head_code: it.head_code,
          head_name: it.head_name || it.head_code,
          amount: Number(it.amount) || 0,
          billing_month: it.billing_month,
          description: it.description,
          charge_id: it.charge_id || null,
          created_at: it.created_at || r.created_at || '',
        }))

        const allocations = (r.receipt_allocations || []).map((ra: any) => {
          let ch = ra.charge
          if (Array.isArray(ch)) ch = ch.length > 0 ? ch[0] : null
          return {
            id: ra.id,
            charge_id: ch?.id,
            charge_type: ch?.charge_type,
            billing_month: ch?.billing_month,
            description: ch?.description,
            amount: Number(ra.allocated_amount) || 0,
          }
        })

        const collectorId = r.received_by || r.collected_by
        const resolvedCollectorName =
          (collectorId ? collectorMap.get(collectorId) : undefined) ||
          r.collector_name ||
          'ম্যানেজার'

        return {
          ...r,
          boarder_name: b?.full_name || r.boarder_name || 'অজানা বর্ডার',
          boarder_code: b?.boarder_code || r.boarder_code || '',
          boarder_phone: b?.phone_number || r.boarder_phone || '',
          collector_name: resolvedCollectorName,
          account_name: acc?.account_name || 'ক্যাশ একাউন্ট',
          items,
          allocations,
        }
      }) as ExtendedReceipt[]

      if (filters?.search?.trim()) {
        list = filterReceiptsBySearch(list, filters.search)
      }

      // Manager-to-Manager Isolation: Manager can see receipts collected by themselves
      // OR receipts deposited directly into their assigned cash drawer account.
      // Receipts collected by another user into some other account stay hidden.
      if (isManager) {
        let resolvedAccIds = filters?.assignedAccountIds
        if (!resolvedAccIds) {
          try {
            const { data: accData } = await supabase
              .from('financial_accounts')
              .select('id, account_name, account_number, account_type, assigned_manager_id, is_active')
              .eq('is_active', true)
            resolvedAccIds = getVisibleFinancialAccounts((accData || []) as FinancialAccount[], profile).map((a) => a.id)
          } catch {
            resolvedAccIds = []
          }
        }
        const assignedAccSet = new Set(resolvedAccIds)

        list = list.filter((r: any) => {
          const collectorId = r.received_by || r.collected_by
          if (profile?.id && collectorId === profile.id) return true
          if (r.destination_account_id && assignedAccSet.has(r.destination_account_id)) return true
          // If another user collected it into a different account, hide it
          if (collectorId && profile?.id && collectorId !== profile.id) return false
          return true
        })
      }

      return list
    },
  })
}

export function useFinancialAccounts() {
  return useQuery({
    queryKey: ['financial-accounts'],
    queryFn: async (): Promise<FinancialAccount[]> => {
      if (!isSupabaseConfigured) {
        return getStoredFinancialAccounts()
      }

      try {
        const { data, error } = await supabase
          .from('financial_accounts')
          .select('*')
          .eq('is_active', true)
          .order('account_type', { ascending: true })

        if (!error && Array.isArray(data) && data.length > 0) {
          return data as FinancialAccount[]
        }

        // Auto-seed default accounts into database if table is empty
        if (!error && (!data || data.length === 0)) {
          const defaultAccounts = [
            {
              account_name: 'মেইন ক্যাশ নিরাপদ ভল্ট (Main Cash)',
              account_type: 'CASH_OWNER',
              account_number: 'CASH-VAULT-01',
              bank_name: 'হোস্টেল মেইন ক্যাশ',
              current_balance: 0,
              is_active: true,
            },
            {
              account_name: 'বিকাশ মার্চেন্ট একাউন্ট (Hostel bKash)',
              account_type: 'MFS',
              account_number: '01712394767',
              bank_name: 'bKash',
              current_balance: 0,
              is_active: true,
            },
            {
              account_name: 'ব্যাংক অপারেটিং একাউন্ট (Hostel Bank)',
              account_type: 'BANK',
              account_number: '205012345678',
              bank_name: 'Islami Bank Bangladesh PLC',
              current_balance: 0,
              is_active: true,
            },
            {
              account_name: 'ম্যানেজার ক্যাশ ড্রয়ার (Manager Cash)',
              account_type: 'CASH_MANAGER',
              account_number: 'DRAWER-01',
              bank_name: 'ম্যানেজার ক্যাশ',
              current_balance: 0,
              is_active: true,
            },
          ]

          const { data: seededData } = await supabase
            .from('financial_accounts')
            .insert(defaultAccounts)
            .select('*')

          if (seededData && seededData.length > 0) {
            return seededData as FinancialAccount[]
          }
        }
      } catch (err) {
        console.warn('financial_accounts query failed, using baseline accounts:', err)
      }

      // Safe baseline fallback so receipt collection is never blocked
      return getStoredFinancialAccounts()
    },
  })
}

export function useUnpaidCharges(boarderId?: string) {
  return useQuery({
    queryKey: ['unpaid-charges', boarderId],
    enabled: Boolean(boarderId),
    queryFn: async (): Promise<BoarderCharge[]> => {
      if (!isSupabaseConfigured) {
        return [
          {
            id: 'ch-3',
            boarder_id: boarderId || 'b-102',
            charge_type: 'RENT',
            billing_month: '2026-10-01',
            amount: 4200,
            paid_amount: 0,
            due_amount: 4200,
            status: 'UNPAID',
            due_date: '2026-10-10',
            description: 'অক্টোবর ২০২৬ মাসিক সিট ভাড়া',
            created_at: '2026-10-01T00:00:00Z',
            updated_at: '2026-10-01T00:00:00Z',
          },
        ]
      }

      const { data, error } = await supabase
        .from('boarder_charges')
        .select('*')
        .eq('boarder_id', boarderId!)
        .in('status', ['UNPAID', 'PARTIALLY_PAID'])
        .order('due_date', { ascending: true })

      if (error) {
        console.warn('unpaid charges fetch failed:', error.message)
        return []
      }
      return (data || []) as BoarderCharge[]
    },
  })
}

export function useBoarderAllCharges(boarderId?: string) {
  return useQuery({
    queryKey: ['boarder-all-charges-modal', boarderId],
    enabled: Boolean(boarderId),
    queryFn: async (): Promise<BoarderCharge[]> => {
      if (!isSupabaseConfigured) {
        return []
      }

      const { data, error } = await supabase
        .from('boarder_charges')
        .select('*')
        .eq('boarder_id', boarderId!)
        .neq('status', 'VOID')
        .order('created_at', { ascending: true })

      if (error) {
        console.warn('boarder all charges fetch failed:', error.message)
        return []
      }
      return (data || []) as BoarderCharge[]
    },
  })
}

// ==============================================================================
// Mutations
// ==============================================================================

export interface UnifiedCollectionItem {
  head_code: string
  head_name: string
  amount: number
  billing_month?: string
  description?: string
}

export interface RecordReceiptParams {
  boarderId: string
  destinationAccountId: string
  paymentMethod: PaymentMethod
  amount?: number
  collectionDate?: string
  reference?: string
  remarks?: string
  items?: UnifiedCollectionItem[]
  allocations?: {
    charge_id: string
    amount: number
  }[]
}

export function useRecordReceiptMutation() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (params: RecordReceiptParams) => {
      const items = params.items && params.items.length > 0 ? params.items : [
        {
          head_code: 'SEAT_RENT',
          head_name: 'সিট ভাড়া',
          amount: params.amount || 0,
          billing_month: new Date().toISOString().slice(0, 7) + '-01',
          description: params.remarks || 'নিয়মিত ভাড়া',
        }
      ]
      const totalAmount = params.amount || items.reduce((sum, i) => sum + (Number(i.amount) || 0), 0)

      if (totalAmount <= 0) {
        throw new Error('মোট আদায়ের পরিমাণ অবশ্যই ০ টাকার বেশি হতে হবে।')
      }

      if (!isSupabaseConfigured) {
        const receiptNo = `RCT-${Math.floor(100000 + Math.random() * 900000)}`
        const allBoarders = getStoredBoarders()
        const b = allBoarders.find((item: any) => item.id === params.boarderId) || INITIAL_MOCK_BOARDERS.find((item: any) => item.id === params.boarderId)
        const bName = b?.full_name || 'বোর্ডার'
        const bCode = b?.boarder_code || 'BDR-2026-XXX'
        const bPhone = b?.phone_number || ''

        const newReceipt: ExtendedReceipt = {
          id: `rc-${Date.now()}`,
          receipt_number: receiptNo,
          boarder_id: params.boarderId,
          boarder_name: bName,
          boarder_code: bCode,
          boarder_phone: bPhone,
          received_by: 'mgr-current',
          collector_name: 'দায়িত্বপ্রাপ্ত ম্যানেজার',
          destination_account_id: params.destinationAccountId,
          account_name: 'ক্যাশ অ্যাকাউন্ট',
          amount: totalAmount,
          payment_method: params.paymentMethod,
          transaction_reference: params.reference,
          receipt_date: params.collectionDate || new Date().toISOString(),
          is_void: false,
          remarks: params.remarks,
          created_at: new Date().toISOString(),
          allocations: (params.allocations || []).map((a) => ({
            charge_id: a.charge_id,
            charge_type: 'RENT',
            billing_month: new Date().toISOString().slice(0, 7) + '-01',
            description: 'সিট ভাড়া',
            amount: a.amount,
          })),
        }
        MOCK_RECEIPTS = [newReceipt, ...getStoredReceipts()]
        saveStoredReceipts(MOCK_RECEIPTS)
        return {
          success: true,
          receipt_id: newReceipt.id,
          receipt_number: newReceipt.receipt_number,
          receipt: newReceipt,
        }
      }

      const isAdjustment =
        params.paymentMethod === 'ADJUSTMENT' ||
        params.remarks?.includes('[DEPOSIT_ADJUSTMENT]') ||
        params.reference?.includes('[DEPOSIT_ADJUSTMENT]')

      // If adjusting from Security Deposit, do NOT credit cash drawer or financial accounts
      if (isAdjustment) {
        try {
          const authUser = (await supabase.auth.getUser()).data.user
          const receiptNo = `RCT-${new Date().getFullYear().toString().slice(-2)}${String(Date.now()).slice(-6)}`

          const { data: recData, error: recError } = await supabase
            .from('receipts')
            .insert({
              receipt_number: receiptNo,
              boarder_id: params.boarderId,
              received_by: authUser?.id || (await supabase.from('profiles').select('id').limit(1)).data?.[0]?.id,
              destination_account_id: params.destinationAccountId,
              amount: totalAmount,
              payment_method: 'CASH', // Safe fallback for Postgres enum
              transaction_reference: params.reference || '[DEPOSIT_ADJUSTMENT]',
              receipt_date: params.collectionDate || new Date().toISOString(),
              remarks: params.remarks || '[DEPOSIT_ADJUSTMENT] জামানত থেকে সমন্বয়',
              is_void: false,
            })
            .select()
            .single()

          if (!recError && recData) {
            // Insert receipt items if table exists
            try {
              const itemRows = items.map((i) => ({
                receipt_id: recData.id,
                head_code: i.head_code,
                head_name: i.head_name,
                amount: i.amount,
                billing_month: i.billing_month,
                description: i.description,
              }))
              await supabase.from('receipt_items').insert(itemRows)
            } catch (itemErr) {
              console.warn('receipt_items insertion skipped:', itemErr)
            }

            return {
              success: true,
              receipt_id: recData.id,
              receipt_number: recData.receipt_number,
              receipt: recData,
            }
          }
        } catch (directInsertErr) {
          console.warn('Direct adjustment receipt insert failed, falling back to RPC:', directInsertErr)
        }
      }

      // Try unified multi-head collection RPC first
      try {
        const { data, error } = await supabase.rpc('fn_record_unified_collection', {
          p_boarder_id: params.boarderId,
          p_destination_account_id: params.destinationAccountId,
          p_payment_method: params.paymentMethod,
          p_items: items,
          p_collection_date: params.collectionDate || new Date().toISOString(),
          p_reference: params.reference || null,
          p_remarks: params.remarks || null,
        })

        if (!error && data) return data
      } catch (err) {
        console.warn('fn_record_unified_collection not yet available, falling back to fn_record_receipt:', err)
      }

      // Fallback to fn_record_receipt
      const { data, error } = await supabase.rpc('fn_record_receipt', {
        p_boarder_id: params.boarderId,
        p_amount: totalAmount,
        p_payment_method: params.paymentMethod,
        p_destination_account_id: params.destinationAccountId,
        p_reference: params.reference || null,
        p_allocations: params.allocations || [],
        p_remarks: params.remarks || null,
      })

      if (error) throw new Error(error.message || 'মানি রিসিপ্ট সংগ্রহে ব্যর্থ হয়েছে।')
      return data
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['receipts'] })
      queryClient.invalidateQueries({ queryKey: ['boarder-dues'] })
      queryClient.invalidateQueries({ queryKey: ['boarder-charges'] })
      queryClient.invalidateQueries({ queryKey: ['unpaid-charges'] })
      queryClient.invalidateQueries({ queryKey: ['financial-accounts'] })
      queryClient.invalidateQueries({ queryKey: ['live-account-balance-map'] })
      queryClient.invalidateQueries({ queryKey: ['owner-executive-dashboard'] })
      queryClient.invalidateQueries({ queryKey: ['cash-sessions'] })
      queryClient.invalidateQueries({ queryKey: ['boarder'] })
      queryClient.invalidateQueries({ queryKey: ['boarders'] })
      queryClient.invalidateQueries({ queryKey: ['boarder-receipts'] })
      queryClient.invalidateQueries({ queryKey: ['boarder-all-charges-modal'] })
      queryClient.invalidateQueries({ queryKey: ['boarder-deposit-settlement'] })
      queryClient.invalidateQueries({ queryKey: ['boarder-dues-for-cancellation'] })
    },
  })
}

export interface VoidReceiptParams {
  receiptId: string
  reason: string
}

export function useVoidReceiptMutation() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (params: VoidReceiptParams) => {
      if (!isSupabaseConfigured) {
        MOCK_RECEIPTS = MOCK_RECEIPTS.map((r) =>
          r.id === params.receiptId
            ? {
              ...r,
              is_void: true,
              void_reason: params.reason,
              void_at: new Date().toISOString(),
            }
            : r
        )
        return { success: true, message: 'রিসিপ্ট সফলভাবে বাতিল করা হয়েছে।' }
      }

      const { data, error } = await supabase.rpc('fn_void_receipt', {
        p_receipt_id: params.receiptId,
        p_void_reason: params.reason,
      })

      if (error) throw new Error(error.message || 'রিসিপ্ট বাতিল করতে ব্যর্থ হয়েছে।')
      return data
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['receipts'] })
      queryClient.invalidateQueries({ queryKey: ['boarder-dues'] })
      queryClient.invalidateQueries({ queryKey: ['boarder-charges'] })
      queryClient.invalidateQueries({ queryKey: ['unpaid-charges'] })
      queryClient.invalidateQueries({ queryKey: ['financial-accounts'] })
      queryClient.invalidateQueries({ queryKey: ['live-account-balance-map'] })
      queryClient.invalidateQueries({ queryKey: ['owner-executive-dashboard'] })
      queryClient.invalidateQueries({ queryKey: ['cash-sessions'] })
      queryClient.invalidateQueries({ queryKey: ['boarder'] })
      queryClient.invalidateQueries({ queryKey: ['boarders'] })
      queryClient.invalidateQueries({ queryKey: ['boarder-receipts'] })
      queryClient.invalidateQueries({ queryKey: ['boarder-all-charges-modal'] })
      queryClient.invalidateQueries({ queryKey: ['boarder-deposit-settlement'] })
      queryClient.invalidateQueries({ queryKey: ['boarder-dues-for-cancellation'] })
    },
  })
}

export interface SuperAdminUpdateReceiptItem {
  head_code: string
  head_name: string
  amount: number
  billing_month?: string | null
  description?: string | null
}

export interface SuperAdminUpdateReceiptInput {
  receiptId: string
  amount: number
  paymentMethod: PaymentMethod
  destinationAccountId: string
  receiptDate: string
  transactionReference?: string | null
  remarks?: string | null
  items?: SuperAdminUpdateReceiptItem[] | null
}

export function validateSuperAdminReceiptUpdate(input: SuperAdminUpdateReceiptInput): void {
  if (!input.receiptId) throw new Error('রিসিপ্ট আইডি পাওয়া যায়নি।')
  if (!Number.isFinite(input.amount) || input.amount <= 0) {
    throw new Error('রিসিপ্টের টাকার পরিমাণ অবশ্যই ০ টাকার বেশি হতে হবে।')
  }
  if (!input.destinationAccountId) throw new Error('জমার অ্যাকাউন্ট নির্বাচন করুন।')
  if (!input.receiptDate) throw new Error('রিসিপ্টের তারিখ নির্বাচন করুন।')
  if (input.items && input.items.length > 0) {
    const itemsSum = Math.round(input.items.reduce((s, it) => s + Number(it.amount || 0), 0) * 100) / 100
    if (Math.abs(itemsSum - input.amount) > 0.01) {
      throw new Error('রিসিপ্টের আইটেমগুলোর যোগফল এবং মোট টাকার পরিমাণ সমান হতে হবে।')
    }
  }
}

export function useSuperAdminUpdateReceiptMutation() {
  const queryClient = useQueryClient()
  const { profile } = useAuthStore()

  return useMutation({
    mutationFn: async (input: SuperAdminUpdateReceiptInput) => {
      if (profile?.role !== 'SUPER_ADMIN') {
        throw new Error('অনুমতি নেই: শুধুমাত্র সুপার অ্যাডমিন মানি রিসিপ্ট সংশোধন করতে পারবেন।')
      }
      validateSuperAdminReceiptUpdate(input)

      if (!isSupabaseConfigured) {
        MOCK_RECEIPTS = getStoredReceipts().map((r) =>
          r.id === input.receiptId
            ? {
                ...r,
                amount: input.amount,
                payment_method: input.paymentMethod,
                destination_account_id: input.destinationAccountId,
                receipt_date: input.receiptDate,
                transaction_reference: input.transactionReference || undefined,
                remarks: input.remarks || undefined,
              }
            : r
        )
        saveStoredReceipts(MOCK_RECEIPTS)
        return { success: true }
      }

      const { data, error } = await supabase.rpc('fn_super_admin_update_receipt', {
        p_receipt_id: input.receiptId,
        p_amount: input.amount,
        p_payment_method: input.paymentMethod,
        p_destination_account_id: input.destinationAccountId,
        p_receipt_date: input.receiptDate,
        p_transaction_reference: input.transactionReference?.trim() || null,
        p_remarks: input.remarks?.trim() || null,
        p_items: input.items && input.items.length > 0 ? input.items : null,
      })

      if (error) {
        if (error.message?.includes('Could not find the function') || error.message?.includes('schema cache')) {
          throw new Error('ডাটাবেজে রিসিপ্ট সংশোধন ফাংশন (fn_super_admin_update_receipt) এখনও প্রয়োগ করা হয়নি।')
        }
        throw new Error(error.message || 'মানি রিসিপ্ট সংশোধন করতে ব্যর্থ হয়েছে।')
      }
      return data
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['receipts'] })
      queryClient.invalidateQueries({ queryKey: ['boarder-dues'] })
      queryClient.invalidateQueries({ queryKey: ['boarder-charges'] })
      queryClient.invalidateQueries({ queryKey: ['unpaid-charges'] })
      queryClient.invalidateQueries({ queryKey: ['boarders'] })
      queryClient.invalidateQueries({ queryKey: ['boarder'] })
      queryClient.invalidateQueries({ queryKey: ['financial-accounts'] })
      queryClient.invalidateQueries({ queryKey: ['live-account-balance-map'] })
      queryClient.invalidateQueries({ queryKey: ['owner-dashboard'] })
      queryClient.invalidateQueries({ queryKey: ['owner-executive-dashboard'] })
      queryClient.invalidateQueries({ queryKey: ['cash-sessions'] })
      queryClient.invalidateQueries({ queryKey: ['boarder'] })
      queryClient.invalidateQueries({ queryKey: ['boarders'] })
      queryClient.invalidateQueries({ queryKey: ['boarder-receipts'] })
      queryClient.invalidateQueries({ queryKey: ['boarder-all-charges-modal'] })
      queryClient.invalidateQueries({ queryKey: ['boarder-deposit-settlement'] })
      queryClient.invalidateQueries({ queryKey: ['boarder-dues-for-cancellation'] })
    },
  })
}

