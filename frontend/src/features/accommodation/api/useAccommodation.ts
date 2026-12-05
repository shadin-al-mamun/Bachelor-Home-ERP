import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import dayjs from 'dayjs'
import { supabase, isSupabaseConfigured } from '@/lib/supabaseClient'
import type { Building, Flat, Room, Seat, SeatStatus } from '@/types/database'
import { useAuthStore } from '@/app/store/useAuthStore'
import { getDhakaTodayStr } from '@/utils/date'

// Initial baseline mock data mirrored from 20261015000007_seed_initial_data.sql
let mockBuildings: Building[] = [
  {
    id: '11111111-1111-1111-1111-111111111111',
    building_code: 'BLD-01',
    name: 'Bachelor Home (ব্যাচেলর হোম)',
    address: 'House 42, Road 11, Sector 4, Uttara, Dhaka-1230',
    status: 'ACTIVE',
    description: 'Primary modern hostel campus equipped with CCTV, WiFi, and dining hall.',
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  },
]

let mockFlats: Flat[] = [
  {
    id: '22222222-2222-2222-2222-222222222222',
    building_id: '11111111-1111-1111-1111-111111111111',
    flat_code: 'FLAT-2A',
    name: 'Flat 2A (ফ্ল্যাট ২-এ)',
    floor_number: 2,
    status: 'ACTIVE',
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  },
  {
    id: '22222222-2222-2222-2222-222222222223',
    building_id: '11111111-1111-1111-1111-111111111111',
    flat_code: 'FLAT-3B',
    name: 'Flat 3B (ফ্ল্যাট ৩-বি)',
    floor_number: 3,
    status: 'ACTIVE',
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  },
  {
    id: '22222222-2222-2222-2222-222222222224',
    building_id: '11111111-1111-1111-1111-111111111111',
    flat_code: 'FLAT-4C',
    name: 'Flat 4C (ফ্ল্যাট ৪-সি)',
    floor_number: 4,
    status: 'ACTIVE',
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  },
]

let mockRooms: Room[] = [
  {
    id: '33333333-3333-3333-3333-333333333333',
    flat_id: '22222222-2222-2222-2222-222222222222',
    room_code: 'ROOM-101',
    name: 'Room 101 (মাস্টার বেডরুম)',
    room_type: 'DELUXE',
    capacity: 3,
    status: 'ACTIVE',
    description: 'Spacious master bedroom with attached washroom, balcony, and personal lockers.',
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  },
  {
    id: '33333333-3333-3333-3333-333333333334',
    flat_id: '22222222-2222-2222-2222-222222222223',
    room_code: 'ROOM-201',
    name: 'Room 201 (স্ট্যান্ডার্ড রুম)',
    room_type: 'STANDARD',
    capacity: 2,
    status: 'ACTIVE',
    description: 'Cozy standard room with study tables and wardrobe.',
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  },
  {
    id: '33333333-3333-3333-3333-333333333335',
    flat_id: '22222222-2222-2222-2222-222222222224',
    room_code: 'ROOM-301',
    name: 'Room 301 (প্রিমিয়াম ব্যালকনি রুম)',
    room_type: 'DELUXE',
    capacity: 2,
    status: 'ACTIVE',
    description: 'Premium room with scenic road view balcony and air conditioning.',
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  },
]

