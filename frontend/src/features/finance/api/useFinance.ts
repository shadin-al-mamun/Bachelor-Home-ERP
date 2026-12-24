import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { supabase, isSupabaseConfigured } from '@/lib/supabaseClient'
import type {
  Income,
  IncomeCategory,
  AccountTransfer,
  AccountWithdrawal,
  ApprovalStatus,
} from '@/types/database'
import { useAuthStore } from '@/app/store/useAuthStore'
import { getHostelDisplayName } from '@/app/store/useBrandingStore'
import {
  MOCK_ACCOUNTS,
  MOCK_FLATS,
  isUUID,
  generateUUID,
} from '@/features/expenses/api/useExpenses'
import {
  getStoredFinancialAccounts,
  saveStoredFinancialAccounts,
} from '@/features/billing/api/useReceipts'

// ==============================================================================
// Types & Interfaces
// ==============================================================================

export interface ExtendedIncome extends Income {
  category_name: string
  destination_account_name: string
  receiver_name: string
  flat_name?: string
  flat_code?: string
  building_name?: string
}

export interface ExtendedAccountTransfer extends AccountTransfer {
  from_account_name: string
  to_account_name: string
  creator_name: string
  status: ApprovalStatus
  reviewer_name?: string | null
}

export interface ExtendedAccountWithdrawal extends AccountWithdrawal {
  source_account_name: string
  actor_name: string
  void_user_name?: string | null
}

export interface WithdrawalFilters {
  searchQuery?: string
  sourceAccountId?: string
  includeVoid?: boolean
}

export interface RecordWithdrawalInput {
  sourceAccountId: string
  amount: number
  withdrawalDate?: string
  paymentMethod?: 'CASH' | 'BANK_TRANSFER' | 'MFS'
  recipientName?: string | null
  reference?: string | null
  reason: string
}

export interface VoidWithdrawalInput {
  withdrawalId: string
  voidReason?: string
}

export interface IncomeFilters {
  searchQuery?: string
  categoryId?: string
  accountId?: string
  flatId?: string
  dateRange?: 'ALL' | 'TODAY' | 'THIS_MONTH' | 'LAST_MONTH'
}

export interface TransferFilters {
  searchQuery?: string
  fromAccountId?: string
  toAccountId?: string
  status?: ApprovalStatus | 'ALL'
  dateRange?: 'ALL' | 'TODAY' | 'THIS_MONTH' | 'LAST_MONTH'
}

export interface RecordIncomeInput {
  categoryId: string
  amount: number
  destinationAccountId: string
  buildingId?: string | null
  flatId?: string | null
  incomeDate: string
  description: string
}

export interface RecordTransferInput {
  fromAccountId: string
  toAccountId: string
  amount: number
  transferDate?: string
  reference?: string | null
  remarks?: string | null
}

// ==============================================================================
// Mock Data Baseline (Realistic Non-Rent Revenue & Cash Movements)
// ==============================================================================

export const INCOME_CATEGORY_UUIDS = {
  GUEST_STAY_FEE: 'b2222222-2222-4222-8222-222222222201',
  SCRAP_SALE: 'b2222222-2222-4222-8222-222222222202',
  HALL_SPACE_USAGE: 'b2222222-2222-4222-8222-222222222203',
  WIFI_EXTRA_DEVICE_FEE: 'b2222222-2222-4222-8222-222222222204',
  FRIDGE_APPLIANCE_FEE: 'b2222222-2222-4222-8222-222222222205',
  LATE_PAYMENT_FINE: 'b2222222-2222-4222-8222-222222222206',
  MISCELLANEOUS: 'b2222222-2222-4222-8222-222222222207',
} as const

export const LEGACY_INCOME_MAP: Record<string, string> = {
  'inc-cat-1': INCOME_CATEGORY_UUIDS.GUEST_STAY_FEE,
  'inc-cat-2': INCOME_CATEGORY_UUIDS.SCRAP_SALE,
  'inc-cat-3': INCOME_CATEGORY_UUIDS.HALL_SPACE_USAGE,
  'inc-cat-4': INCOME_CATEGORY_UUIDS.WIFI_EXTRA_DEVICE_FEE,
  'inc-cat-5': INCOME_CATEGORY_UUIDS.FRIDGE_APPLIANCE_FEE,
  'inc-cat-6': INCOME_CATEGORY_UUIDS.LATE_PAYMENT_FINE,
  'inc-cat-7': INCOME_CATEGORY_UUIDS.MISCELLANEOUS,
}

export function toValidIncomeUUID(id: string): string {
  if (LEGACY_INCOME_MAP[id]) return LEGACY_INCOME_MAP[id]
  if (isUUID(id)) return id
  return INCOME_CATEGORY_UUIDS.MISCELLANEOUS
}

