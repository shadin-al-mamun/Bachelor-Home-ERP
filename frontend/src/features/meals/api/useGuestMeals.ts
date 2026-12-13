import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { supabase, isSupabaseConfigured } from '@/lib/supabaseClient'
import { getDateMealStatus, isCutoffBypassActive, isUUID } from './useMeals'
import type { MealSessionType } from './useMeals'

export interface GuestMealBooking {
  id: string
  boarder_id: string
  boarder_name?: string
  boarder_code?: string
  flat_id?: string | null
  flat_name?: string | null
  meal_date: string // YYYY-MM-DD
  session: MealSessionType // 'BREAKFAST' | 'LUNCH' | 'DINNER'
  guest_count: number
  unit_rate: number
  total_amount: number
  remarks?: string | null
  status: 'CONFIRMED' | 'CANCELLED'
  created_at: string
}

export interface BookGuestMealInput {
  boarderId: string
  flatId?: string | null
  mealDate: string
  session: MealSessionType
  guestCount: number
  unitRate: number
  remarks?: string | null
  isAdminOverride?: boolean
}

export interface SyncBoarderGuestMealsInput {
  boarderId: string
  flatId?: string | null
  mealDate: string
  guests: Record<MealSessionType, number>
  rates: Record<MealSessionType, number>
  remarks?: string | null
  isAdminOverride?: boolean
}

const STORAGE_KEY = 'bachelor_erp_guest_meal_bookings'

function getLocalGuestMeals(): GuestMealBooking[] {
  try {
    if (typeof window !== 'undefined') {
      const raw = localStorage.getItem(STORAGE_KEY)
      if (raw) {
        return JSON.parse(raw)
      }
    }
  } catch (err) {
    console.warn('Failed to parse local guest meal bookings:', err)
  }
  return []
}

function saveLocalGuestMeals(bookings: GuestMealBooking[]) {
  try {
    if (typeof window !== 'undefined') {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(bookings))
    }
  } catch (err) {
    console.warn('Failed to save local guest meal bookings:', err)
  }
}

/**
 * Hook to fetch guest meal bookings for a boarder or date
 */
export function useGuestMealBookings(options?: { boarderId?: string; mealDate?: string }) {
  return useQuery({
    queryKey: ['guest-meal-bookings', options?.boarderId, options?.mealDate],
    queryFn: async (): Promise<GuestMealBooking[]> => {
      const local = getLocalGuestMeals()

      if (!isSupabaseConfigured) {
        const filtered = local.filter((item) => {
          if (item.status === 'CANCELLED') return false
          if (options?.boarderId && item.boarder_id !== options.boarderId) return false
          if (options?.mealDate && item.meal_date !== options.mealDate) return false
          return true
        })

        // Deduplicate local by session
        const deduped: GuestMealBooking[] = []
        const seen = new Set<string>()
        for (const item of filtered) {
          const key = `${item.boarder_id}_${item.meal_date}_${item.session}`
          if (!seen.has(key)) {
            seen.add(key)
            deduped.push(item)
          }
        }
        return deduped
      }

      try {
        let query = supabase
          .from('guest_meal_bookings')
          .select(`
            *,
            boarder:boarder_id ( id, full_name, boarder_code ),
            flat:flat_id ( id, name )
          `)
          .eq('status', 'CONFIRMED')
          .order('created_at', { ascending: false })

        if (options?.boarderId && isUUID(options.boarderId)) {
          query = query.eq('boarder_id', options.boarderId)
        }
        if (options?.mealDate) {
          query = query.eq('meal_date', options.mealDate)
        }

        const { data, error } = await query

        if (error) {
          console.warn('guest_meal_bookings fetch warning:', error.message)
          return local.filter((item) => {
            if (item.status === 'CANCELLED') return false
            if (options?.boarderId && item.boarder_id !== options.boarderId) return false
            if (options?.mealDate && item.meal_date !== options.mealDate) return false
            return true
          })
        }

        const remoteList: GuestMealBooking[] = (data || []).map((row: any) => ({
          id: row.id,
          boarder_id: row.boarder_id,
          boarder_name: row.boarder?.full_name || 'বোর্ডার',
          boarder_code: row.boarder?.boarder_code || '',
          flat_id: row.flat_id,
          flat_name: row.flat?.name || null,
          meal_date: row.meal_date,
          session: row.session,
          guest_count: Number(row.guest_count) || 1,
          unit_rate: Number(row.unit_rate) || 0,
          total_amount: Number(row.total_amount) || 0,
          remarks: row.remarks,
          status: row.status,
          created_at: row.created_at,
        }))

        // Deduplicate remoteList by (boarder_id, meal_date, session) keeping the most recent
        const dedupedRemote: GuestMealBooking[] = []
        const seenRemoteKeys = new Set<string>()
        for (const item of remoteList) {
          const key = `${item.boarder_id}_${item.meal_date}_${item.session}`
          if (!seenRemoteKeys.has(key)) {
            seenRemoteKeys.add(key)
            dedupedRemote.push(item)
          }
        }

        // Only include local items if NOT already present in remote
        const unsyncedLocal: GuestMealBooking[] = []
        for (const locItem of local) {
          if (locItem.status !== 'CONFIRMED') continue
          if (options?.boarderId && locItem.boarder_id !== options.boarderId) continue
          if (options?.mealDate && locItem.meal_date !== options.mealDate) continue

          const key = `${locItem.boarder_id}_${locItem.meal_date}_${locItem.session}`
          if (!seenRemoteKeys.has(key)) {
            seenRemoteKeys.add(key)
            unsyncedLocal.push(locItem)
          }
        }

        // Clean up stale 'gmb-' items from localStorage that already exist in remote
        const cleanedLocal = local.filter((locItem) => {
          if (!locItem.id.startsWith('gmb-')) return true
          const key = `${locItem.boarder_id}_${locItem.meal_date}_${locItem.session}`
          return !seenRemoteKeys.has(key)
        })
        if (cleanedLocal.length !== local.length) {
          saveLocalGuestMeals(cleanedLocal)
        }

        return [...dedupedRemote, ...unsyncedLocal]
      } catch (err) {
        console.warn('Error querying guest_meal_bookings:', err)
        return local
      }
    },
    staleTime: 5000,
  })
}