let mockSeats: (Seat & { room_name?: string; flat_name?: string; room?: Room })[] = [
  {
    id: '44444444-4444-4444-4444-444444444441',
    room_id: '33333333-3333-3333-3333-333333333333',
    seat_code: 'S-101-A',
    seat_name: 'Seat S-101-A (উইন্ডো সিট)',
    seat_type: 'SINGLE_BED',
    default_rent: 4500,
    status: 'OCCUPIED',
    allocation_id: '55555555-5555-5555-5555-555555555551',
    occupant_name: 'তানভীর আহমেদ',
    occupant_code: 'BDR-2026-101',
    occupant_id: '66666666-6666-6666-6666-666666666661',
    occupant_rent: 4500,
    description: 'East facing window corner bed with reading lamp and power socket.',
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  },
  {
    id: '44444444-4444-4444-4444-444444444442',
    room_id: '33333333-3333-3333-3333-333333333333',
    seat_code: 'S-101-B',
    seat_name: 'Seat S-101-B (মিডল সিট)',
    seat_type: 'SINGLE_BED',
    default_rent: 4200,
    status: 'AVAILABLE',
    description: 'Middle single bed with dedicated under-bed storage drawer.',
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  },
  {
    id: '44444444-4444-4444-4444-444444444443',
    room_id: '33333333-3333-3333-3333-333333333333',
    seat_code: 'S-101-C',
    seat_name: 'Seat S-101-C (ওয়াল সাইড সিট)',
    seat_type: 'SINGLE_BED',
    default_rent: 4200,
    status: 'MAINTENANCE',
    description: 'Wall side single bed under maintenance.',
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  },
  {
    id: '44444444-4444-4444-4444-444444444444',
    room_id: '33333333-3333-3333-3333-333333333334',
    seat_code: 'S-201-A',
    seat_name: 'Seat S-201-A (উইন্ডো সিট)',
    seat_type: 'SINGLE_BED',
    default_rent: 4000,
    status: 'AVAILABLE',
    description: 'South facing bright window single bed.',
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  },
  {
    id: '44444444-4444-4444-4444-444444444445',
    room_id: '33333333-3333-3333-3333-333333333334',
    seat_code: 'S-201-B',
    seat_name: 'Seat S-201-B (ডোর সাইড সিট)',
    seat_type: 'SINGLE_BED',
    default_rent: 3800,
    status: 'OCCUPIED',
    occupant_name: 'রাকিবুল হাসান',
    description: 'Standard single bed with locker.',
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  },
  {
    id: '44444444-4444-4444-4444-444444444446',
    room_id: '33333333-3333-3333-3333-333333333335',
    seat_code: 'S-301-A',
    seat_name: 'Seat S-301-A (ব্যালকনি সিট)',
    seat_type: 'SINGLE_BED',
    default_rent: 4800,
    status: 'AVAILABLE',
    description: 'Deluxe single bed right beside balcony access.',
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  },
  {
    id: '44444444-4444-4444-4444-444444444447',
    room_id: '33333333-3333-3333-3333-333333333335',
    seat_code: 'S-301-B',
    seat_name: 'Seat S-301-B (মাস্টার সিট)',
    seat_type: 'SINGLE_BED',
    default_rent: 4800,
    status: 'AVAILABLE',
    description: 'Corner spacious single bed.',
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  },
]

// 1. BUILDINGS
export function useBuildings() {
  const { profile, assignedFlats, assignedBuildings } = useAuthStore()
  const isManager = profile?.role === 'MANAGER'

  return useQuery({
    queryKey: ['buildings', isManager, assignedBuildings, assignedFlats],
    queryFn: async (): Promise<Building[]> => {
      let list: Building[] = []
      if (!isSupabaseConfigured) {
        list = [...mockBuildings]
      } else {
        const { data, error } = await supabase
          .from('buildings')
          .select('*')
          .order('name', { ascending: true })

        if (error) {
          console.warn('buildings fetch failed:', error.message)
          list = []
        } else {
          list = (data || []) as Building[]
        }
      }

      // If user is a manager, only return buildings containing their assigned flats
      if (isManager) {
        if (assignedBuildings.length > 0) {
          list = list.filter((b) => assignedBuildings.includes(b.id))
        } else if (assignedFlats.length > 0) {
          if (!isSupabaseConfigured) {
            const bIds = new Set(
              mockFlats
                .filter((f) => assignedFlats.includes(f.id))
                .map((f) => f.building_id)
                .filter(Boolean)
            )
            list = list.filter((b) => bIds.has(b.id))
          } else {
            try {
              const { data: flatsData } = await supabase
                .from('flats')
                .select('building_id')
                .in('id', assignedFlats)
              const bIds = new Set((flatsData || []).map((f: any) => f.building_id).filter(Boolean))
              list = list.filter((b) => bIds.has(b.id))
            } catch {
              // fallback
            }
          }
        } else {
          return []
        }
      }

      return list
    },
  })
}