export const DEFAULT_INCOME_CATEGORIES: IncomeCategory[] = [
  { id: INCOME_CATEGORY_UUIDS.GUEST_STAY_FEE, name: 'Guest Stay Fee', description: 'মেহমান/অতিথিদের দৈনিক থাকার ফি', is_active: true, created_at: '2026-01-01T00:00:00Z' },
  { id: INCOME_CATEGORY_UUIDS.SCRAP_SALE, name: 'Scrap Sale', description: 'পুরাতন কার্টন, খবরের কাগজ ও লোহালক্কড় বিক্রয়লব্ধ আয়', is_active: true, created_at: '2026-01-01T00:00:00Z' },
  { id: INCOME_CATEGORY_UUIDS.HALL_SPACE_USAGE, name: 'Hall & Space Usage', description: 'কমন স্পেস বা রিডিং রুম বিশেষ ইভেন্ট বুকিং ফি', is_active: true, created_at: '2026-01-01T00:00:00Z' },
  { id: INCOME_CATEGORY_UUIDS.WIFI_EXTRA_DEVICE_FEE, name: 'WiFi Extra Device Fee', description: 'বর্ডারদের অতিরিক্ত ল্যাপটপ/ডিভাইস সংযোগ চার্জ', is_active: true, created_at: '2026-01-01T00:00:00Z' },
  { id: INCOME_CATEGORY_UUIDS.FRIDGE_APPLIANCE_FEE, name: 'Fridge & Appliance Fee', description: 'ব্যক্তিগত অতিরিক্ত হিটার/ফ্রিজ ব্যবহারের বিশেষ চার্জ', is_active: true, created_at: '2026-01-01T00:00:00Z' },
  { id: INCOME_CATEGORY_UUIDS.LATE_PAYMENT_FINE, name: 'Late Payment Fine', description: 'মাসিক ভাড়া নির্ধারিত সময়ের পরে জমার বিলম্ব জরিমানা', is_active: true, created_at: '2026-01-01T00:00:00Z' },
  { id: INCOME_CATEGORY_UUIDS.MISCELLANEOUS, name: 'Miscellaneous', description: 'অন্যান্য আনুষঙ্গিক রাজস্ব ও নন-রেন্ট প্রাপ্তি', is_active: true, created_at: '2026-01-01T00:00:00Z' },
]

export const MOCK_INCOME_CATEGORIES = DEFAULT_INCOME_CATEGORIES

const INCOME_CATEGORIES_STORAGE_KEY = 'erp_custom_income_categories'

export function getStoredIncomeCategories(): IncomeCategory[] {
  let customCategories: IncomeCategory[] = []
  try {
    const raw = typeof window !== 'undefined' ? localStorage.getItem(INCOME_CATEGORIES_STORAGE_KEY) : null
    if (raw) {
      const parsed = JSON.parse(raw)
      if (Array.isArray(parsed)) {
        customCategories = parsed
          .filter((c: any) => c && c.name && !LEGACY_INCOME_MAP[c.id])
          .map((c: any) => ({
            ...c,
            id: isUUID(c.id) ? c.id : generateUUID(),
          }))
      }
    }
  } catch (err) {
    console.warn('Failed to parse custom income categories:', err)
  }

  const existingNames = new Set(DEFAULT_INCOME_CATEGORIES.map((c) => c.name.toLowerCase()))
  const validCustom = customCategories.filter(
    (c) => c && c.name && !existingNames.has(c.name.toLowerCase())
  )

  return [...DEFAULT_INCOME_CATEGORIES, ...validCustom]
}

export function saveStoredIncomeCategory(category: IncomeCategory) {
  try {
    const validCategory: IncomeCategory = {
      ...category,
      id: isUUID(category.id) ? category.id : generateUUID(),
    }
    const raw = typeof window !== 'undefined' ? localStorage.getItem(INCOME_CATEGORIES_STORAGE_KEY) : null
    const existing: IncomeCategory[] = raw ? JSON.parse(raw) : []
    const updated = [
      ...existing.filter(
        (c) => c.id !== validCategory.id && c.name.toLowerCase() !== validCategory.name.toLowerCase()
      ),
      validCategory,
    ]
    localStorage.setItem(INCOME_CATEGORIES_STORAGE_KEY, JSON.stringify(updated))
  } catch (err) {
    console.error('Failed to save income category to localStorage:', err)
  }
}

let MOCK_INCOMES: ExtendedIncome[] = []

let MOCK_TRANSFERS: ExtendedAccountTransfer[] = []

let MOCK_WITHDRAWALS: ExtendedAccountWithdrawal[] = []


// ==============================================================================
// React Query Hooks
// ==============================================================================

