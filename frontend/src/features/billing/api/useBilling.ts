import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { supabase, isSupabaseConfigured } from '@/lib/supabaseClient'
import { useAuthStore } from '@/app/store/useAuthStore'
import type { BoarderCharge, ChargeType } from '@/types/database'

// ==============================================================================
// Mock Data for Boarder Dues Summary (mirrors vw_boarder_dues_summary)
// ==============================================================================

export interface BoarderDueSummary {
  boarder_id: string
  boarder_code: string
  full_name: string
  phone_number: string
  photo_url?: string | null
  flat_code?: string
  flat_name?: string
  seat_code?: string
  seat_name?: string
  total_billed: number
  total_paid: number
  outstanding_due: number
  advance_balance?: number
  overdue_amount: number
  last_payment_date?: string | null
  boarder_status?: string | null
  leaving_date?: string | null
}


const MOCK_DUES_SUMMARY: BoarderDueSummary[] = []
const MOCK_CHARGES: BoarderCharge[] = []

// ==============================================================================
// Hooks
// ==============================================================================

export interface DuesFilters {
  search?: string
  flatCode?: string
  overdueOnly?: boolean
}

export function useBoarderDuesSummary(filters?: DuesFilters) {
  const { profile, assignedFlats } = useAuthStore()
  const isManager = profile?.role === 'MANAGER'

  return useQuery({
    queryKey: ['boarder-dues', filters, isManager, assignedFlats],
    queryFn: async (): Promise<BoarderDueSummary[]> => {
      if (!isSupabaseConfigured) {
        let result = [...MOCK_DUES_SUMMARY]
        if (filters?.search?.trim()) {
          const q = filters.search.toLowerCase()
          result = result.filter(
            (d) =>
              d.full_name.toLowerCase().includes(q) ||
              d.phone_number.includes(q) ||
              d.boarder_code.toLowerCase().includes(q)
          )
        }
        if (filters?.flatCode && filters.flatCode !== 'ALL') {
          result = result.filter((d) => d.flat_code === filters.flatCode)
        }
        if (filters?.overdueOnly) {
          result = result.filter((d) => d.overdue_amount > 0)
        }
        if (isManager) {
          const allowed = new Set(assignedFlats.map((id) => id.toLowerCase()))
          result = result.filter(
            (d) =>
              (d.flat_code && allowed.has(d.flat_code.toLowerCase())) ||
              (d.flat_name && allowed.has(d.flat_name.toLowerCase()))
          )
        }
        return result
      }

      const { data, error } = await supabase
        .from('vw_boarder_dues_summary')
        .select('*')
        .order('outstanding_due', { ascending: false })

      if (error) {
        console.warn('vw_boarder_dues_summary fetch failed:', error.message)
        return []
      }

      let list = (data || []) as BoarderDueSummary[]
      if (filters?.search?.trim()) {
        const q = filters.search.toLowerCase()
        list = list.filter(
          (d) =>
            d.full_name?.toLowerCase().includes(q) ||
            d.phone_number?.includes(q) ||
            d.boarder_code?.toLowerCase().includes(q)
        )
      }
      if (filters?.flatCode && filters.flatCode !== 'ALL') {
        list = list.filter((d) => d.flat_code === filters.flatCode)
      }
      if (filters?.overdueOnly) {
        list = list.filter((d) => Number(d.overdue_amount) > 0)
      }

      if (isManager) {
        if (assignedFlats.length === 0) return []
        try {
          const { data: fRows } = await supabase
            .from('flats')
            .select('id, flat_code, name')
            .in('id', assignedFlats)

          const allowedFlatCodes = new Set(
            (fRows || [])
              .flatMap((f: any) => [
                (f.flat_code || '').toLowerCase(),
                (f.name || '').toLowerCase(),
                (f.id || '').toLowerCase(),
              ])
              .filter(Boolean)
          )
          assignedFlats.forEach((af) => allowedFlatCodes.add(af.toLowerCase()))

          list = list.filter((d) => {
            const fc = (d.flat_code || '').toLowerCase()
            const fn = (d.flat_name || '').toLowerCase()
            return (
              allowedFlatCodes.has(fc) ||
              allowedFlatCodes.has(fn) ||
              Array.from(allowedFlatCodes).some(
                (af) => (fc && fc.includes(af)) || (fn && fn.includes(af))
              )
            )
          })
        } catch {
          // ignore
        }
      }

      return list
    },
  })
}