export function useCreateBuilding() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (building: Partial<Building>) => {
      if (!isSupabaseConfigured) {
        const newBuilding: Building = {
          id: crypto.randomUUID(),
          building_code: building.building_code || 'BLD-' + Math.floor(100 + Math.random() * 900),
          name: building.name || 'New Building',
          address: building.address || 'Dhaka',
          status: building.status || 'ACTIVE',
          description: building.description,
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        }
        mockBuildings = [newBuilding, ...mockBuildings]
        return newBuilding
      }

      const { data, error } = await supabase
        .from('buildings')
        .insert(building)
        .select()
        .single()

      if (error) throw error
      return data
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['buildings'] })
      queryClient.invalidateQueries({ queryKey: ['accommodation'] })
    },
  })
}

export function useUpdateBuilding() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async ({ id, ...updates }: Partial<Building> & { id: string }) => {
      if (!isSupabaseConfigured) {
        mockBuildings = mockBuildings.map((b) =>
          b.id === id ? { ...b, ...updates, updated_at: new Date().toISOString() } : b
        )
        const updated = mockBuildings.find((b) => b.id === id)
        return updated as Building
      }

      const { data, error } = await supabase
        .from('buildings')
        .update(updates)
        .eq('id', id)
        .select()
        .single()

      if (error) throw error
      return data as Building
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['buildings'] })
      queryClient.invalidateQueries({ queryKey: ['flats'] })
      queryClient.invalidateQueries({ queryKey: ['accommodation'] })
      queryClient.invalidateQueries({ queryKey: ['seats'] })
    },
  })
}

// 2. FLATS
export function useFlats(buildingId?: string) {
  const { profile, assignedFlats } = useAuthStore()
  const isManager = profile?.role === 'MANAGER'

  return useQuery({
    queryKey: ['flats', buildingId, isManager, assignedFlats],
    queryFn: async (): Promise<Flat[]> => {
      let list: Flat[] = []
      if (!isSupabaseConfigured) {
        list = buildingId ? mockFlats.filter((f) => f.building_id === buildingId) : [...mockFlats]
      } else {
        let query = supabase.from('flats').select('*, building:buildings(*)')
        if (buildingId) {
          query = query.eq('building_id', buildingId)
        }
        const { data, error } = await query.order('name', { ascending: true })
        if (error) {
          console.warn('flats fetch failed:', error.message)
          list = []
        } else {
          list = (data || []) as Flat[]
        }
      }

      if (isManager) {
        list = list.filter((f) => assignedFlats.includes(f.id))
      }

      return list
    },
  })
}

export function useCreateFlat() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (flat: Partial<Flat>) => {
      if (!isSupabaseConfigured) {
        const newFlat: Flat = {
          id: crypto.randomUUID(),
          building_id: flat.building_id || mockBuildings[0].id,
          flat_code: flat.flat_code || 'FLAT-' + Math.floor(10 + Math.random() * 90),
          name: flat.name || 'New Flat',
          floor_number: flat.floor_number || 1,
          status: flat.status || 'ACTIVE',
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        }
        mockFlats = [newFlat, ...mockFlats]
        return newFlat
      }

      const { data, error } = await supabase
        .from('flats')
        .insert(flat)
        .select()
        .single()

      if (error) throw error
      return data
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['flats'] })
      queryClient.invalidateQueries({ queryKey: ['accommodation'] })
    },
  })
}

export function useUpdateFlat() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async ({ id, ...updates }: Partial<Flat> & { id: string }) => {
      if (!isSupabaseConfigured) {
        mockFlats = mockFlats.map((f) =>
          f.id === id ? { ...f, ...updates, updated_at: new Date().toISOString() } : f
        )
        const updated = mockFlats.find((f) => f.id === id)
        return updated as Flat
      }

      const { data, error } = await supabase
        .from('flats')
        .update(updates)
        .eq('id', id)
        .select()
        .single()

      if (error) throw error
      return data as Flat
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['flats'] })
      queryClient.invalidateQueries({ queryKey: ['rooms'] })
      queryClient.invalidateQueries({ queryKey: ['seats'] })
      queryClient.invalidateQueries({ queryKey: ['accommodation'] })
    },
  })
}