export function useIncomes(filters?: IncomeFilters) {
  return useQuery({
    queryKey: ['incomes', filters],
    queryFn: async (): Promise<ExtendedIncome[]> => {
      if (!isSupabaseConfigured) {
        let list = [...MOCK_INCOMES]

        if (filters?.categoryId && filters.categoryId !== 'ALL') {
          list = list.filter((i) => i.category_id === filters.categoryId)
        }

        if (filters?.accountId && filters.accountId !== 'ALL') {
          list = list.filter((i) => i.destination_account_id === filters.accountId)
        }

        if (filters?.flatId) {
          if (filters.flatId === 'GENERAL') {
            list = list.filter((i) => !i.flat_id)
          } else if (filters.flatId !== 'ALL') {
            list = list.filter((i) => i.flat_id === filters.flatId)
          }
        }

        if (filters?.searchQuery && filters.searchQuery.trim() !== '') {
          const q = filters.searchQuery.toLowerCase()
          list = list.filter(
            (i) =>
              i.income_voucher_no.toLowerCase().includes(q) ||
              i.description.toLowerCase().includes(q) ||
              i.category_name.toLowerCase().includes(q) ||
              i.receiver_name.toLowerCase().includes(q)
          )
        }

        if (filters?.dateRange === 'TODAY') {
          const today = new Date().toISOString().slice(0, 10)
          list = list.filter((i) => i.income_date === today)
        } else if (filters?.dateRange === 'THIS_MONTH') {
          const monthPrefix = new Date().toISOString().slice(0, 7)
          list = list.filter((i) => i.income_date.startsWith(monthPrefix))
        }

        return list.sort(
          (a, b) => new Date(b.income_date).getTime() - new Date(a.income_date).getTime()
        )
      }

      let data: any[] = []
      let joinedSuccess = false

      // 1. Try querying with foreign table joins
      try {
        let joinedQuery = supabase
          .from('incomes')
          .select(`
            *,
            category:income_categories(id, name),
            destination_account:financial_accounts(id, account_name),
            flat:flats(id, flat_code, name),
            building:buildings(id, name),
            receiver:profiles!incomes_received_by_fkey(full_name)
          `)
          .order('income_date', { ascending: false })

        if (filters?.categoryId && filters.categoryId !== 'ALL') {
          joinedQuery = joinedQuery.eq('category_id', filters.categoryId)
        }

        if (filters?.accountId && filters.accountId !== 'ALL') {
          joinedQuery = joinedQuery.eq('destination_account_id', filters.accountId)
        }

        if (filters?.flatId) {
          if (filters.flatId === 'GENERAL') {
            joinedQuery = joinedQuery.is('flat_id', null)
          } else if (filters.flatId !== 'ALL') {
            joinedQuery = joinedQuery.eq('flat_id', filters.flatId)
          }
        }

        if (filters?.searchQuery && filters.searchQuery.trim() !== '') {
          joinedQuery = joinedQuery.or(
            `income_voucher_no.ilike.%${filters.searchQuery}%,description.ilike.%${filters.searchQuery}%`
          )
        }

        const res = await joinedQuery
        if (!res.error && res.data) {
          data = res.data
          joinedSuccess = true
        } else if (res.error) {
          console.warn('Joined incomes query error, falling back to base select:', res.error)
        }
      } catch (err) {
        console.warn('Joined incomes query threw, using fallback:', err)
      }

      // 2. High-resilience fallback: simple select '*' if joined query failed
      if (!joinedSuccess) {
        let fallbackQuery = supabase
          .from('incomes')
          .select('*')
          .order('income_date', { ascending: false })

        if (filters?.categoryId && filters.categoryId !== 'ALL') {
          fallbackQuery = fallbackQuery.eq('category_id', filters.categoryId)
        }

        if (filters?.accountId && filters.accountId !== 'ALL') {
          fallbackQuery = fallbackQuery.eq('destination_account_id', filters.accountId)
        }

        if (filters?.flatId) {
          if (filters.flatId === 'GENERAL') {
            fallbackQuery = fallbackQuery.is('flat_id', null)
          } else if (filters.flatId !== 'ALL') {
            fallbackQuery = fallbackQuery.eq('flat_id', filters.flatId)
          }
        }

        if (filters?.searchQuery && filters.searchQuery.trim() !== '') {
          fallbackQuery = fallbackQuery.or(
            `income_voucher_no.ilike.%${filters.searchQuery}%,description.ilike.%${filters.searchQuery}%`
          )
        }

        const fallbackRes = await fallbackQuery
        if (fallbackRes.error) {
          console.error('Fallback incomes query failed:', fallbackRes.error)
          throw new Error(fallbackRes.error.message)
        }
        data = fallbackRes.data || []
      }

      // 3. Hydrate missing lookup metadata
      const categoryMap = new Map<string, string>()
      const accountMap = new Map<string, string>()
      const flatMap = new Map<string, { name: string; code: string }>()
      const profileMap = new Map<string, string>()

      const needsCat = data.some((r) => (!r.category || (Array.isArray(r.category) && !r.category[0])) && r.category_id)
      const needsAcc = data.some((r) => (!r.destination_account || (Array.isArray(r.destination_account) && !r.destination_account[0])) && r.destination_account_id)
      const needsFlat = data.some((r) => (!r.flat || (Array.isArray(r.flat) && !r.flat[0])) && r.flat_id)
      const needsReceiver = data.some((r) => (!r.receiver || (Array.isArray(r.receiver) && !r.receiver[0])) && r.received_by)

      if (needsCat || needsAcc || needsFlat || needsReceiver) {
        try {
          const [catsRes, accsRes, flatsRes, profsRes] = await Promise.all([
            needsCat ? supabase.from('income_categories').select('id, name') : Promise.resolve({ data: [] }),
            needsAcc ? supabase.from('financial_accounts').select('id, account_name') : Promise.resolve({ data: [] }),
            needsFlat ? supabase.from('flats').select('id, name, flat_code') : Promise.resolve({ data: [] }),
            needsReceiver ? supabase.from('profiles').select('id, full_name') : Promise.resolve({ data: [] }),
          ])
          catsRes.data?.forEach((c: any) => categoryMap.set(c.id, c.name))
          accsRes.data?.forEach((a: any) => accountMap.set(a.id, a.account_name))
          flatsRes.data?.forEach((f: any) => flatMap.set(f.id, { name: f.name, code: f.flat_code }))
          profsRes.data?.forEach((p: any) => profileMap.set(p.id, p.full_name))
        } catch (lookupErr) {
          console.warn('Incomes metadata lookup warning:', lookupErr)
        }
      }

      let list = data.map((row: any) => {
        const cat = Array.isArray(row.category) ? row.category[0] : row.category
        const acc = Array.isArray(row.destination_account) ? row.destination_account[0] : row.destination_account
        const fl = Array.isArray(row.flat) ? row.flat[0] : row.flat
        const bld = Array.isArray(row.building) ? row.building[0] : row.building
        const rec = Array.isArray(row.receiver) ? row.receiver[0] : row.receiver

        return {
          ...row,
          category_name: cat?.name || categoryMap.get(row.category_id) || 'নন-রেন্ট আয়',
          destination_account_name: acc?.account_name || accountMap.get(row.destination_account_id) || 'একাউন্ট',
          receiver_name: rec?.full_name || profileMap.get(row.received_by) || 'ম্যানেজার',
          flat_name: fl?.name || flatMap.get(row.flat_id)?.name,
          flat_code: fl?.flat_code || flatMap.get(row.flat_id)?.code,
          building_name: bld?.name,
        }
      })

      // 4. Date Range Filter
      if (filters?.dateRange === 'TODAY') {
        const today = new Date().toISOString().slice(0, 10)
        list = list.filter((i) => i.income_date === today)
      } else if (filters?.dateRange === 'THIS_MONTH') {
        const monthPrefix = new Date().toISOString().slice(0, 7)
        list = list.filter((i) => i.income_date && i.income_date.startsWith(monthPrefix))
      }

      return list
    },
  })
}