export function useBoarderCharges(boarderId?: string) {
  return useQuery({
    queryKey: ['boarder-charges', boarderId],
    enabled: Boolean(boarderId),
    queryFn: async (): Promise<BoarderCharge[]> => {
      if (!isSupabaseConfigured) {
        return MOCK_CHARGES.filter((c) => c.boarder_id === boarderId)
      }

      const { data, error } = await supabase
        .from('boarder_charges')
        .select('*')
        .eq('boarder_id', boarderId!)
        .order('billing_month', { ascending: false })

      if (error) {
        console.warn('boarder_charges fetch failed:', error.message)
        return []
      }
      return (data || []) as BoarderCharge[]
    },
  })
}

// ==============================================================================
// Mutations
// ==============================================================================

export interface GenerateMonthlyChargesParams {
  billingMonth: string // e.g. '2026-11-01'
  dueDate: string // e.g. '2026-11-10'
}

export function useGenerateMonthlyCharges() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (params: GenerateMonthlyChargesParams) => {
      if (!isSupabaseConfigured) {
        // Mock: add some charges
        const newCharge: BoarderCharge = {
          id: `ch-gen-${Date.now()}`,
          boarder_id: 'b-102',
          charge_type: 'RENT',
          billing_month: params.billingMonth,
          amount: 4200,
          paid_amount: 0,
          due_amount: 4200,
          status: 'UNPAID',
          due_date: params.dueDate,
          description: `${params.billingMonth} মাসিক সিট ভাড়া (ব্যাচ জেনারেটেড)`,
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        }
        MOCK_CHARGES.push(newCharge)
        return { generated: 2, skipped: 0, exempt_staff: 1 }
      }

      // Call RPC to batch generate (or manual INSERT logic)
      const { data, error } = await supabase.rpc('fn_generate_monthly_rent_charges', {
        p_billing_month: params.billingMonth,
        p_due_date: params.dueDate,
      })

      if (error) throw new Error(error.message || 'মাসিক ভাড়া চার্জ তৈরিতে সমস্যা হয়েছে।')
      return data
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['boarder-dues'] })
      queryClient.invalidateQueries({ queryKey: ['boarder-charges'] })
      queryClient.invalidateQueries({ queryKey: ['executive-kpis'] })
      queryClient.invalidateQueries({ queryKey: ['dashboard-kpis'] })
    },
  })
}

export const DEFAULT_CHARGE_TYPE_OPTIONS: { value: ChargeType; label: string }[] = [
  { value: 'SECURITY_DEPOSIT', label: 'জামানত সংগ্রহ (Security Deposit)' },
  { value: 'ADMISSION_FEE', label: 'এককালীন অফেরতযোগ্য সার্ভিস চার্জ (Admission Service Charge)' },
  { value: 'UTILITY', label: 'ইউটিলিটি চার্জ (Utility)' },
  { value: 'PENALTY', label: 'জরিমানা / লেট ফি (Penalty)' },
  { value: 'MEAL', label: 'খাবার সমন্বয় ফি (Meal Adjustment)' },
  { value: 'OTHER', label: 'অন্যান্য সার্ভিস ফি (Other Fee)' },
]

export interface CustomChargeTypeItem {
  id: string
  code: string
  label: string
  baseChargeType: ChargeType
}

const CUSTOM_CHARGE_TYPES_STORAGE_KEY = 'bachelor_home_custom_charge_types_v1'
const VALID_BASE_CHARGE_TYPES: ChargeType[] = [
  'SECURITY_DEPOSIT',
  'ADMISSION_FEE',
  'UTILITY',
  'PENALTY',
  'MEAL',
  'OTHER',
]

function normalizeBaseChargeType(raw?: string | null): ChargeType {
  if (raw && VALID_BASE_CHARGE_TYPES.includes(raw as ChargeType)) {
    return raw as ChargeType
  }
  return 'OTHER'
}

export function useCustomChargeTypes() {
  return useQuery({
    queryKey: ['custom-charge-types'],
    queryFn: async (): Promise<CustomChargeTypeItem[]> => {
      if (!isSupabaseConfigured) {
        try {
          const raw = localStorage.getItem(CUSTOM_CHARGE_TYPES_STORAGE_KEY)
          return raw ? JSON.parse(raw) : []
        } catch {
          return []
        }
      }

      const { data, error } = await supabase
        .from('billing_heads')
        .select('id, code, name_bn, name_en, description')
        .eq('category', 'CUSTOM_MANUAL_CHARGE')
        .eq('is_active', true)
        .order('created_at', { ascending: true })

      if (error) {
        console.warn('Could not load custom charge types:', error.message)
        return []
      }

      return (data || []).map((row: any) => ({
        id: row.id,
        code: row.code,
        label: row.name_bn,
        baseChargeType: normalizeBaseChargeType(row.description || row.name_en),
      }))
    },
    staleTime: 1000 * 60 * 5,
  })
}