// 3. ROOMS
export function useRooms(flatId?: string) {
  const { profile, assignedFlats } = useAuthStore()
  const isManager = profile?.role === 'MANAGER'

  return useQuery({
    queryKey: ['rooms', flatId, isManager, assignedFlats],
    queryFn: async (): Promise<Room[]> => {
      let list: Room[] = []
      if (!isSupabaseConfigured) {
        list = flatId ? mockRooms.filter((r) => r.flat_id === flatId) : [...mockRooms]
      } else {
        let query = supabase.from('rooms').select('*, flat:flats(*)')
        if (flatId) {
          query = query.eq('flat_id', flatId)
        }
        const { data, error } = await query.order('name', { ascending: true })
        if (error) {
          console.warn('rooms fetch failed:', error.message)
          list = []
        } else {
          list = (data || []) as Room[]
        }
      }

      if (isManager) {
        list = list.filter((r) => r.flat_id && assignedFlats.includes(r.flat_id))
      }

      return list
    },
  })
}

export function useCreateRoom() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (room: Partial<Room>) => {
      if (!isSupabaseConfigured) {
        const newRoom: Room = {
          id: crypto.randomUUID(),
          flat_id: room.flat_id || mockFlats[0].id,
          room_code: room.room_code || 'ROOM-' + Math.floor(100 + Math.random() * 900),
          name: room.name || 'New Room',
          room_type: room.room_type || 'STANDARD',
          capacity: room.capacity || 2,
          status: room.status || 'ACTIVE',
          description: room.description,
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        }
        mockRooms = [newRoom, ...mockRooms]
        return newRoom
      }

      const insertPayload = { ...room }
      const { data, error } = await supabase
        .from('rooms')
        .insert(insertPayload)
        .select()
        .single()

      if (error) {
        // If unique constraint violation occurs (code 23505), auto-append suffix so save never fails
        if (error.code === '23505' && insertPayload.room_code) {
          const fallbackCode = `${insertPayload.room_code}-${Math.floor(10 + Math.random() * 90)}`
          const retry = await supabase
            .from('rooms')
            .insert({ ...insertPayload, room_code: fallbackCode })
            .select()
            .single()
          if (!retry.error && retry.data) return retry.data
        }
        throw error
      }
      return data
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['rooms'] })
    },
  })
}

export function useUpdateRoom() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async ({ id, ...updates }: Partial<Room> & { id: string }) => {
      if (!isSupabaseConfigured) {
        mockRooms = mockRooms.map((r) =>
          r.id === id ? { ...r, ...updates, updated_at: new Date().toISOString() } : r
        )
        const updated = mockRooms.find((r) => r.id === id)
        return updated as Room
      }

      const { data, error } = await supabase
        .from('rooms')
        .update(updates)
        .eq('id', id)
        .select()
        .single()

      if (error) {
        // If unique constraint violation occurs (code 23505), auto-append suffix
        if (error.code === '23505' && updates.room_code) {
          const fallbackCode = `${updates.room_code}-${Math.floor(10 + Math.random() * 90)}`
          const retry = await supabase
            .from('rooms')
            .update({ ...updates, room_code: fallbackCode })
            .eq('id', id)
            .select()
            .single()
          if (!retry.error && retry.data) return retry.data as Room
        }
        throw error
      }
      return data as Room
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['rooms'] })
      queryClient.invalidateQueries({ queryKey: ['seats'] })
    },
  })
}

// 4. SEATS
export interface SeatFilterParams {
  buildingId?: string
  flatId?: string
  roomId?: string
  status?: string
}

// Helper to safely extract boarder object whether Supabase PostgREST returned it as an object or array
export function getBoarderObj(alloc: any) {
  if (!alloc) return null
  if (Array.isArray(alloc.boarder)) return alloc.boarder[0] || null
  return alloc.boarder || null
}