export function useIncomeCategories() {
  return useQuery({
    queryKey: ['income-categories'],
    queryFn: async (): Promise<IncomeCategory[]> => {
      if (!isSupabaseConfigured) {
        return getStoredIncomeCategories()
      }

      try {
        const { data, error } = await supabase
          .from('income_categories')
          .select('*')
          .eq('is_active', true)
          .order('name')

        if (!error && data && data.length > 0) {
          const stored = getStoredIncomeCategories()
          const dbNames = new Set(data.map((d: any) => d.name.toLowerCase()))
          const extra = stored.filter((s) => !dbNames.has(s.name.toLowerCase()))
          return [...(data as IncomeCategory[]), ...extra]
        }
      } catch (err) {
        console.warn('Income categories fetch error, falling back:', err)
      }

      return getStoredIncomeCategories()
    },
  })
}

export function useAccountTransfers(
  filters?: TransferFilters,
  options?: { enabled?: boolean }
) {
  return useQuery({
    queryKey: ['account-transfers', filters],
    enabled: options?.enabled ?? true,
    queryFn: async (): Promise<ExtendedAccountTransfer[]> => {
      if (!isSupabaseConfigured) {
        let list = [...MOCK_TRANSFERS]

        if (filters?.fromAccountId && filters.fromAccountId !== 'ALL') {
          list = list.filter((t) => t.from_account_id === filters.fromAccountId)
        }

        if (filters?.toAccountId && filters.toAccountId !== 'ALL') {
          list = list.filter((t) => t.to_account_id === filters.toAccountId)
        }

        if (filters?.status && filters.status !== 'ALL') {
          list = list.filter((t) => (t.status || 'APPROVED') === filters.status)
        }

        if (filters?.searchQuery && filters.searchQuery.trim() !== '') {
          const q = filters.searchQuery.toLowerCase()
          list = list.filter(
            (t) =>
              t.transfer_number.toLowerCase().includes(q) ||
              (t.reference && t.reference.toLowerCase().includes(q)) ||
              (t.remarks && t.remarks.toLowerCase().includes(q)) ||
              t.from_account_name.toLowerCase().includes(q) ||
              t.to_account_name.toLowerCase().includes(q) ||
              t.creator_name.toLowerCase().includes(q)
          )
        }

        if (filters?.dateRange === 'THIS_MONTH') {
          const monthPrefix = new Date().toISOString().slice(0, 7)
          list = list.filter((t) => t.transfer_date.startsWith(monthPrefix))
        }

        return list.sort(
          (a, b) => new Date(b.transfer_date).getTime() - new Date(a.transfer_date).getTime()
        )
      }

      let query = supabase
        .from('account_transfers')
        .select(`
          *,
          from_account:from_account_id ( id, account_name ),
          to_account:to_account_id ( id, account_name ),
          creator:created_by ( full_name ),
          reviewer:reviewed_by ( full_name )
        `)
        .order('transfer_date', { ascending: false })

      if (filters?.fromAccountId && filters.fromAccountId !== 'ALL') {
        query = query.eq('from_account_id', filters.fromAccountId)
      }

      if (filters?.toAccountId && filters.toAccountId !== 'ALL') {
        query = query.eq('to_account_id', filters.toAccountId)
      }

      if (filters?.status && filters.status !== 'ALL') {
        query = query.eq('status', filters.status)
      }

      if (filters?.searchQuery && filters.searchQuery.trim() !== '') {
        query = query.or(
          `transfer_number.ilike.%${filters.searchQuery}%,reference.ilike.%${filters.searchQuery}%,remarks.ilike.%${filters.searchQuery}%`
        )
      }

      const { data, error } = await query
      if (error) {
        console.error('Error fetching account transfers:', error)
        throw new Error(error.message)
      }

      return (data || []).map((row: any) => ({
        ...row,
        status: (row.status as ApprovalStatus) || 'APPROVED',
        from_account_name: row.from_account?.account_name || 'উৎস একাউন্ট',
        to_account_name: row.to_account?.account_name || 'গন্তব্য একাউন্ট',
        creator_name: row.creator?.full_name || 'ম্যানেজার',
        reviewer_name: row.reviewer?.full_name || null,
      }))
    },
  })
}

// ==============================================================================
// Mutations
// ==============================================================================