export function useCreateCustomChargeType() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async ({
      label,
      baseChargeType = 'OTHER',
    }: {
      label: string
      baseChargeType?: ChargeType
    }): Promise<CustomChargeTypeItem> => {
      const cleanLabel = label.trim()
      if (!cleanLabel) {
        throw new Error('চার্জের ধরনের নাম লিখুন।')
      }

      const code = `CUSTOM_${Date.now()}`
      if (!isSupabaseConfigured) {
        const item: CustomChargeTypeItem = {
          id: `custom-${Date.now()}`,
          code,
          label: cleanLabel,
          baseChargeType,
        }
        try {
          const raw = localStorage.getItem(CUSTOM_CHARGE_TYPES_STORAGE_KEY)
          const existing: CustomChargeTypeItem[] = raw ? JSON.parse(raw) : []
          localStorage.setItem(CUSTOM_CHARGE_TYPES_STORAGE_KEY, JSON.stringify([...existing, item]))
        } catch {
          // ignore
        }
        return item
      }

      const { data, error } = await supabase
        .from('billing_heads')
        .insert({
          code,
          name_bn: cleanLabel.slice(0, 100),
          name_en: baseChargeType,
          category: 'CUSTOM_MANUAL_CHARGE',
          description: baseChargeType,
          is_active: true,
        })
        .select('id, code, name_bn, name_en, description')
        .single()

      if (error) {
        throw new Error(error.message || 'নতুন চার্জের ধরন যুক্ত করা যায়নি।')
      }

      return {
        id: data.id,
        code: data.code,
        label: data.name_bn,
        baseChargeType: normalizeBaseChargeType(data.description || data.name_en),
      }
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['custom-charge-types'] })
    },
  })
}

export interface AddManualChargeParams {
  boarderId: string
  chargeType: ChargeType
  billingMonth: string
  amount: number
  dueDate: string
  description: string
}

export function useAddManualCharge() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (params: AddManualChargeParams) => {
      if (!isSupabaseConfigured) {
        const newCharge: BoarderCharge = {
          id: `ch-manual-${Date.now()}`,
          boarder_id: params.boarderId,
          charge_type: params.chargeType,
          billing_month: params.billingMonth,
          amount: params.amount,
          paid_amount: 0,
          due_amount: params.amount,
          status: 'UNPAID',
          due_date: params.dueDate,
          description: params.description,
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        }
        MOCK_CHARGES.push(newCharge)
        return { success: true, charge: newCharge }
      }

      let { data, error } = await supabase
        .from('boarder_charges')
        .insert({
          boarder_id: params.boarderId,
          charge_type: params.chargeType,
          billing_month: params.billingMonth,
          amount: params.amount,
          due_date: params.dueDate,
          description: params.description,
          created_by: (await supabase.auth.getUser()).data.user?.id,
        })
        .select()
        .single()

      if (error && (params.chargeType === 'SECURITY_DEPOSIT' || params.chargeType === 'ADMISSION_FEE') && (error.message?.includes('invalid input value for enum') || error.message?.includes('enum'))) {
        const fallbackRes = await supabase
          .from('boarder_charges')
          .insert({
            boarder_id: params.boarderId,
            charge_type: 'OTHER',
            billing_month: params.billingMonth,
            amount: params.amount,
            due_date: params.dueDate,
            description: `[${params.chargeType}] ${params.description}`,
            created_by: (await supabase.auth.getUser()).data.user?.id,
          })
          .select()
          .single()
        data = fallbackRes.data
        error = fallbackRes.error
      }

      if (error) throw new Error(error.message || 'ম্যানুয়াল চার্জ তৈরিতে সমস্যা হয়েছে।')
      return { success: true, charge: data }
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['boarder-dues'] })
      queryClient.invalidateQueries({ queryKey: ['boarder-charges'] })
    },
  })
}

export interface SuperAdminUpdateChargeInput {
  chargeId: string
  boarderId?: string
  amount: number
  chargeType: ChargeType
  billingMonth: string
  dueDate: string
  description?: string | null
}

export function validateSuperAdminChargeUpdate(input: SuperAdminUpdateChargeInput): string {
  if (!input.chargeId) throw new Error('বিলের আইডি পাওয়া যায়নি।')
  if (!Number.isFinite(input.amount) || input.amount <= 0) {
    throw new Error('বিলের টাকার পরিমাণ অবশ্যই ০ টাকার বেশি হতে হবে।')
  }
  if (!input.billingMonth) throw new Error('বিলিং মাস নির্বাচন করুন।')
  if (!input.dueDate) throw new Error('বকেয়া পরিশোধের শেষ তারিখ (Due Date) দিন।')
  return `${input.billingMonth.slice(0, 7)}-01`
}

