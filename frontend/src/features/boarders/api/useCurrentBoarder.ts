import { useQuery } from '@tanstack/react-query'
import { supabase, isSupabaseConfigured } from '@/lib/supabaseClient'
import { useAuthStore } from '@/app/store/useAuthStore'
import { useMealBoardersList, type BoarderOption } from '@/features/meals/api/useMeals'
import { isPhoneMatch } from '@/utils/phone'

export interface FlatManagerContact {
  id?: string
  full_name: string | null
  phone_number: string | null
  role: string
  is_active?: boolean | null
}

/**
 * Picks the appropriate manager contact(s) assigned to a boarder's flat.
 * Priority: active MANAGER(s) assigned to the flat > ADMIN > SUPER_ADMIN > other staff.
 */
export function pickFlatAssignedManagers(profiles: FlatManagerContact[]): FlatManagerContact[] {
  const active = (profiles || []).filter((p) => p && p.is_active !== false && (p.full_name || p.phone_number))
  if (active.length === 0) return []

  const managers = active.filter((p) => p.role === 'MANAGER')
  if (managers.length > 0) return managers

  const admins = active.filter((p) => p.role === 'ADMIN')
  if (admins.length > 0) return [admins[0]]

  const superAdmins = active.filter((p) => p.role === 'SUPER_ADMIN')
  if (superAdmins.length > 0) return [superAdmins[0]]

  return [active[0]]
}

export function useCurrentBoarder() {
  const { profile } = useAuthStore()
  const isStaffRole = profile?.role === 'SUPER_ADMIN' || profile?.role === 'ADMIN' || profile?.role === 'MANAGER'
  const { data: boardersList = [], isLoading: isLoadingBoarders } = useMealBoardersList()

  // 1. Authoritative verification via security-definer RPC (bypasses RLS issues and self-heals user_id)
  const { data: seatData, isLoading: isLoadingSeat, refetch: refetchSeat } = useQuery({
    queryKey: ['boarder-seat-status', profile?.id, profile?.phone_number, profile?.email],
    enabled: Boolean(profile?.id && isSupabaseConfigured),
    queryFn: async () => {
      try {
        const { data, error } = await supabase.rpc('verify_boarder_seat_status', {
          p_user_id: profile?.id || null,
          p_phone: profile?.phone_number || null,
          p_email: profile?.email || null,
        })
        if (error) {
          console.warn('verify_boarder_seat_status warning:', error.message)
          return null
        }
        return data && data.length > 0 ? data[0] : null
      } catch (err) {
        console.warn('verify_boarder_seat_status exception:', err)
        return null
      }
    },
  })

  // 2. Match resident in boardersList if already loaded
  const matchedFromList = boardersList.find(
    (b) =>
      (seatData?.boarder_id && b.id === seatData.boarder_id) ||
      (profile?.id && (b.user_id === profile.id || b.id === profile.id)) ||
      (profile?.phone_number && isPhoneMatch(b.phone_number, profile.phone_number)) ||
      (profile?.full_name && b.full_name === profile.full_name)
  )

  const activeId = seatData?.boarder_id || matchedFromList?.id

  // 3. Query active allocation security_deposit directly
  const { data: activeAlloc } = useQuery({
    queryKey: ['boarder-active-allocation', activeId],
    enabled: Boolean(activeId && isSupabaseConfigured),
    queryFn: async () => {
      try {
        const { data } = await supabase
          .from('allocations')
          .select('id, monthly_rent, security_deposit, status, start_date, end_date, remarks, seat:seats(id, default_rent, room:rooms(id, flat_id))')
          .eq('boarder_id', activeId!)
          .eq('status', 'ACTIVE')
          .maybeSingle()
        return data
      } catch (err) {
        console.warn('active allocation query failed:', err)
        return null
      }
    },
  })

  // 4. Assemble currentBoarder with reliable seat, room & security deposit info
  let currentBoarder: BoarderOption | null = null

  if (seatData && seatData.has_active_seat && seatData.boarder_id) {
    const deposit = Number(activeAlloc?.security_deposit ?? matchedFromList?.security_deposit ?? 0)
    const allocRent = activeAlloc?.monthly_rent
    const isFreeStaffAlloc = allocRent !== undefined && allocRent !== null && Number(allocRent) === 0
    const seatDefaultRent = Number((activeAlloc as any)?.seat?.default_rent || 0)
    const resolvedRent = isFreeStaffAlloc
      ? 0
      : seatDefaultRent > 0
      ? seatDefaultRent
      : Number(seatData.monthly_rent || allocRent || matchedFromList?.monthly_rent || 0)

    currentBoarder = {
      id: seatData.boarder_id,
      user_id: profile?.id,
      full_name: seatData.boarder_name || profile?.full_name || 'বর্ডার',
      boarder_code: seatData.boarder_code || 'BDR',
      phone_number: profile?.phone_number || matchedFromList?.phone_number || '',
      photo_url: matchedFromList?.photo_url || profile?.avatar_url || null,
      seat_name: seatData.seat_name || seatData.seat_code || 'সিট বরাদ্দ',
      seat_code: seatData.seat_code || '',
      room_name: seatData.room_name || '',
      flat_id: matchedFromList?.flat_id || (activeAlloc as any)?.seat?.room?.flat_id || '',
      flat_name: seatData.flat_name || '',
      building_name: seatData.building_name || '',
      admission_date: matchedFromList?.admission_date || activeAlloc?.start_date || '',
      monthly_rent: resolvedRent,
      security_deposit: deposit,
      active_allocation: activeAlloc || (deposit > 0 ? { security_deposit: deposit } : undefined),
      status: (seatData.boarder_status as any) || 'ACTIVE',
    } as any
  } else if (!isSupabaseConfigured && matchedFromList) {
    currentBoarder = matchedFromList
  } else if (!isStaffRole && !isSupabaseConfigured && boardersList.length > 0) {
    currentBoarder = boardersList[0]
  }

  // True only if still verifying and supabase is enabled
  const isLoading = Boolean(isSupabaseConfigured && (isLoadingBoarders || (isLoadingSeat && !seatData)))

  return {
    currentBoarder,
    activeBoarderId: currentBoarder?.id,
    hasActiveSeat: Boolean(seatData ? seatData.has_active_seat : (!isSupabaseConfigured && currentBoarder)),
    isLoading,
    refetch: refetchSeat,
  }
}