export function useRecordIncomeMutation() {
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: async (input: RecordIncomeInput) => {
      if (!isSupabaseConfigured) {
        const voucherNo = `INC-${Math.floor(2000 + MOCK_INCOMES.length + 1).toString().padStart(6, '0')}`
        const categories = getStoredIncomeCategories()
        const cat = categories.find((c) => c.id === input.categoryId)
        const acc = MOCK_ACCOUNTS.find((a) => a.id === input.destinationAccountId)
        const flat = MOCK_FLATS.find((f) => f.id === input.flatId)

        const newIncome: ExtendedIncome = {
          id: `inc-${Date.now()}`,
          income_voucher_no: voucherNo,
          category_id: input.categoryId,
          category_name: cat?.name || 'নন-রেন্ট আয়',
          amount: input.amount,
          destination_account_id: input.destinationAccountId,
          destination_account_name: acc?.account_name || 'জমা একাউন্ট',
          building_id: input.buildingId || flat?.building_id || null,
          building_name: getHostelDisplayName(flat?.building?.name),
          flat_id: input.flatId || null,
          flat_name: flat?.name,
          flat_code: flat?.flat_code,
          income_date: input.incomeDate,
          description: input.description,
          received_by: 'usr-mgr1',
          receiver_name: 'দায়িত্বপ্রাপ্ত ম্যানেজার',
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        }

        // Add to mock account balance
        if (acc) {
          acc.current_balance += input.amount
        }

        MOCK_INCOMES = [newIncome, ...MOCK_INCOMES]

        return {
          success: true,
          income: newIncome,
          income_voucher_no: voucherNo,
        }
      }

      let resolvedCategoryId = toValidIncomeUUID(input.categoryId)

      if (isSupabaseConfigured) {
        // Reconcile category with Supabase to guarantee foreign key integrity
        const localCat = getStoredIncomeCategories().find(
          (c) => c.id === input.categoryId || c.id === resolvedCategoryId
        )
        const catName = localCat?.name || 'General Income'

        try {
          // If a category with the same name exists in Supabase, use its exact remote UUID
          const { data: dbCatByName } = await supabase
            .from('income_categories')
            .select('id')
            .ilike('name', catName)
            .maybeSingle()

          if (dbCatByName?.id && isUUID(dbCatByName.id)) {
            resolvedCategoryId = dbCatByName.id
          } else {
            // Check if resolvedCategoryId exists by ID in Supabase
            const { data: dbCatById } = await supabase
              .from('income_categories')
              .select('id')
              .eq('id', resolvedCategoryId)
              .maybeSingle()

            if (!dbCatById?.id) {
              const { data: upserted } = await supabase
                .from('income_categories')
                .upsert({
                  id: resolvedCategoryId,
                  name: catName,
                  description: localCat?.description || null,
                  is_active: true,
                }, { onConflict: 'id' })
                .select('id')
                .maybeSingle()

              if (upserted?.id && isUUID(upserted.id)) {
                resolvedCategoryId = upserted.id
              }
            }
          }
        } catch (e) {
          console.warn('Category reconciliation error, proceeding with resolved UUID:', e)
        }

        const { data, error } = await supabase.rpc('fn_record_income', {
          p_category_id: resolvedCategoryId,
          p_amount: input.amount,
          p_destination_account_id: input.destinationAccountId,
          p_building_id: input.buildingId || null,
          p_flat_id: input.flatId || null,
          p_income_date: input.incomeDate,
          p_description: input.description,
        })

        if (error) {
          throw new Error(error.message || 'নন-রেন্ট আয় এন্ট্রি করতে ব্যর্থ হয়েছে।')
        }

        return data
      }
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['incomes'] })
      queryClient.invalidateQueries({ queryKey: ['financial-accounts'] })
      queryClient.invalidateQueries({ queryKey: ['live-account-balance-map'] })
      queryClient.invalidateQueries({ queryKey: ['cash-sessions'] })
    },
  })
}

export function useRecordTransferMutation() {
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: async (input: RecordTransferInput) => {
      if (!isSupabaseConfigured) {
        if (input.fromAccountId === input.toAccountId) {
          throw new Error('উৎস এবং গন্তব্য একই একাউন্ট হতে পারে না।')
        }

        const profile = useAuthStore.getState().profile
        const isAdmin = profile?.role === 'SUPER_ADMIN' || profile?.role === 'ADMIN'
        const allAccounts = getStoredFinancialAccounts()
        const fromAcc = allAccounts.find((a) => a.id === input.fromAccountId) || MOCK_ACCOUNTS.find((a) => a.id === input.fromAccountId)
        const toAcc = allAccounts.find((a) => a.id === input.toAccountId) || MOCK_ACCOUNTS.find((a) => a.id === input.toAccountId)

        if (!fromAcc || !toAcc) {
          throw new Error('একাউন্ট পাওয়া যায়নি।')
        }

        const pendingOutgoing = MOCK_TRANSFERS
          .filter((t) => t.from_account_id === input.fromAccountId && t.status === 'PENDING')
          .reduce((sum, t) => sum + Number(t.amount || 0), 0)

        if ((fromAcc.current_balance - pendingOutgoing) < input.amount) {
          throw new Error(`উৎস একাউন্টে পর্যাপ্ত ব্যালেন্স নেই। বর্তমান ব্যালেন্স: ৳${fromAcc.current_balance}`)
        }

        const transferNo = `TRF-${Math.floor(1000 + MOCK_TRANSFERS.length + 1).toString().padStart(6, '0')}`
        const status: ApprovalStatus = isAdmin ? 'APPROVED' : 'PENDING'

        // Deduct/credit balances IMMEDIATELY only for SUPER_ADMIN / ADMIN;
        // Manager-submitted transfers remain PENDING until receive confirmation.
        if (status === 'APPROVED') {
          fromAcc.current_balance -= input.amount
          toAcc.current_balance += input.amount
          saveStoredFinancialAccounts(allAccounts)
        }

        const newTransfer: ExtendedAccountTransfer = {
          id: `trf-${Date.now()}`,
          transfer_number: transferNo,
          from_account_id: input.fromAccountId,
          from_account_name: fromAcc.account_name,
          to_account_id: input.toAccountId,
          to_account_name: toAcc.account_name,
          amount: input.amount,
          transfer_date: input.transferDate || new Date().toISOString(),
          reference: input.reference || null,
          remarks: input.remarks || null,
          status,
          reviewed_by: isAdmin ? (profile?.id || null) : null,
          reviewed_at: isAdmin ? new Date().toISOString() : null,
          rejection_reason: null,
          created_by: profile?.id || 'usr-mgr1',
          creator_name: profile?.full_name || 'দায়িত্বপ্রাপ্ত ম্যানেজার',
          reviewer_name: isAdmin ? (profile?.full_name || 'সুপারএডমিন') : null,
          created_at: new Date().toISOString(),
        }

        MOCK_TRANSFERS = [newTransfer, ...MOCK_TRANSFERS]

        return {
          success: true,
          transfer: newTransfer,
          transfer_number: transferNo,
          status,
          requires_approval: status === 'PENDING',
        }
      }

      const { data, error } = await supabase.rpc('fn_record_account_transfer', {
        p_from_account_id: input.fromAccountId,
        p_to_account_id: input.toAccountId,
        p_amount: input.amount,
        p_transfer_date: input.transferDate || new Date().toISOString(),
        p_reference: input.reference || null,
        p_remarks: input.remarks || null,
      })

      if (error) {
        throw new Error(error.message || 'টাকা স্থানান্তর করতে ব্যর্থ হয়েছে।')
      }

      return data
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['account-transfers'] })
      queryClient.invalidateQueries({ queryKey: ['financial-accounts'] })
      queryClient.invalidateQueries({ queryKey: ['live-account-balance-map'] })
      queryClient.invalidateQueries({ queryKey: ['cash-sessions'] })
      queryClient.invalidateQueries({ queryKey: ['owner-dashboard'] })
      queryClient.invalidateQueries({ queryKey: ['system_notifications'] })
      queryClient.invalidateQueries({ queryKey: ['reports-data'] })
    },
  })
}