// Helper to resolve current active occupant, departure notice, and upcoming future allocation
export function enrichSeatAllocations(s: any, todayStr?: string) {
  const today = todayStr || getDhakaTodayStr()
  const rawAllocs: any[] = Array.isArray(s.allocations) ? s.allocations : []

  // Normalize all allocations so that .boarder is consistently an object (or null)
  const allAllocs = rawAllocs.map((a: any) => {
    const bObj = getBoarderObj(a)
    return {
      ...a,
      boarder: bObj,
    }
  })

  // 1. Upcoming / advance booking: starts strictly in the future (after today)
  const upcomingAlloc = allAllocs
    .filter((a: any) => a.start_date && a.start_date > today && a.status !== 'CANCELLED' && a.status !== 'ENDED')
    .sort((a: any, b: any) => (a.start_date > b.start_date ? 1 : -1))[0] || null

  // 2. Remaining allocations on this seat (excluding the upcoming booking):
  const otherAllocs = allAllocs.filter((a: any) => a.id !== upcomingAlloc?.id)

  // Current resident today:
  // Must have started on or before today, and must NOT have ended before today!
  // (i.e. end_date is null or end_date >= today).
  // Status must be ACTIVE (or future notice where end_date >= today).
  // Linked boarder must not have departed before today (leaving_date >= today if set, status !== 'LEFT')
  const currentAlloc =
    otherAllocs.find((a: any) => {
      const b = a.boarder
      if (a.status === 'CANCELLED' && (!a.end_date || a.end_date < today)) return false
      if (a.end_date && a.end_date < today) return false
      if (b?.leaving_date && b.leaving_date < today) return false
      if (b?.status === 'LEFT' && (!b?.leaving_date || b.leaving_date < today)) return false
      const started = !a.start_date || a.start_date <= today
      const notEnded = !a.end_date || a.end_date >= today
      const boarderNotLeft = !b?.leaving_date || b.leaving_date >= today
      const boarderActive = !b?.status || b.status === 'ACTIVE' || (b.leaving_date && b.leaving_date >= today)
      return a.status === 'ACTIVE' && started && notEnded && boarderNotLeft && boarderActive
    }) ||
    otherAllocs.find((a: any) => {
      const b = a.boarder
      if (a.status === 'CANCELLED' && (!a.end_date || a.end_date < today)) return false
      if (a.end_date && a.end_date < today) return false
      if (b?.leaving_date && b.leaving_date < today) return false
      if (b?.status === 'LEFT' && (!b?.leaving_date || b.leaving_date < today)) return false
      const started = !a.start_date || a.start_date <= today
      const notEnded = !a.end_date || a.end_date >= today
      const boarderNotLeft = !b?.leaving_date || b.leaving_date >= today
      return started && notEnded && boarderNotLeft
    }) ||
    otherAllocs.find((a: any) => {
      const b = a.boarder
      if (a.end_date && a.end_date < today) return false
      if (b?.leaving_date && b.leaving_date < today) return false
      if (b?.status === 'LEFT' && (!b?.leaving_date || b.leaving_date < today)) return false
      const notEnded = !a.end_date || a.end_date >= today
      const boarderNotLeft = !b?.leaving_date || b.leaving_date >= today
      return notEnded && boarderNotLeft
    }) ||
    null

  // Primary allocation is the current resident living in the seat today
  const primaryAlloc = currentAlloc
  const currentBoarder = primaryAlloc?.boarder || null

  // Vacate date is ONLY valid if the resident is currently residing and scheduled to vacate today or in the future
  const rawVacateDate =
    primaryAlloc?.end_date ||
    currentBoarder?.leaving_date ||
    (s.vacate_date && s.vacate_date >= today ? s.vacate_date : null) ||
    null

  const vacateDate = rawVacateDate && rawVacateDate >= today ? rawVacateDate : null

  // Has notice to vacate: ONLY true if there IS a current occupant and their vacate date is today or future!
  const hasNotice = Boolean(
    primaryAlloc &&
    vacateDate &&
    vacateDate >= today &&
    (primaryAlloc.cancellation_reason || (primaryAlloc.end_date && primaryAlloc.end_date >= today) || (currentBoarder?.leaving_date && currentBoarder.leaving_date >= today) || Boolean(s.has_notice_to_vacate))
  )

  let vacantFromDate: string | null = null
  if (hasNotice && vacateDate) {
    vacantFromDate = dayjs(vacateDate).add(1, 'day').format('YYYY-MM-DD')
  }

  // Determine effective seat status
  let effectiveStatus = s.status
  if (s.status !== 'MAINTENANCE' && s.status !== 'INACTIVE') {
    if (primaryAlloc) {
      effectiveStatus = 'OCCUPIED'
    } else if (upcomingAlloc) {
      effectiveStatus = s.status === 'AVAILABLE' ? 'AVAILABLE' : 'OCCUPIED'
    } else {
      effectiveStatus = 'AVAILABLE'
    }
  }

  // Extract occupant details (strictly null if no current resident living today)
  const occupantName = primaryAlloc ? (currentBoarder?.full_name || primaryAlloc.boarder_name || s.occupant_name || null) : null
  const occupantCode = primaryAlloc ? (currentBoarder?.boarder_code || primaryAlloc.boarder_code || s.occupant_code || null) : null
  const occupantId = primaryAlloc ? (currentBoarder?.id || primaryAlloc.boarder_id || s.occupant_id || null) : null

  const upcomingBoarder = upcomingAlloc?.boarder || null
  const upcomingOccupantName = upcomingAlloc ? (upcomingBoarder?.full_name || upcomingAlloc.boarder_name || s.upcoming_occupant_name || null) : null
  const upcomingOccupantCode = upcomingAlloc ? (upcomingBoarder?.boarder_code || upcomingAlloc.boarder_code || s.upcoming_occupant_code || null) : null
  const upcomingOccupantId = upcomingAlloc ? (upcomingBoarder?.id || upcomingAlloc.boarder_id || s.upcoming_occupant_id || null) : null
  const upcomingStartDate = upcomingAlloc?.start_date || s.upcoming_start_date || null

  // Check if occupied by hostel staff (0 rent or staff designation)
  const isStaffOccupant = Boolean(
    (primaryAlloc && (
      Number(primaryAlloc.monthly_rent) === 0 ||
      primaryAlloc.remarks?.includes('স্টাফ') ||
      primaryAlloc.remarks?.includes('কর্মচারী') ||
      primaryAlloc.remarks?.toLowerCase().includes('staff') ||
      currentBoarder?.institution?.includes('স্টাফ') ||
      currentBoarder?.institution?.includes('কর্মচারী')
    )) ||
    (occupantCode && occupantCode.startsWith('STF-')) ||
    (primaryAlloc && Number(primaryAlloc.monthly_rent) === 0)
  )

  const resolvedRent = primaryAlloc !== null && primaryAlloc !== undefined
    ? Number(primaryAlloc.monthly_rent)
    : (s.occupant_rent !== undefined && s.occupant_rent !== null ? Number(s.occupant_rent) : s.default_rent)

  return {
    ...s,
    status: effectiveStatus,
    active_allocation: primaryAlloc || upcomingAlloc || null,
    allocation_id: primaryAlloc?.id || upcomingAlloc?.id || null,
    occupant_name: occupantName,
    occupant_code: occupantCode,
    occupant_id: occupantId,
    occupant_rent: resolvedRent,
    occupant_start_date: primaryAlloc?.start_date || null,
    is_staff: isStaffOccupant,

    // Notice to vacate details
    has_notice_to_vacate: hasNotice,
    vacate_date: vacateDate,
    vacant_from_date: vacantFromDate,
    cancellation_reason: hasNotice ? (primaryAlloc?.cancellation_reason || s.cancellation_reason || null) : null,

    // Upcoming allocation details
    has_upcoming_allocation: Boolean(upcomingAlloc) || Boolean(s.has_upcoming_allocation),
    upcoming_allocation: upcomingAlloc || s.upcoming_allocation || null,
    upcoming_occupant_name: upcomingOccupantName,
    upcoming_occupant_code: upcomingOccupantCode,
    upcoming_occupant_id: upcomingOccupantId,
    upcoming_start_date: upcomingStartDate,
  }
}