async function cancelSessionGuestBookings(params: {
  boarderId?: string
  mealDate: string
  session: MealSessionType
  bookingId?: string
}) {
  const { boarderId, mealDate, session, bookingId } = params
  const local = getLocalGuestMeals()
  const updated = local.map((b) => {
    if (
      (bookingId && b.id === bookingId) ||
      (boarderId && b.boarder_id === boarderId && b.meal_date === mealDate && b.session === session)
    ) {
      return { ...b, status: 'CANCELLED' as const }
    }
    return b
  })
  saveLocalGuestMeals(updated)

  if (isSupabaseConfigured) {
    try {
      if (bookingId && isUUID(bookingId)) {
        await supabase
          .from('guest_meal_bookings')
          .update({ status: 'CANCELLED', updated_at: new Date().toISOString() })
          .eq('id', bookingId)
      }

      if (boarderId && isUUID(boarderId)) {
        await supabase
          .from('guest_meal_bookings')
          .update({ status: 'CANCELLED', updated_at: new Date().toISOString() })
          .eq('boarder_id', boarderId)
          .eq('meal_date', mealDate)
          .eq('session', session)
          .eq('status', 'CONFIRMED')
      }
    } catch (err) {
      console.warn('Could not cancel guest meal booking on Supabase:', err)
    }
  }
}

async function upsertSingleGuestBooking(input: BookGuestMealInput): Promise<GuestMealBooking | null> {
  const dateStatus = getDateMealStatus(input.mealDate)
  const bypassActive = isCutoffBypassActive()

  if (dateStatus.isLockedForBoarder && !bypassActive && !input.isAdminOverride) {
    throw new Error('রাত ১০:০০ টার কাটঅফ সময় অতিক্রান্ত হওয়ায় গেস্ট মিল বুকিং করা সম্ভব নয়।')
  }

  if (input.guestCount <= 0) {
    await cancelSessionGuestBookings({
      boarderId: input.boarderId,
      mealDate: input.mealDate,
      session: input.session,
    })
    return null
  }

  const totalAmount = Number((input.guestCount * input.unitRate).toFixed(2))
  let finalId = `gmb-${Date.now()}-${input.session}`

  if (isSupabaseConfigured && isUUID(input.boarderId)) {
    try {
      const { data: existingRows } = await supabase
        .from('guest_meal_bookings')
        .select('id')
        .eq('boarder_id', input.boarderId)
        .eq('meal_date', input.mealDate)
        .eq('session', input.session)
        .eq('status', 'CONFIRMED')
        .limit(1)

      if (existingRows && existingRows.length > 0) {
        const existingId = existingRows[0].id
        const { data: updated, error: updErr } = await supabase
          .from('guest_meal_bookings')
          .update({
            guest_count: input.guestCount,
            unit_rate: input.unitRate,
            total_amount: totalAmount,
            remarks: input.remarks || null,
            updated_at: new Date().toISOString(),
          })
          .eq('id', existingId)
          .select('id')
          .single()

        if (!updErr && updated?.id) {
          finalId = updated.id
        }
      } else {
        const insertPayload: Record<string, any> = {
          boarder_id: input.boarderId,
          meal_date: input.mealDate,
          session: input.session,
          guest_count: input.guestCount,
          unit_rate: input.unitRate,
          total_amount: totalAmount,
          remarks: input.remarks || null,
          status: 'CONFIRMED',
        }
        if (isUUID(input.flatId)) {
          insertPayload.flat_id = input.flatId
        }

        const { data, error } = await supabase
          .from('guest_meal_bookings')
          .insert(insertPayload)
          .select('id')
          .single()

        if (!error && data?.id) {
          finalId = data.id
        }
      }
    } catch (err) {
      console.warn('Could not sync guest meal to Supabase:', err)
    }
  }

  const newBooking: GuestMealBooking = {
    id: finalId,
    boarder_id: input.boarderId,
    flat_id: input.flatId || null,
    meal_date: input.mealDate,
    session: input.session,
    guest_count: input.guestCount,
    unit_rate: input.unitRate,
    total_amount: totalAmount,
    remarks: input.remarks || null,
    status: 'CONFIRMED',
    created_at: new Date().toISOString(),
  }

  const currentLocal = getLocalGuestMeals().filter((b) => {
    if (
      b.boarder_id === input.boarderId &&
      b.meal_date === input.mealDate &&
      b.session === input.session
    ) {
      return false
    }
    return b.id !== finalId
  })
  saveLocalGuestMeals([newBooking, ...currentLocal])

  return newBooking
}