export interface ReviewTransferInput {
  transferId: string
  status: 'APPROVED' | 'REJECTED'
  rejectionReason?: string
}

export function useReviewTransferMutation() {
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: async (input: ReviewTransferInput) => {
      if (input.status === 'REJECTED' && !input.rejectionReason?.trim()) {
        throw new Error('ট্রান্সফার প্রত্যাখ্যানের জন্য সুনির্দিষ্ট কারণ উল্লেখ করা বাধ্যতামূলক।')
      }

      if (!isSupabaseConfigured) {
        const profile = useAuthStore.getState().profile
        const isAdmin = profile?.role === 'SUPER_ADMIN' || profile?.role === 'ADMIN'
        if (!isAdmin) {
          throw new Error('শুধুমাত্র সুপারএডমিন বা এডমিন টাকা রিসিভ অনুমোদন বা প্রত্যাখ্যান করতে পারবেন।')
        }

        const idx = MOCK_TRANSFERS.findIndex((t) => t.id === input.transferId)
        if (idx === -1) throw new Error('ট্রান্সফার রেকর্ড পাওয়া যায়নি।')
        const trf = MOCK_TRANSFERS[idx]
        if (trf.status !== 'PENDING') {
          throw new Error('এই ট্রান্সফারটি ইতিমধ্যেই প্রক্রিয়াকরণ করা হয়েছে।')
        }

        if (input.status === 'APPROVED') {
          const allAccounts = getStoredFinancialAccounts()
          const fromAcc = allAccounts.find((a) => a.id === trf.from_account_id) || MOCK_ACCOUNTS.find((a) => a.id === trf.from_account_id)
          const toAcc = allAccounts.find((a) => a.id === trf.to_account_id) || MOCK_ACCOUNTS.find((a) => a.id === trf.to_account_id)

          if (!fromAcc || !toAcc) throw new Error('সংশ্লিষ্ট একাউন্ট পাওয়া যায়নি।')
          if (fromAcc.current_balance < trf.amount) {
            throw new Error(`উৎস একাউন্টে পর্যাপ্ত ব্যালেন্স নেই। বর্তমান ব্যালেন্স: ৳${fromAcc.current_balance}`)
          }

          fromAcc.current_balance -= trf.amount
          toAcc.current_balance += trf.amount
          saveStoredFinancialAccounts(allAccounts)
        }

        MOCK_TRANSFERS[idx] = {
          ...trf,
          status: input.status,
          reviewed_by: profile?.id || 'usr-admin1',
          reviewed_at: new Date().toISOString(),
          reviewer_name: profile?.full_name || 'সুপারএডমিন',
          rejection_reason: input.status === 'REJECTED' ? input.rejectionReason?.trim() || null : null,
        }

        return {
          success: true,
          transfer_id: trf.id,
          transfer_number: trf.transfer_number,
          status: input.status,
        }
      }

      const { data, error } = await supabase.rpc('fn_review_account_transfer', {
        p_transfer_id: input.transferId,
        p_status: input.status,
        p_rejection_reason: input.rejectionReason?.trim() || null,
      })

      if (error) {
        throw new Error(error.message || 'ট্রান্সফার অনুমোদন/প্রত্যাখ্যান করতে ব্যর্থ হয়েছে।')
      }

      return data
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['account-transfers'] })
      queryClient.invalidateQueries({ queryKey: ['financial-accounts'] })
      queryClient.invalidateQueries({ queryKey: ['live-account-balance-map'] })
      queryClient.invalidateQueries({ queryKey: ['cash-sessions'] })
      queryClient.invalidateQueries({ queryKey: ['owner-dashboard'] })
      queryClient.invalidateQueries({ queryKey: ['system_notifications'] })
      queryClient.invalidateQueries({ queryKey: ['reports-data'] })
    },
  })
}

export interface CreateIncomeCategoryInput {
  name: string
  description?: string
  isActive?: boolean
}

export function useCreateIncomeCategoryMutation() {
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: async (input: CreateIncomeCategoryInput): Promise<IncomeCategory> => {
      const trimmedName = input.name.trim()
      if (!trimmedName) {
        throw new Error('ক্যাটাগরির নাম দেওয়া আবশ্যক।')
      }

      const allCategories = getStoredIncomeCategories()
      if (allCategories.some((c) => c.name.toLowerCase() === trimmedName.toLowerCase())) {
        throw new Error(`"${trimmedName}" নামের আয়ের খাত ইতিমধ্যে বিদ্যমান রয়েছে।`)
      }

      if (isSupabaseConfigured) {
        try {
          const { data, error } = await supabase
            .from('income_categories')
            .insert({
              name: trimmedName,
              description: input.description?.trim() || null,
              is_active: input.isActive ?? true,
            })
            .select()
            .single()

          if (!error && data) {
            saveStoredIncomeCategory(data as IncomeCategory)
            return data as IncomeCategory
          }
          if (error) {
            console.warn('Supabase income category insert error, fallback to local:', error)
          }
        } catch (err) {
          console.warn('Supabase income category insert exception:', err)
        }
      }

      const newCategory: IncomeCategory = {
        id: generateUUID(),
        name: trimmedName,
        description: input.description?.trim() || null,
        is_active: input.isActive ?? true,
        created_at: new Date().toISOString(),
      }

      saveStoredIncomeCategory(newCategory)
      return newCategory
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['income-categories'] })
    },
  })
}