export function useSeats(params?: SeatFilterParams) {
  const { profile, assignedFlats } = useAuthStore()
  const isManager = profile?.role === 'MANAGER'

  return useQuery({
    queryKey: ['seats', params, isManager, assignedFlats],
    staleTime: 60 * 1000,
    gcTime: 5 * 60 * 1000,
    queryFn: async () => {

      let results: any[] = []

      if (!isSupabaseConfigured) {
        results = mockSeats.map((s) => {
          const enriched = enrichSeatAllocations(s)
          const r = mockRooms.find((rm) => rm.id === s.room_id)
          const f = mockFlats.find((fl) => fl.id === r?.flat_id)
          const b = mockBuildings.find((bl) => bl.id === f?.building_id)
          return {
            ...enriched,
            room: r ? { ...r, flat: f ? { ...f, building: b } : undefined } : undefined,
          }
        })
        if (params?.roomId) {
          results = results.filter((s) => s.room_id === params.roomId)
        }
        if (params?.status && params.status !== 'ALL') {
          if (params.status === 'NOTICE') {
            results = results.filter((s: any) => s.has_notice_to_vacate)
          } else {
            results = results.filter((s) => s.status === params.status)
          }
        }
      } else {
        let query = supabase
          .from('seats')
          .select(`
            *,
            room:rooms (
              id, name, room_code, flat_id,
              flat:flats (
                id, name, flat_code, floor_number,
                building:buildings (id, name)
              )
            ),
            allocations (
              id, status, monthly_rent, security_deposit, start_date, end_date, cancellation_reason, boarder_id,
              boarder:boarders (id, full_name, boarder_code, phone_number, status, leaving_date)
            )
          `)

        if (params?.roomId) {
          query = query.eq('room_id', params.roomId)
        }
        if (params?.status && params.status !== 'ALL' && params.status !== 'NOTICE') {
          query = query.eq('status', params.status)
        }

        const { data, error } = await query.order('seat_code', { ascending: true })
        if (error) {
          console.warn('seats fetch failed:', error.message)
          results = []
        } else {
          results = (data || []).map((s: any) => enrichSeatAllocations(s))
          if (params?.status === 'NOTICE') {
            results = results.filter((s: any) => s.has_notice_to_vacate)
          }
        }
      }

      if (isManager) {
        results = results.filter((s) => {
          const fId = s.room?.flat_id || s.room?.flat?.id
          return fId ? assignedFlats.includes(fId) : false
        })
      }

      return results
    },
  })
}