function invalidateAllGuestMealQueries(queryClient: ReturnType<typeof useQueryClient>) {
  queryClient.invalidateQueries({ queryKey: ['guest-meal-bookings'] })
  queryClient.invalidateQueries({ queryKey: ['boarder-meal-selections'] })
  queryClient.invalidateQueries({ queryKey: ['kitchen-meals-summary'] })
  queryClient.invalidateQueries({ queryKey: ['kitchen-flat-boarders'] })
  queryClient.invalidateQueries({ queryKey: ['boarder-guest-meals-detail'] })
  queryClient.invalidateQueries({ queryKey: ['boarder-detail-meal-selections'] })
  queryClient.invalidateQueries({ queryKey: ['owner-executive-dashboard'] })
  queryClient.invalidateQueries({ queryKey: ['monthly-meal-billing-preview'] })
  queryClient.invalidateQueries({ queryKey: ['boarder'] })
}

/**
 * Mutation to book new guest meals
 */
export function useBookGuestMealMutation() {
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: async (input: BookGuestMealInput) => {
      return upsertSingleGuestBooking(input)
    },
    onSuccess: () => {
      invalidateAllGuestMealQueries(queryClient)
    },
  })
}

/**
 * Mutation for Admin/Manager to synchronize (add/increase/decrease/cancel) guest meal counts
 * across Breakfast, Lunch, and Dinner on a specific date.
 */
export function useSyncBoarderGuestMealsMutation() {
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: async (input: SyncBoarderGuestMealsInput) => {
      const sessions: MealSessionType[] = ['BREAKFAST', 'LUNCH', 'DINNER']
      for (const session of sessions) {
        await upsertSingleGuestBooking({
          boarderId: input.boarderId,
          flatId: input.flatId,
          mealDate: input.mealDate,
          session,
          guestCount: Math.max(0, Number(input.guests[session]) || 0),
          unitRate: Number(input.rates[session]) || 0,
          remarks: input.remarks || 'এডমিন/ম্যানেজার কর্তৃক গেস্ট মিল',
          isAdminOverride: input.isAdminOverride ?? true,
        })
      }
      return { success: true }
    },
    onSuccess: () => {
      invalidateAllGuestMealQueries(queryClient)
    },
  })
}

/**
 * Mutation to cancel an existing guest meal booking
 */
export function useCancelGuestMealMutation() {
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: async (booking: GuestMealBooking & { isAdminOverride?: boolean }) => {
      const dateStatus = getDateMealStatus(booking.meal_date)
      const bypassActive = isCutoffBypassActive()

      if (dateStatus.isLockedForBoarder && !bypassActive && !booking.isAdminOverride) {
        throw new Error('কাটঅফ সময় অতিক্রান্ত হওয়ায় এই গেস্ট মিল বাতিল করা সম্ভব নয়।')
      }

      await cancelSessionGuestBookings({
        boarderId: booking.boarder_id,
        mealDate: booking.meal_date,
        session: booking.session,
        bookingId: booking.id,
      })
    },
    onSuccess: () => {
      invalidateAllGuestMealQueries(queryClient)
    },
  })
}