export interface UpdateFinancialAccountInput {
  id: string
  account_name?: string
  account_type?: any
  account_number?: string | null
  bank_name?: string | null
  opening_balance?: number
  opening_balance_date?: string
  opening_balance_source?: string | null
  current_balance?: number
  assigned_manager_id?: string | null
}

export function useUpdateFinancialAccountMutation() {
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: async (input: UpdateFinancialAccountInput) => {
      if (!isSupabaseConfigured) {
        const allAccounts = getStoredFinancialAccounts()
        const acc = allAccounts.find((a) => a.id === input.id) || MOCK_ACCOUNTS.find((a) => a.id === input.id)
        if (!acc) throw new Error('অ্যাকাউন্ট খুঁজে পাওয়া যায়নি।')

        if (input.account_name !== undefined) acc.account_name = input.account_name
        if (input.account_type !== undefined) acc.account_type = input.account_type
        if (input.account_number !== undefined) acc.account_number = input.account_number
        if (input.bank_name !== undefined) acc.bank_name = input.bank_name
        if (input.opening_balance !== undefined) {
          const diff = input.opening_balance - (acc.opening_balance || 0)
          acc.opening_balance = input.opening_balance
          acc.current_balance = Math.max(0, (acc.current_balance || 0) + diff)
        }
        if (input.opening_balance_date !== undefined) acc.opening_balance_date = input.opening_balance_date
        if (input.opening_balance_source !== undefined) acc.opening_balance_source = input.opening_balance_source || undefined
        if (input.current_balance !== undefined) acc.current_balance = input.current_balance
        if (input.assigned_manager_id !== undefined) acc.assigned_manager_id = input.assigned_manager_id || null

        saveStoredFinancialAccounts(allAccounts)
        return acc
      }

      const updatePayload: Record<string, any> = {}
      if (input.account_name !== undefined) updatePayload.account_name = input.account_name
      if (input.account_type !== undefined) updatePayload.account_type = input.account_type
      if (input.account_number !== undefined) updatePayload.account_number = input.account_number
      if (input.bank_name !== undefined) updatePayload.bank_name = input.bank_name
      if (input.opening_balance !== undefined) updatePayload.opening_balance = input.opening_balance
      if (input.opening_balance_date !== undefined) updatePayload.opening_balance_date = input.opening_balance_date
      if (input.opening_balance_source !== undefined) updatePayload.opening_balance_source = input.opening_balance_source
      if (input.current_balance !== undefined) updatePayload.current_balance = input.current_balance
      if (input.assigned_manager_id !== undefined) updatePayload.assigned_manager_id = input.assigned_manager_id || null

      const { data, error } = await supabase
        .from('financial_accounts')
        .update(updatePayload)
        .eq('id', input.id)
        .select('*')
        .single()

      if (error) {
        throw new Error(error.message || 'অ্যাকাউন্ট আপডেট করতে ব্যর্থ হয়েছে।')
      }

      return data
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['financial-accounts'] })
      queryClient.invalidateQueries({ queryKey: ['cash-sessions'] })
    },
  })
}

// ==============================================================================
// Account Withdrawals (Owner Drawings — Non-Expense Fund Reduction)
// ==============================================================================

export function useAccountWithdrawals(
  filters?: WithdrawalFilters,
  options?: { enabled?: boolean }
) {
  return useQuery({
    queryKey: ['account-withdrawals', filters],
    enabled: options?.enabled ?? true,
    queryFn: async (): Promise<ExtendedAccountWithdrawal[]> => {
      if (!isSupabaseConfigured) {
        let list = [...MOCK_WITHDRAWALS]
        if (!filters?.includeVoid) {
          list = list.filter((w) => !w.is_void)
        }
        if (filters?.sourceAccountId && filters.sourceAccountId !== 'ALL') {
          list = list.filter((w) => w.source_account_id === filters.sourceAccountId)
        }
        if (filters?.searchQuery?.trim()) {
          const q = filters.searchQuery.toLowerCase().trim()
          list = list.filter(
            (w) =>
              w.withdrawal_number.toLowerCase().includes(q) ||
              w.reason.toLowerCase().includes(q) ||
              (w.recipient_name || '').toLowerCase().includes(q) ||
              w.source_account_name.toLowerCase().includes(q)
          )
        }
        return list.sort(
          (a, b) => new Date(b.withdrawal_date).getTime() - new Date(a.withdrawal_date).getTime()
        )
      }

      let query = supabase
        .from('account_withdrawals')
        .select(`
          *,
          source_account:source_account_id ( id, account_name ),
          actor:withdrawn_by ( full_name ),
          void_user:void_by ( full_name )
        `)
        .order('withdrawal_date', { ascending: false })

      if (!filters?.includeVoid) {
        query = query.eq('is_void', false)
      }
      if (filters?.sourceAccountId && filters.sourceAccountId !== 'ALL') {
        query = query.eq('source_account_id', filters.sourceAccountId)
      }
      if (filters?.searchQuery?.trim()) {
        const q = filters.searchQuery.trim()
        query = query.or(
          `withdrawal_number.ilike.%${q}%,reason.ilike.%${q}%,recipient_name.ilike.%${q}%,reference.ilike.%${q}%`
        )
      }

      const { data, error } = await query
      if (error) {
        const msg = String(error.message || '').toLowerCase()
        if (error.code === '42P01' || msg.includes('does not exist') || msg.includes('schema cache')) {
          return []
        }
        throw new Error(error.message)
      }

      return (data || []).map((row: any) => ({
        ...row,
        is_void: Boolean(row.is_void),
        source_account_name: row.source_account?.account_name || 'অ্যাকাউন্ট',
        actor_name: row.actor?.full_name || 'অ্যাডমিন',
        void_user_name: row.void_user?.full_name || null,
      }))
    },
  })
}