export function useSuperAdminUpdateChargeMutation() {
  const queryClient = useQueryClient()
  const { profile } = useAuthStore()

  return useMutation({
    mutationFn: async (input: SuperAdminUpdateChargeInput) => {
      if (profile?.role !== 'SUPER_ADMIN') {
        throw new Error('অনুমতি নেই: শুধুমাত্র সুপার অ্যাডমিন বর্ডারের বিল সংশোধন করতে পারবেন।')
      }
      const normMonth = validateSuperAdminChargeUpdate(input)

      if (!isSupabaseConfigured) {
        const idx = MOCK_CHARGES.findIndex((c) => c.id === input.chargeId)
        if (idx !== -1) {
          MOCK_CHARGES[idx] = {
            ...MOCK_CHARGES[idx],
            amount: input.amount,
            charge_type: input.chargeType,
            billing_month: normMonth,
            due_date: input.dueDate,
            description: input.description || undefined,
            updated_at: new Date().toISOString(),
          }
        }
        return { success: true }
      }

      const { data, error } = await supabase.rpc('fn_super_admin_update_charge', {
        p_charge_id: input.chargeId,
        p_amount: input.amount,
        p_charge_type: input.chargeType,
        p_billing_month: normMonth,
        p_due_date: input.dueDate,
        p_description: input.description?.trim() || null,
      })

      if (error) {
        if (error.message?.includes('Could not find the function') || error.message?.includes('schema cache')) {
          throw new Error('ডাটাবেজে বিল সংশোধন ফাংশন (fn_super_admin_update_charge) এখনও প্রয়োগ করা হয়নি।')
        }
        throw new Error(error.message || 'বিল সংশোধন করতে ব্যর্থ হয়েছে।')
      }
      return data
    },
    onSuccess: (_data, variables) => {
      queryClient.invalidateQueries({ queryKey: ['boarder-dues'] })
      queryClient.invalidateQueries({ queryKey: ['boarder-charges'] })
      queryClient.invalidateQueries({ queryKey: ['unpaid-charges'] })
      queryClient.invalidateQueries({ queryKey: ['boarders'] })
      if (variables.boarderId) {
        queryClient.invalidateQueries({ queryKey: ['boarder', variables.boarderId] })
      } else {
        queryClient.invalidateQueries({ queryKey: ['boarder'] })
      }
      queryClient.invalidateQueries({ queryKey: ['owner-dashboard'] })
    },
  })
}

export function useSuperAdminVoidChargeMutation() {
  const queryClient = useQueryClient()
  const { profile } = useAuthStore()

  return useMutation({
    mutationFn: async ({ chargeId, reason }: { chargeId: string; boarderId?: string; reason?: string }) => {
      if (profile?.role !== 'SUPER_ADMIN') {
        throw new Error('অনুমতি নেই: শুধুমাত্র সুপার অ্যাডমিন বর্ডারের বিল বাতিল করতে পারবেন।')
      }
      if (!chargeId) throw new Error('বিলের আইডি পাওয়া যায়নি।')

      if (!isSupabaseConfigured) {
        const idx = MOCK_CHARGES.findIndex((c) => c.id === chargeId)
        if (idx !== -1) {
          MOCK_CHARGES[idx].status = 'VOID'
        }
        return { success: true }
      }

      const { data, error } = await supabase.rpc('fn_super_admin_void_charge', {
        p_charge_id: chargeId,
        p_reason: reason?.trim() || null,
      })

      if (error) {
        if (error.message?.includes('Could not find the function') || error.message?.includes('schema cache')) {
          throw new Error('ডাটাবেজে বিল বাতিল ফাংশন (fn_super_admin_void_charge) এখনও প্রয়োগ করা হয়নি।')
        }
        throw new Error(error.message || 'বিল বাতিল করতে ব্যর্থ হয়েছে।')
      }
      return data
    },
    onSuccess: (_data, variables) => {
      queryClient.invalidateQueries({ queryKey: ['boarder-dues'] })
      queryClient.invalidateQueries({ queryKey: ['boarder-charges'] })
      queryClient.invalidateQueries({ queryKey: ['unpaid-charges'] })
      queryClient.invalidateQueries({ queryKey: ['boarders'] })
      if (variables.boarderId) {
        queryClient.invalidateQueries({ queryKey: ['boarder', variables.boarderId] })
      } else {
        queryClient.invalidateQueries({ queryKey: ['boarder'] })
      }
      queryClient.invalidateQueries({ queryKey: ['owner-dashboard'] })
    },
  })
}