export function useCreateSeat() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (seat: Partial<Seat>) => {
      if (!isSupabaseConfigured) {
        const newSeat = {
          id: crypto.randomUUID(),
          room_id: seat.room_id || mockRooms[0].id,
          seat_code: seat.seat_code || 'S-' + Math.floor(100 + Math.random() * 900),
          seat_name: seat.seat_name || 'Seat',
          seat_type: seat.seat_type || 'SINGLE_BED',
          default_rent: seat.default_rent || 4000,
          status: seat.status || 'AVAILABLE',
          description: seat.description,
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        }
        mockSeats = [newSeat, ...mockSeats]
        return newSeat
      }

      const insertPayload = { ...seat }
      const { data, error } = await supabase
        .from('seats')
        .insert(insertPayload)
        .select()
        .single()

      if (error) {
        // If unique constraint violation occurs (code 23505), auto-append suffix so save never fails
        if (error.code === '23505' && insertPayload.seat_code) {
          const fallbackCode = `${insertPayload.seat_code}-${Math.floor(10 + Math.random() * 90)}`
          const retry = await supabase
            .from('seats')
            .insert({ ...insertPayload, seat_code: fallbackCode })
            .select()
            .single()
          if (!retry.error && retry.data) return retry.data
        }
        throw error
      }
      return data
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['seats'] })
    },
  })
}

export function useUpdateSeat() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async ({ id, ...updates }: Partial<Seat> & { id: string }) => {
      if (!isSupabaseConfigured) {
        mockSeats = mockSeats.map((s) =>
          s.id === id ? { ...s, ...updates, updated_at: new Date().toISOString() } : s
        )
        const updated = mockSeats.find((s) => s.id === id)
        return updated as Seat
      }

      const { data, error } = await supabase
        .from('seats')
        .update(updates)
        .eq('id', id)
        .select()
        .single()

      if (error) {
        if (error.code === '23505' && updates.seat_code) {
          const fallbackCode = `${updates.seat_code}-${Math.floor(10 + Math.random() * 90)}`
          const retry = await supabase
            .from('seats')
            .update({ ...updates, seat_code: fallbackCode })
            .eq('id', id)
            .select()
            .single()
          if (!retry.error && retry.data) return retry.data as Seat
        }
        throw error
      }

      // Keep active non-staff allocations synchronized when seat default_rent changes
      if (updates.default_rent !== undefined && Number(updates.default_rent) > 0) {
        try {
          const { data: activeAllocs } = await supabase
            .from('allocations')
            .select('id, monthly_rent, remarks, boarder:boarders(boarder_code)')
            .eq('seat_id', id)
            .eq('status', 'ACTIVE')

          const idsToSync = (activeAllocs || [])
            .filter((a: any) => {
              const rent = Number(a.monthly_rent) || 0
              const remarks = String(a.remarks || '')
              const code = String(a.boarder?.boarder_code || '')
              const isStaff =
                rent <= 0 ||
                remarks.includes('কর্মচারী') ||
                remarks.includes('স্টাফ') ||
                remarks.toLowerCase().includes('staff') ||
                code.startsWith('STF-')
              return !isStaff && rent !== Number(updates.default_rent)
            })
            .map((a: any) => a.id)

          if (idsToSync.length > 0) {
            await supabase
              .from('allocations')
              .update({
                monthly_rent: Number(updates.default_rent),
                updated_at: new Date().toISOString(),
              })
              .in('id', idsToSync)
          }
        } catch (syncErr) {
          console.warn('Could not sync active allocation monthly_rent on seat update:', syncErr)
        }
      }

      return data as Seat
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['seats'] })
      queryClient.invalidateQueries({ queryKey: ['boarders'] })
      queryClient.invalidateQueries({ queryKey: ['boarder-seat-status'] })
      queryClient.invalidateQueries({ queryKey: ['boarder-active-allocation'] })
      queryClient.invalidateQueries({ queryKey: ['meal-boarders'] })
    },
  })
}