export function useRecordWithdrawalMutation() {
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: async (input: RecordWithdrawalInput) => {
      if (!isSupabaseConfigured) {
        const allAccounts = getStoredFinancialAccounts()
        const acc =
          allAccounts.find((a) => a.id === input.sourceAccountId) ||
          MOCK_ACCOUNTS.find((a) => a.id === input.sourceAccountId)

        if (!acc) {
          throw new Error('নির্বাচিত অ্যাকাউন্ট পাওয়া যায়নি।')
        }
        if (input.amount <= 0) {
          throw new Error('উত্তোলনের পরিমাণ অবশ্যই ০ টাকার বেশি হতে হবে।')
        }

        const wdrNo = `WDR-${Math.floor(1000 + MOCK_WITHDRAWALS.length + 1).toString().padStart(6, '0')}`
        const currentUser = useAuthStore.getState().profile
        const newWdr: ExtendedAccountWithdrawal = {
          id: `wdr-${Date.now()}`,
          withdrawal_number: wdrNo,
          source_account_id: input.sourceAccountId,
          source_account_name: acc.account_name,
          amount: input.amount,
          withdrawal_date: input.withdrawalDate || new Date().toISOString(),
          payment_method: input.paymentMethod || 'CASH',
          recipient_name: input.recipientName?.trim() || currentUser?.full_name || 'মালিক / অ্যাডমিন',
          reference: input.reference?.trim() || null,
          reason: input.reason.trim(),
          is_void: false,
          withdrawn_by: currentUser?.id || 'admin-1',
          actor_name: currentUser?.full_name || 'অ্যাডমিন',
          created_at: new Date().toISOString(),
        }

        acc.current_balance = Math.max(0, (Number(acc.current_balance) || 0) - input.amount)
        saveStoredFinancialAccounts(allAccounts)
        MOCK_WITHDRAWALS = [newWdr, ...MOCK_WITHDRAWALS]

        return {
          success: true,
          withdrawal_number: wdrNo,
          withdrawal: newWdr,
        }
      }

      const { data, error } = await supabase.rpc('fn_record_account_withdrawal', {
        p_source_account_id: input.sourceAccountId,
        p_amount: input.amount,
        p_withdrawal_date: input.withdrawalDate || new Date().toISOString(),
        p_payment_method: input.paymentMethod || 'CASH',
        p_recipient_name: input.recipientName?.trim() || null,
        p_reference: input.reference?.trim() || null,
        p_reason: input.reason.trim(),
      })

      if (error) {
        const msg = String(error.message || '')
        if (error.code === 'PGRST202' || msg.toLowerCase().includes('could not find the function')) {
          throw new Error(
            'ডেটাবেজ ফাংশন (fn_record_account_withdrawal) এখনো সেটআপ করা হয়নি। Supabase SQL Editor-এ 20261220000001_create_account_withdrawals.sql রান করুন।'
          )
        }
        throw new Error(msg || 'টাকা উত্তোলন সংরক্ষণ করতে ব্যর্থ হয়েছে।')
      }

      return data
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['account-withdrawals'] })
      queryClient.invalidateQueries({ queryKey: ['financial-accounts'] })
      queryClient.invalidateQueries({ queryKey: ['live-account-balance-map'] })
      queryClient.invalidateQueries({ queryKey: ['expense-accounts'] })
      queryClient.invalidateQueries({ queryKey: ['owner-dashboard-kpis'] })
      queryClient.invalidateQueries({ queryKey: ['reports-data'] })
    },
  })
}

export function useVoidWithdrawalMutation() {
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: async (input: VoidWithdrawalInput) => {
      if (!isSupabaseConfigured) {
        const target = MOCK_WITHDRAWALS.find((w) => w.id === input.withdrawalId)
        if (!target || target.is_void) {
          throw new Error('উত্তোলন রেকর্ডটি পাওয়া যায়নি বা ইতিমধ্যে বাতিল।')
        }
        target.is_void = true
        target.void_reason = input.voidReason?.trim() || 'ভুল এন্ট্রি বাতিল'
        target.void_at = new Date().toISOString()

        const allAccounts = getStoredFinancialAccounts()
        const acc =
          allAccounts.find((a) => a.id === target.source_account_id) ||
          MOCK_ACCOUNTS.find((a) => a.id === target.source_account_id)
        if (acc) {
          acc.current_balance = (Number(acc.current_balance) || 0) + Number(target.amount)
          saveStoredFinancialAccounts(allAccounts)
        }
        return { success: true }
      }

      const { data, error } = await supabase.rpc('fn_void_account_withdrawal', {
        p_withdrawal_id: input.withdrawalId,
        p_void_reason: input.voidReason?.trim() || 'ভুল এন্ট্রি বাতিল',
      })

      if (error) {
        throw new Error(error.message || 'উত্তোলন বাতিল করতে ব্যর্থ হয়েছে।')
      }

      return data
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['account-withdrawals'] })
      queryClient.invalidateQueries({ queryKey: ['financial-accounts'] })
      queryClient.invalidateQueries({ queryKey: ['live-account-balance-map'] })
      queryClient.invalidateQueries({ queryKey: ['expense-accounts'] })
      queryClient.invalidateQueries({ queryKey: ['owner-dashboard-kpis'] })
      queryClient.invalidateQueries({ queryKey: ['reports-data'] })
    },
  })
}