export function useUpdateSeatStatus() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async ({ seatId, status }: { seatId: string; status: SeatStatus }) => {
      if (!isSupabaseConfigured) {
        mockSeats = mockSeats.map((s) => (s.id === seatId ? { ...s, status } : s))
        return { success: true }
      }

      const { error } = await supabase
        .from('seats')
        .update({ status })
        .eq('id', seatId)

      if (error) throw error
      return { success: true }
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['seats'] })
    },
  })
}

// ============================================================
// COMPOSITE HOOK: Full hierarchy for seat selection modals
// ============================================================

export interface RoomWithSeats {
  id: string
  room_code: string
  name: string
  room_type: string
  capacity: number
  status: string
  seats: (Seat & { occupant_name?: string | null })[]
}

export interface FlatWithRooms {
  id: string
  flat_code: string
  name: string
  floor_number?: number | null
  status: string
  rooms: RoomWithSeats[]
}

export interface BuildingWithFlats {
  id: string
  building_code: string
  name: string
  address: string
  status: string
  flats: FlatWithRooms[]
}

export function useAccommodation() {
  return useQuery({
    queryKey: ['accommodation', 'hierarchy'],
    staleTime: 60 * 1000,
    gcTime: 5 * 60 * 1000,
    queryFn: async (): Promise<BuildingWithFlats[]> => {

      if (!isSupabaseConfigured) {
        return mockBuildings.map((b) => ({
          ...b,
          flats: mockFlats
            .filter((f) => f.building_id === b.id)
            .map((f) => ({
              ...f,
              rooms: mockRooms
                .filter((r) => r.flat_id === f.id)
                .map((r) => ({
                  ...r,
                  seats: mockSeats
                    .filter((s) => s.room_id === r.id)
                    .map((s) => enrichSeatAllocations(s)),
                })),
            })),
        }))
      }

      const { data, error } = await supabase
        .from('buildings')
        .select(`
          *,
          flats (
            *,
            rooms (
              *,
              seats (
                *,
                allocations (
                  id, status, monthly_rent, security_deposit, start_date, end_date, cancellation_reason, boarder_id,
                  boarder:boarders (id, full_name, boarder_code, phone_number, status, leaving_date)
                )
              )
            )
          )
        `)
        .order('name', { ascending: true })

      if (error) {
        console.warn('useAccommodation hierarchy fetch failed, falling back to mock:', error.message)
        return mockBuildings.map((b) => ({
          ...b,
          flats: mockFlats
            .filter((f) => f.building_id === b.id)
            .map((f) => ({
              ...f,
              rooms: mockRooms
                .filter((r) => r.flat_id === f.id)
                .map((r) => ({
                  ...r,
                  seats: mockSeats
                    .filter((s) => s.room_id === r.id)
                    .map((s) => enrichSeatAllocations(s)),
                })),
            })),
        }))
      }

      return (data || []).map((b: any) => ({
        ...b,
        flats: (b.flats || []).map((f: any) => ({
          ...f,
          rooms: (f.rooms || []).map((r: any) => ({
            ...r,
            seats: (r.seats || []).map((s: any) => enrichSeatAllocations(s)),
          })),
        })),
      })) as BuildingWithFlats[]
    },
  })
}

