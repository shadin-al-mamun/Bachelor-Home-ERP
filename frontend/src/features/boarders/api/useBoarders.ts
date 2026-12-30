import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { supabase, isSupabaseConfigured } from '@/lib/supabaseClient'
import type { Boarder, BoarderStatus, AllocationStatus, AllocationHistory, BoarderCharge } from '@/types/database'
import { useAuthStore } from '@/app/store/useAuthStore'
import { filterBoardersForManager } from '@/utils/managerScoping'
import { getDhakaTodayStr } from '@/utils/date'
import { reconcileBoarderChargesAndLedger } from '@/utils/receiptClassification'
import {
  normalizePhoneTrailing10,
  resolveStrictAllocationsForBoarder,
  deduplicateBoarderRows,
} from '@/utils/boarderDeduplication'

export interface BoarderWithRelations extends Boarder {
  active_allocation?: {
    id: string
    boarder_id: string
    seat_id: string
    monthly_rent: number
    security_deposit: number
    start_date: string
    end_date?: string | null
    status: AllocationStatus
    cancellation_reason?: string | null
    is_notice_pending?: boolean
    is_upcoming?: boolean
    vacate_date?: string | null
    created_at?: string
    updated_at?: string
    seat?: {
      id: string
      seat_code: string
      seat_name: string
      default_rent: number
      room?: {
        id: string
        room_code: string
        name: string
        flat?: {
          id: string
          flat_code: string
          name: string
          floor_number?: number
          building?: {
            id: string
            name: string
          }
        }
      }
    }
  } | null
  allocation_history?: (AllocationHistory & {
    previous_seat_code?: string
    new_seat_code?: string
  })[]
  charges?: BoarderCharge[]
  total_billed?: number
  total_due?: number
  total_paid?: number
  advance_balance?: number
  deposit_paid?: number
  deposit_held?: number
  deposit_receipts?: any[]
  meal_summary?: {
    total_meals: number
    estimated_meal_cost: number
    active_today: {
      breakfast: boolean
      lunch: boolean
      dinner: boolean
    }
  }
}

// Self-heal: Synchronize departure notices and auto-expire departed boarders & allocations
let isSyncingNotices = false
export async function syncDepartureNoticeAllocations() {
  if (!isSupabaseConfigured || isSyncingNotices) return
  isSyncingNotices = true

  try {
    const today = getDhakaTodayStr()

    // 1. Try authoritative RPC fn_expire_past_departure_notices first
    try {
      await supabase.rpc('fn_expire_past_departure_notices')
    } catch {
      // Fall through to client-side self-heal queries below
    }

    // 2. Client-side self-heal: Expire any past departure notices (< today)
    // Find all allocations that were ACTIVE but whose end_date has passed (< today)
    const { data: expiredAllocs } = await supabase
      .from('allocations')
      .select('id, seat_id, boarder_id')
      .eq('status', 'ACTIVE')
      .lt('end_date', today)

    if (expiredAllocs && expiredAllocs.length > 0) {
      for (const alloc of expiredAllocs) {
        // Mark allocation as ENDED
        await supabase
          .from('allocations')
          .update({ status: 'ENDED', updated_at: new Date().toISOString() })
          .eq('id', alloc.id)

        // Mark boarder as LEFT if leaving_date < today AND they have no other active allocation
        if (alloc.boarder_id) {
          const { data: boarderOpenAllocs } = await supabase
            .from('allocations')
            .select('id')
            .eq('boarder_id', alloc.boarder_id)
            .eq('status', 'ACTIVE')
            .or(`end_date.is.null,end_date.gte.${today}`)
            .limit(1)

          if (!boarderOpenAllocs || boarderOpenAllocs.length === 0) {
            await supabase
              .from('boarders')
              .update({ status: 'LEFT', updated_at: new Date().toISOString() })
              .eq('id', alloc.boarder_id)
          }
        }

        // Release seat to AVAILABLE if no other active allocation exists today
        if (alloc.seat_id) {
          const { data: otherActive } = await supabase
            .from('allocations')
            .select('id')
            .eq('seat_id', alloc.seat_id)
            .eq('status', 'ACTIVE')
            .or(`end_date.is.null,end_date.gte.${today}`)

          if (!otherActive || otherActive.length === 0) {
            await supabase
              .from('seats')
              .update({ status: 'AVAILABLE', updated_at: new Date().toISOString() })
              .eq('id', alloc.seat_id)
          }
        }
      }
    }

    // 3. Find any boarders with leaving_date < today still marked ACTIVE (only expire if no active allocation remains)
    const { data: expiredBoarders } = await supabase
      .from('boarders')
      .select('id')
      .eq('status', 'ACTIVE')
      .lt('leaving_date', today)

    if (expiredBoarders && expiredBoarders.length > 0) {
      for (const b of expiredBoarders) {
        const { data: openAllocs } = await supabase
          .from('allocations')
          .select('id')
          .eq('boarder_id', b.id)
          .eq('status', 'ACTIVE')
          .or(`end_date.is.null,end_date.gte.${today}`)
          .limit(1)

        if (openAllocs && openAllocs.length > 0) {
          await supabase
            .from('boarders')
            .update({ leaving_date: null, updated_at: new Date().toISOString() })
            .eq('id', b.id)
        } else {
          await supabase
            .from('boarders')
            .update({ status: 'LEFT', updated_at: new Date().toISOString() })
            .eq('id', b.id)
        }
      }
    }

    // 4. Ensure future departure notices (leaving_date >= today) remain ACTIVE
    const { data: futureBoarders } = await supabase
      .from('boarders')
      .select('id, leaving_date, status')
      .gte('leaving_date', today)

    if (futureBoarders && futureBoarders.length > 0) {
      for (const fb of futureBoarders) {
        if (fb.status !== 'ACTIVE') {
          await supabase
            .from('boarders')
            .update({ status: 'ACTIVE', updated_at: new Date().toISOString() })
            .eq('id', fb.id)
        }

        const { data: allocs } = await supabase
          .from('allocations')
          .select('id, status, end_date, seat_id')
          .eq('boarder_id', fb.id)
          .order('created_at', { ascending: false })
          .limit(1)

        if (allocs && allocs[0]) {
          const a = allocs[0]
          if (a.status !== 'ACTIVE' || !a.end_date) {
            await supabase
              .from('allocations')
              .update({
                status: 'ACTIVE',
                end_date: fb.leaving_date,
                updated_at: new Date().toISOString(),
              })
              .eq('id', a.id)
          }
          if (a.seat_id) {
            await supabase
              .from('seats')
              .update({ status: 'OCCUPIED', updated_at: new Date().toISOString() })
              .eq('id', a.seat_id)
          }
        }
      }
    }
  } catch (err) {
    console.debug('syncDepartureNoticeAllocations non-blocking warning:', err)
  } finally {
    isSyncingNotices = false
  }
}

// Helper to resolve current active occupant vs advance upcoming booking for a boarder
export function resolveBoarderActiveAllocation(rawAlloc: any, todayStr?: string) {
  if (!rawAlloc) return null
  const today = todayStr || getDhakaTodayStr()
  const allocList: any[] = Array.isArray(rawAlloc) ? rawAlloc.flat(Infinity) : [rawAlloc]
  if (allocList.length === 0) return null

  // 1. Current resident today:
  // Started on or before today, and hasn't ended yet (end_date IS NULL or end_date >= today)
  // If end_date < today, the allocation has EXPIRED and cannot be active today.
  // If status is CANCELLED or ENDED with future end_date (>= today), it is an active departure notice!
  const current = allocList.find((a: any) => {
    if (!a) return false
    if (a.end_date && a.end_date < today) return false
    if (a.status === 'CANCELLED' && (!a.end_date || a.end_date < today)) return false
    if (a.status === 'ENDED' && (!a.end_date || a.end_date < today)) return false
    const started = !a.start_date || a.start_date <= today
    const notEnded = !a.end_date || a.end_date >= today
    return started && notEnded
  })

  // 2. Upcoming advance booking:
  // Starts after today
  const upcoming = allocList
    .filter((a: any) => a && a.start_date && a.start_date > today && a.status !== 'CANCELLED' && a.status !== 'ENDED')
    .sort((a: any, b: any) => (a.start_date > b.start_date ? 1 : -1))[0]

  // If there is no active resident allocation today and no upcoming booking, this boarder has no active allocation!
  const chosen = current || upcoming
  if (!chosen) return null

  // Safely unpack nested relation structures in case PostgREST returned single-relation arrays
  const rawSeat = Array.isArray(chosen.seat) ? chosen.seat[0] : chosen.seat
  const rawRoom = Array.isArray(rawSeat?.room) ? rawSeat?.room[0] : rawSeat?.room
  const rawFlat = Array.isArray(rawRoom?.flat) ? rawRoom?.flat[0] : rawRoom?.flat
  const rawBuilding = Array.isArray(rawFlat?.building) ? rawFlat?.building[0] : rawFlat?.building

  const normalizedSeat = rawSeat
    ? {
      ...rawSeat,
      room: rawRoom
        ? {
          ...rawRoom,
          flat: rawFlat
            ? {
              ...rawFlat,
              building: rawBuilding || null,
            }
            : null,
        }
        : null,
    }
    : null

  const isNoticePending = Boolean(
    chosen.end_date &&
    chosen.end_date >= today &&
    (chosen.cancellation_reason || chosen.end_date >= today)
  )
  const isUpcoming = Boolean(chosen.start_date && chosen.start_date > today)

  return {
    ...chosen,
    seat: normalizedSeat,
    is_notice_pending: isNoticePending,
    is_upcoming: isUpcoming,
    vacate_date: chosen.end_date || null,
  }
}

// Initial realistic mock data for development & preview
export const INITIAL_MOCK_BOARDERS: BoarderWithRelations[] = [
  {
    id: 'b-imran-3688',
    user_id: 'u-imran',
    boarder_code: 'BDR-2026-3688',
    full_name: 'আল ইমরান',
    phone_number: '01683877525',
    email: 'imran@example.com',
    photo_url: 'https://images.unsplash.com/photo-1507003211169-0a1dd7228f2d?w=150',
    nid_passport_number: '1995123456789012',
    student_id: 'EMP-EC-99',
    institution: 'নির্বাচন কমিশন সচিবালয়',
    department: 'ব্যক্তিগত কর্মকর্তা',
    guardian_name: 'মোবারক হোসেন',
    guardian_phone: '01711998877',
    guardian_relation: 'পিতা',
    permanent_address: 'ঢাকা',
    admission_date: '2026-10-19',
    status: 'ACTIVE',
    remarks: 'কর্মজীবী আবাসিক সদস্য।',
    created_at: '2026-10-19T10:00:00Z',
    updated_at: '2026-10-19T10:00:00Z',
    father_name: 'মোবারক হোসেন',
    date_of_birth: '1995-05-12',
    marital_status: 'অবিবাহিত',
    religion: 'ইসলাম',
    educational_qualification: 'স্নাতক (সম্মান)',
    occupation: 'ব্যক্তিগত কর্মকর্তা',
    workplace_address: 'নির্বাচন কমিশন সচিবালয়, আগারগাঁও, ঢাকা',
    passport_number: 'A04567891',
    emergency_contact_name: 'মোবারক হোসেন',
    emergency_contact_relation: 'পিতা',
    emergency_contact_phone: '01711998877',
    emergency_contact_address: 'মিরপুর, ঢাকা',
    active_allocation: null,
    total_due: 0,
    total_paid: 0,
    charges: [],
    allocation_history: [],
  },
  {
    id: 'b-101',
    user_id: 'u-101',
    boarder_code: 'BDR-2026-001',
    full_name: 'তানভীর আহমেদ',
    phone_number: '01711223344',
    email: 'tanvir.ahmed@example.com',
    photo_url: 'https://images.unsplash.com/photo-1535713875002-d1d0cf377fde?w=150',
    nid_passport_number: '1998561234567890',
    nid_document_url: 'boarder-docs/bdr-001-nid.pdf',
    student_id: 'CS-2022-89',
    institution: 'ঢাকা বিশ্ববিদ্যালয়',
    department: 'কম্পিউটার বিজ্ঞান ও প্রকৌশল',
    session: '2021-2022',
    guardian_name: 'আব্দুল কাদের',
    guardian_phone: '01811223344',
    guardian_relation: 'পিতা',
    present_address: 'ব্যাচেলর হোম, ফ্ল্যাট ৪এ, ধানমন্ডি, ঢাকা',
    permanent_address: 'গ্রাম: চরপাড়া, ডাকঘর: ফুলপুর, ময়মনসিংহ',
    emergency_contact: '01811223344 (পিতা)',
    admission_date: '2026-01-01',
    status: 'ACTIVE',
    remarks: 'নিয়মিত ও সুশৃঙ্খল বর্ডার',
    created_at: '2026-01-01T10:00:00Z',
    updated_at: '2026-10-15T08:00:00Z',
    father_name: 'আব্দুল কাদের',
    date_of_birth: '1998-09-14',
    marital_status: 'অবিবাহিত',
    religion: 'ইসলাম',
    educational_qualification: 'স্নাতক (সিএসই)',
    occupation: 'শিক্ষার্থী',
    workplace_address: 'ঢাকা বিশ্ববিদ্যালয়, নীলক্ষেত, ঢাকা',
    passport_number: 'B01239874',
    emergency_contact_name: 'আব্দুল কাদের',
    emergency_contact_relation: 'পিতা',
    emergency_contact_phone: '01811223344',
    emergency_contact_address: 'গ্রাম: চরপাড়া, ডাকঘর: ফুলপুর, ময়মনসিংহ',
    active_allocation: {
      id: 'alloc-1',
      boarder_id: 'b-101',
      seat_id: 'seat-4a-101a',
      monthly_rent: 4500,
      security_deposit: 5000,
      start_date: '2026-01-01',
      status: 'ACTIVE',
      created_at: '2026-01-01T10:00:00Z',
      updated_at: '2026-01-01T10:00:00Z',
      seat: {
        id: 'seat-4a-101a',
        seat_code: '4A-101A',
        seat_name: 'সিট ১ (উইন্ডো সাইড)',
        default_rent: 4500,
        room: {
          id: 'room-4a-101',
          room_code: '4A-101',
          name: 'রুম ১০১ (মাস্টার বেড)',
          flat: {
            id: 'flat-4a',
            flat_code: 'FLAT-4A',
            name: 'ফ্ল্যাট ৪এ',
            building: {
              id: 'bldg-sunflower',
              name: 'ব্যাচেলর হোম',
            },
          },
        },
      },
    },
    total_due: 0,
    total_paid: 13500,
    charges: [
      {
        id: 'ch-1',
        boarder_id: 'b-101',
        charge_type: 'RENT',
        billing_month: '2026-10-01',
        amount: 4500,
        paid_amount: 4500,
        due_amount: 0,
        status: 'PAID',
        due_date: '2026-10-10',
        description: 'অক্টোবর ২০২৬ মাসিক সিট ভাড়া',
        created_at: '2026-10-01T00:00:00Z',
        updated_at: '2026-10-05T10:00:00Z',
      },
      {
        id: 'ch-2',
        boarder_id: 'b-101',
        charge_type: 'MEAL',
        billing_month: '2026-09-01',
        amount: 3200,
        paid_amount: 3200,
        due_amount: 0,
        status: 'PAID',
        due_date: '2026-10-05',
        description: 'সেপ্টেম্বর ২০২৬ মিল বিল (৫৬ মিল)',
        created_at: '2026-10-01T00:00:00Z',
        updated_at: '2026-10-04T12:00:00Z',
      },
    ],
    allocation_history: [
      {
        id: 'ah-1',
        allocation_id: 'alloc-1',
        previous_seat_code: undefined,
        new_seat_code: '4A-101A',
        change_type: 'INITIAL_ALLOCATION',
        effective_date: '2026-01-01',
        reason: 'নতুন বর্ডার হিসেবে সিট বরাদ্দ',
        created_at: '2026-01-01T10:00:00Z',
      },
    ],
    meal_summary: {
      total_meals: 28,
      estimated_meal_cost: 1680,
      active_today: { breakfast: true, lunch: true, dinner: true },
    },
  },
  {
    id: 'b-102',
    user_id: 'u-102',
    boarder_code: 'BDR-2026-002',
    full_name: 'রাকিবুল হাসান',
    phone_number: '01912345678',
    email: 'rakibul.hasan@example.com',
    photo_url: 'https://images.unsplash.com/photo-1570295999919-56ceb5ecca61?w=150',
    nid_passport_number: '1999234567890123',
    nid_document_url: 'boarder-docs/bdr-002-nid.jpg',
    student_id: 'BBA-2023-45',
    institution: 'ব্র্যাক বিশ্ববিদ্যালয়',
    department: 'মার্কেটিং',
    session: '2022-2023',
    guardian_name: 'নুরুল ইসলাম',
    guardian_phone: '01712345678',
    guardian_relation: 'পিতা',
    present_address: 'ব্যাচেলর হোম, ফ্ল্যাট ৪এ, ঢাকা',
    permanent_address: 'বাসা নং ১২, রোড ৪, পুলিশ লাইন, সিলেট',
    emergency_contact: '01712345678 (পিতা)',
    admission_date: '2026-02-15',
    status: 'ACTIVE',
    remarks: 'সময়মত পেমেন্ট সম্পন্নকারী',
    created_at: '2026-02-15T11:00:00Z',
    updated_at: '2026-10-15T08:00:00Z',
    father_name: 'নুরুল ইসলাম',
    date_of_birth: '1999-11-20',
    marital_status: 'অবিবাহিত',
    religion: 'ইসলাম',
    educational_qualification: 'বিবিএ',
    occupation: 'শিক্ষার্থী',
    workplace_address: 'ব্র্যাক বিশ্ববিদ্যালয়, মেরুল বাড্ডা, ঢাকা',
    passport_number: '',
    emergency_contact_name: 'নুরুল ইসলাম',
    emergency_contact_relation: 'পিতা',
    emergency_contact_phone: '01712345678',
    emergency_contact_address: 'বাসা নং ১২, রোড ৪, পুলিশ লাইন, সিলেট',
    active_allocation: {
      id: 'alloc-2',
      boarder_id: 'b-102',
      seat_id: 'seat-4a-101b',
      monthly_rent: 4200,
      security_deposit: 5000,
      start_date: '2026-02-15',
      status: 'ACTIVE',
      created_at: '2026-02-15T11:00:00Z',
      updated_at: '2026-02-15T11:00:00Z',
      seat: {
        id: 'seat-4a-101b',
        seat_code: '4A-101B',
        seat_name: 'সিট ২ (ডোর সাইড)',
        default_rent: 4200,
        room: {
          id: 'room-4a-101',
          room_code: '4A-101',
          name: 'রুম ১০১ (মাস্টার বেড)',
          flat: {
            id: 'flat-4a',
            flat_code: 'FLAT-4A',
            name: 'ফ্ল্যাট ৪এ',
            building: {
              id: 'bldg-sunflower',
              name: 'ব্যাচেলর হোম',
            },
          },
        },
      },
    },
    total_due: 4200,
    total_paid: 8400,
    charges: [
      {
        id: 'ch-3',
        boarder_id: 'b-102',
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
    ],
    allocation_history: [],
    meal_summary: {
      total_meals: 24,
      estimated_meal_cost: 1440,
      active_today: { breakfast: true, lunch: false, dinner: true },
    },
  },
  {
    id: 'b-103',
    user_id: 'u-103',
    boarder_code: 'BDR-2026-003',
    full_name: 'মাহমুদুল করিম',
    phone_number: '01876543210',
    email: 'mahmudul.karim@example.com',
    photo_url: 'https://images.unsplash.com/photo-1507003211169-0a1dd7228f2d?w=150',
    nid_passport_number: '2001987654321001',
    nid_document_url: 'boarder-docs/bdr-003-nid.pdf',
    student_id: 'SE-2024-12',
    institution: 'ড্যাফোডিল ইন্টারন্যাশনাল ইউনিভার্সিটি',
    department: 'সফটওয়্যার ইঞ্জিনিয়ারিং',
    session: '2023-2024',
    guardian_name: 'মুস্তাফিজুর রহমান',
    guardian_phone: '01512345678',
    guardian_relation: 'চাচা',
    present_address: 'ধানমন্ডি ২৭, ঢাকা',
    permanent_address: 'গ্রাম: শিবপুর, জেলা: নরসিংদী',
    emergency_contact: '01512345678 (চাচা)',
    admission_date: '2026-10-14',
    status: 'PENDING',
    remarks: 'অনলাইন রেজিস্ট্রেশন পোর্টাল থেকে নতুন আবেদন এসেছে। NID ও স্টুডেন্ট আইডি যাচাই সাপেক্ষে অনুমোদন প্রয়োজন।',
    created_at: '2026-10-14T14:30:00Z',
    updated_at: '2026-10-14T14:30:00Z',
    father_name: 'মুস্তাফিজুর রহমান',
    date_of_birth: '2001-08-15',
    marital_status: 'অবিবাহিত',
    religion: 'ইসলাম',
    educational_qualification: 'বিএসসি (সফটওয়্যার ইঞ্জিনিয়ারিং)',
    occupation: 'শিক্ষার্থী',
    workplace_address: 'ড্যাফোডিল ইন্টারন্যাশনাল ইউনিভার্সিটি',
    passport_number: '',
    emergency_contact_name: 'মুস্তাফিজুর রহমান',
    emergency_contact_relation: 'চাচা',
    emergency_contact_phone: '01512345678',
    emergency_contact_address: 'ধানমন্ডি ২৭, ঢাকা',
    active_allocation: null,
    total_due: 0,
    total_paid: 0,
    charges: [],
    allocation_history: [],
  },
  {
    id: 'b-104',
    user_id: 'u-104',
    boarder_code: 'BDR-2026-004',
    full_name: 'শাকিল চৌধুরী',
    phone_number: '01633445566',
    email: 'shakil.chy@example.com',
    photo_url: 'https://images.unsplash.com/photo-1500648767791-00dcc994a43e?w=150',
    nid_passport_number: '2000123987456123',
    nid_document_url: 'boarder-docs/bdr-004-passport.jpg',
    student_id: 'EMP-7712',
    institution: 'টেকভার্স সলিউশনস লি.',
    department: 'প্রোডাক্ট ডিজাইন',
    session: 'কর্মজীবী',
    guardian_name: 'আব্দুর রাজ্জাক',
    guardian_phone: '01799887766',
    guardian_relation: 'পিতা',
    present_address: 'মিরপুর ২, ঢাকা',
    permanent_address: 'গ্রাম: রাধানগর, শ্রীমঙ্গল, মৌলভীবাজার',
    emergency_contact: '01799887766 (পিতা)',
    admission_date: '2026-10-15',
    status: 'PENDING',
    remarks: 'প্রফেশনাল ব্যাচেলর। চাকরি আইডি ও NID সংযুক্ত করা হয়েছে।',
    created_at: '2026-10-15T09:15:00Z',
    updated_at: '2026-10-15T09:15:00Z',
    father_name: 'আব্দুর রাজ্জাক',
    date_of_birth: '2000-03-22',
    marital_status: 'অবিবাহিত',
    religion: 'ইসলাম',
    educational_qualification: 'ডিপ্লোমা (গ্রাফিক ডিজাইন)',
    occupation: 'প্রোডাক্ট ডিজাইনার',
    workplace_address: 'টেকভার্স সলিউশনস লি., ঢাকা',
    passport_number: '',
    emergency_contact_name: 'আব্দুর রাজ্জাক',
    emergency_contact_relation: 'পিতা',
    emergency_contact_phone: '01799887766',
    emergency_contact_address: 'গ্রাম: রাধানগর, শ্রীমঙ্গল, মৌলভীবাজার',
    active_allocation: null,
    total_due: 0,
    total_paid: 0,
    charges: [],
    allocation_history: [],
  },
  {
    id: 'b-105',
    user_id: 'u-105',
    boarder_code: 'BDR-2025-089',
    full_name: 'জাহিদুল ইসলাম শামীম',
    phone_number: '01755667788',
    email: 'jahidul.shamim@example.com',
    photo_url: 'https://images.unsplash.com/photo-1492562080023-ab3db95bfbce?w=150',
    nid_passport_number: '1997345678901234',
    guardian_name: 'শফিকুল ইসলাম',
    guardian_phone: '01822334455',
    guardian_relation: 'পিতা',
    present_address: 'উত্তরা সেক্টর ৭, ঢাকা',
    permanent_address: 'চৌধুরী বাড়ি, সদর, কুমিলা',
    emergency_contact: '01822334455',
    admission_date: '2025-06-01',
    leaving_date: '2026-08-31',
    status: 'LEFT',
    remarks: 'চাকরি পরিবর্তনের কারণে হোস্টেল ত্যাগ করেছেন। সকল বকেয়া ও ডিপোজিট সমন্বয় সম্পন্ন।',
    created_at: '2025-06-01T10:00:00Z',
    updated_at: '2026-08-31T18:00:00Z',
    father_name: 'শফিকুল ইসলাম',
    date_of_birth: '1997-07-10',
    marital_status: 'অবিবাহিত',
    religion: 'ইসলাম',
    educational_qualification: 'স্নাতক (পাস)',
    occupation: 'কর্মজীবী',
    workplace_address: 'উত্তরা, ঢাকা',
    passport_number: '',
    emergency_contact_name: 'শফিকুল ইসলাম',
    emergency_contact_relation: 'পিতা',
    emergency_contact_phone: '01822334455',
    emergency_contact_address: 'চৌধুরী বাড়ি, সদর, কুমিলা',
    active_allocation: null,
    total_due: 0,
    total_paid: 45000,
    charges: [],
    allocation_history: [
      {
        id: 'ah-old-1',
        allocation_id: 'alloc-old-1',
        previous_seat_code: '4B-201A',
        change_type: 'DEPARTURE',
        effective_date: '2026-08-31',
        reason: 'হোস্টেল ত্যাগ ও সিট রিলিজ',
        created_at: '2026-08-31T18:00:00Z',
      },
    ],
  },
]

export interface BoarderFilters {
  status?: BoarderStatus | 'ALL'
  search?: string
}

// ------------------------------------------------------------------------------
// Cross-Device Server Synchronization & Local Storage Persistence
// ------------------------------------------------------------------------------

export const BOARDERS_STORAGE_KEY = 'bachelor_erp_boarders'

export async function fetchRemoteBoarders(): Promise<BoarderWithRelations[] | null> {
  try {
    const res = await fetch('/api/boarders')
    if (res.ok) {
      const data = await res.json()
      if (Array.isArray(data) && data.length > 0) {
        saveStoredBoarders(data)
        return data
      }
      // If server file is empty, seed it with initial mock boarders
      if (Array.isArray(data) && data.length === 0) {
        await fetch('/api/boarders', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(INITIAL_MOCK_BOARDERS),
        })
        return INITIAL_MOCK_BOARDERS
      }
    }
  } catch {
    // Network or dev mode fallback
  }
  return null
}

export function getStoredBoarders(): BoarderWithRelations[] {
  if (isSupabaseConfigured) {
    return []
  }
  try {
    const raw = localStorage.getItem(BOARDERS_STORAGE_KEY)
    if (raw) {
      const parsed = JSON.parse(raw)
      if (Array.isArray(parsed) && parsed.length > 0) {
        return parsed
      }
    }
  } catch (err) {
    console.error('Failed to load boarders from localStorage:', err)
  }
  // Initialize with default mock boarders if empty
  try {
    localStorage.setItem(BOARDERS_STORAGE_KEY, JSON.stringify(INITIAL_MOCK_BOARDERS))
  } catch (e) {
    console.error('Failed to set initial boarders in localStorage:', e)
  }
  return [...INITIAL_MOCK_BOARDERS]
}

export function saveStoredBoarders(boarders: BoarderWithRelations[]) {
  try {
    localStorage.setItem(BOARDERS_STORAGE_KEY, JSON.stringify(boarders))
  } catch (err) {
    console.error('Failed to save boarders to localStorage:', err)
  }
}

export interface CreateBoarderInput {
  user_id?: string
  full_name: string
  phone_number: string
  email: string
  guardian_name: string
  guardian_phone: string
  guardian_relation?: string
  present_address?: string
  permanent_address: string
  institution: string
  department?: string
  student_id?: string
  session?: string
  nid_passport_number: string
  photo_url?: string
  nid_document_url?: string
  remarks?: string

  // Police Verification & Tenant Form Fields
  father_name?: string
  date_of_birth?: string
  marital_status?: string
  religion?: string
  educational_qualification?: string
  occupation?: string
  workplace_address?: string
  passport_number?: string
  emergency_contact_name?: string
  emergency_contact_relation?: string
  emergency_contact_address?: string
  emergency_contact_phone?: string
}

export async function createBoarderApplication(input: CreateBoarderInput): Promise<BoarderWithRelations> {
  const newId = 'b-' + Date.now()
  const randomSuffix = Math.floor(1000 + Math.random() * 9000)
  const boarderCode = `BDR-2026-${randomSuffix}`
  const nowIso = new Date().toISOString()
  const todayDate = nowIso.split('T')[0]

  const newBoarder: BoarderWithRelations = {
    id: newId,
    user_id: input.user_id || undefined,
    boarder_code: boarderCode,
    full_name: input.full_name,
    phone_number: input.phone_number,
    email: input.email,
    photo_url: input.photo_url || undefined,
    nid_passport_number: input.nid_passport_number,
    nid_document_url: input.nid_document_url || undefined,
    student_id: input.student_id || '',
    institution: input.institution,
    department: input.department || '',
    session: input.session || '',
    guardian_name: input.guardian_name,
    guardian_phone: input.guardian_phone,
    guardian_relation: input.guardian_relation || 'অভিভাবক',
    present_address: input.present_address || '',
    permanent_address: input.permanent_address,
    emergency_contact: input.emergency_contact_phone
      ? `${input.emergency_contact_phone} (${input.emergency_contact_relation || 'অভিভাবক'})`
      : `${input.guardian_phone} (${input.guardian_relation || 'অভিভাবক'})`,
    admission_date: todayDate,
    status: 'PENDING',
    remarks: input.remarks || 'অনলাইন রেজিস্ট্রেশন পোর্টাল থেকে নতুন আবেদন জমা পড়েছে। ভেরিফিকেশন সাপেক্ষে সিট বরাদ্দ প্রয়োজন।',
    created_at: nowIso,
    updated_at: nowIso,

    // Police Verification & Tenant Registration Form Fields
    father_name: input.father_name || input.guardian_name,
    date_of_birth: input.date_of_birth || '',
    marital_status: input.marital_status || 'অবিবাহিত',
    religion: input.religion || 'ইসলাম',
    educational_qualification: input.educational_qualification || '',
    occupation: input.occupation || 'শিক্ষার্থী',
    workplace_address: input.workplace_address || input.institution,
    passport_number: input.passport_number || '',
    emergency_contact_name: input.emergency_contact_name || input.guardian_name,
    emergency_contact_relation: input.emergency_contact_relation || input.guardian_relation || 'পিতা',
    emergency_contact_address: input.emergency_contact_address || input.permanent_address,
    emergency_contact_phone: input.emergency_contact_phone || input.guardian_phone,

    active_allocation: null,
    total_due: 0,
    total_paid: 0,
    charges: [],
    allocation_history: [],
  }

  // 1. Sync to shared dev server API so PC immediately receives mobile submissions
  try {
    await fetch('/api/boarders', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(newBoarder),
    })
  } catch (e) {
    console.warn('Could not post to /api/boarders (server offline?):', e)
  }

  // 2. Also attempt Supabase insert / RPC if credentials configured
  if (isSupabaseConfigured) {
    try {
      const { data: authUser } = await supabase.auth.getUser()
      const rawUserId = authUser?.user?.id || input.user_id || null
      const isValidUuid = typeof rawUserId === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(rawUserId)
      const validUserId = isValidUuid ? rawUserId : null

      const rpcParams: Record<string, any> = {
        p_user_id: validUserId,
        p_full_name: input.full_name,
        p_phone_number: input.phone_number,
        p_email: input.email || null,
        p_guardian_name: input.guardian_name,
        p_guardian_phone: input.guardian_phone,
        p_guardian_relation: input.guardian_relation || 'অভিভাবক',
        p_permanent_address: input.permanent_address,
        p_institution: input.institution || null,
        p_nid_passport_number: input.nid_passport_number || null,
        p_present_address: input.present_address || null,
        p_department: input.department || null,
        p_student_id: input.student_id || null,
        p_session: input.session || null,
        p_nid_document_url: input.nid_document_url || null,
        p_remarks: input.remarks || 'অনলাইন রেজিস্ট্রেশন পোর্টাল থেকে নতুন আবেদন জমা পড়েছে।',
      }

      // Try calling RPC with photo_url first
      let rpcData: any = null
      let rpcError: any = null

      try {
        const res = await supabase.rpc('submit_boarder_application', {
          ...rpcParams,
          p_photo_url: input.photo_url || null,
        })
        rpcData = res.data
        rpcError = res.error
      } catch (err: any) {
        rpcError = err
      }

      // If failed due to extra parameter on older RPC schema, retry without p_photo_url
      if (rpcError && (rpcError.message?.includes('p_photo_url') || rpcError.code === 'PGRST202')) {
        const retryRes = await supabase.rpc('submit_boarder_application', rpcParams)
        rpcData = retryRes.data
        rpcError = retryRes.error
      }

      if (!rpcError && rpcData) {
        // Sync photo_url and tenant form verification fields directly to boarders table
        const extraUpdates: Record<string, any> = {}
        if (input.photo_url) extraUpdates.photo_url = input.photo_url
        if (input.date_of_birth) extraUpdates.date_of_birth = input.date_of_birth
        if (input.father_name) extraUpdates.father_name = input.father_name
        if (input.marital_status) extraUpdates.marital_status = input.marital_status
        if (input.religion) extraUpdates.religion = input.religion
        if (input.educational_qualification) extraUpdates.educational_qualification = input.educational_qualification
        if (input.occupation) extraUpdates.occupation = input.occupation
        if (input.workplace_address) extraUpdates.workplace_address = input.workplace_address
        if (input.passport_number) extraUpdates.passport_number = input.passport_number
        if (input.emergency_contact_name) extraUpdates.emergency_contact_name = input.emergency_contact_name
        if (input.emergency_contact_relation) extraUpdates.emergency_contact_relation = input.emergency_contact_relation
        if (input.emergency_contact_address) extraUpdates.emergency_contact_address = input.emergency_contact_address
        if (input.emergency_contact_phone) extraUpdates.emergency_contact_phone = input.emergency_contact_phone

        if (Object.keys(extraUpdates).length > 0 && rpcData.id) {
          try {
            await supabase.from('boarders').update(extraUpdates).eq('id', rpcData.id)
          } catch (updateErr) {
            console.warn('Could not update extra tenant fields after RPC:', updateErr)
          }
        }
        if (input.photo_url && (rpcData.user_id || validUserId)) {
          const uid = rpcData.user_id || validUserId
          supabase.from('profiles').update({ avatar_url: input.photo_url }).eq('id', uid).then(() => { }, () => { })
        }
        const merged = { ...newBoarder, ...rpcData, ...extraUpdates }
        saveStoredBoarders([merged, ...getStoredBoarders().filter(b => b.id !== merged.id)])
        return merged
      }

      if (rpcError) {
        console.warn('submit_boarder_application RPC error, trying direct insert:', rpcError.message)
      }

      // Check for existing non-rejected boarder by user_id or trailing 10 digits before direct insert
      const normPhone = normalizePhoneTrailing10(input.phone_number)
      let existingMatch: any = null
      try {
        const { data: candidates } = await supabase
          .from('boarders')
          .select('*')
          .neq('status', 'REJECTED')
          .or(
            [
              validUserId ? `user_id.eq.${validUserId}` : null,
              normPhone.length === 10 ? `phone_number.ilike.%${normPhone}%` : null,
            ]
              .filter(Boolean)
              .join(',') || 'id.is.null'
          )

        existingMatch = (candidates || []).find(
          (c: any) =>
            (validUserId && c.user_id === validUserId) ||
            (normPhone.length === 10 && normalizePhoneTrailing10(c.phone_number) === normPhone)
        )
      } catch {
        // Proceed cleanly
      }

      if (existingMatch) {
        if (
          existingMatch.status === 'ACTIVE' &&
          existingMatch.user_id &&
          (!validUserId || validUserId !== existingMatch.user_id)
        ) {
          throw new Error(
            `এই মোবাইল নম্বর (${input.phone_number}) দিয়ে ইতিমধ্যে একজন সক্রিয় বোর্ডার নিবন্ধিত আছেন। ডুপ্লিকেট আবেদন করা যাবে না।`
          )
        }

        const enrichedPayload: Record<string, any> = {
          user_id: existingMatch.user_id || validUserId || null,
          full_name: input.full_name?.trim() || existingMatch.full_name,
          email: input.email || existingMatch.email || null,
          photo_url: input.photo_url || existingMatch.photo_url || null,
          nid_passport_number: input.nid_passport_number || existingMatch.nid_passport_number || null,
          nid_document_url: input.nid_document_url || existingMatch.nid_document_url || null,
          institution: input.institution || existingMatch.institution || null,
          department: input.department || existingMatch.department || null,
          student_id: input.student_id || existingMatch.student_id || null,
          session: input.session || existingMatch.session || null,
          present_address: input.present_address || existingMatch.present_address || null,
          permanent_address: input.permanent_address || existingMatch.permanent_address,
          updated_at: new Date().toISOString(),
        }
        const { data: updatedExisting, error: updateExistingErr } = await supabase
          .from('boarders')
          .update(enrichedPayload)
          .eq('id', existingMatch.id)
          .select()
          .single()

        if (!updateExistingErr && updatedExisting) {
          const merged = { ...newBoarder, ...updatedExisting }
          saveStoredBoarders([merged, ...getStoredBoarders().filter((b) => b.id !== merged.id)])
          return merged
        }
      }

      // Fallback: Direct table insert with guaranteed core schema fields
      const insertData: Record<string, any> = {
        boarder_code: boarderCode,
        full_name: input.full_name,
        phone_number: input.phone_number,
        email: input.email || null,
        photo_url: input.photo_url || null,
        nid_passport_number: input.nid_passport_number || null,
        nid_document_url: input.nid_document_url || null,
        institution: input.institution || null,
        department: input.department || null,
        student_id: input.student_id || null,
        session: input.session || null,
        guardian_name: input.guardian_name || 'অভিভাবক',
        guardian_phone: input.guardian_phone || input.phone_number,
        guardian_relation: input.guardian_relation || 'অভিভাবক',
        present_address: input.present_address || null,
        permanent_address: input.permanent_address || 'ঠিকানা অপেক্ষমান',
        status: 'PENDING',
        admission_date: todayDate,
        remarks: input.remarks || 'অনলাইন রেজিস্ট্রেশন পোর্টাল থেকে নতুন আবেদন জমা পড়েছে।',
      }
      if (validUserId) {
        insertData.user_id = validUserId
      }

      let { data, error } = await supabase.from('boarders').insert(insertData).select().single()

      // If failed (e.g. foreign key violation on user_id), retry without user_id
      if (error && validUserId) {
        console.warn('Direct insert with user_id failed, retrying without user_id:', error.message)
        const retryData = { ...insertData }
        delete retryData.user_id
        const retryRes = await supabase.from('boarders').insert(retryData).select().single()
        data = retryRes.data
        error = retryRes.error
      }

      // If core insert succeeded, optionally update extra tenant form fields if supported by database schema
      if (data && !error) {
        const extraFields: Record<string, any> = {}
        if (input.father_name) extraFields.father_name = input.father_name
        if (input.date_of_birth) extraFields.date_of_birth = input.date_of_birth
        if (input.marital_status) extraFields.marital_status = input.marital_status
        if (input.religion) extraFields.religion = input.religion
        if (input.educational_qualification) extraFields.educational_qualification = input.educational_qualification
        if (input.occupation) extraFields.occupation = input.occupation
        if (input.workplace_address) extraFields.workplace_address = input.workplace_address
        if (input.passport_number) extraFields.passport_number = input.passport_number
        if (input.emergency_contact_name) extraFields.emergency_contact_name = input.emergency_contact_name
        if (input.emergency_contact_relation) extraFields.emergency_contact_relation = input.emergency_contact_relation
        if (input.emergency_contact_address) extraFields.emergency_contact_address = input.emergency_contact_address
        if (input.emergency_contact_phone) extraFields.emergency_contact_phone = input.emergency_contact_phone

        if (Object.keys(extraFields).length > 0 && data.id) {
          try {
            await supabase.from('boarders').update(extraFields).eq('id', data.id)
          } catch {
            // Silently ignore if columns do not exist in older table schema
          }
        }
      }

      if (error) {
        console.error('CRITICAL: Supabase boarder insert error:', error.message)
        throw new Error(`আবেদনটি সার্ভারে সংরক্ষণ করা যায়নি: ${error.message}`)
      } else if (data) {
        if (input.photo_url && (data.user_id || validUserId)) {
          const uid = data.user_id || validUserId
          supabase.from('profiles').update({ avatar_url: input.photo_url }).eq('id', uid).then(() => { }, () => { })
        }
        const merged = { ...newBoarder, ...data }
        saveStoredBoarders([merged, ...getStoredBoarders().filter(b => b.id !== merged.id)])
        return merged
      }
    } catch (err: unknown) {
      console.error('Supabase boarder insert exception:', err)
      const message = err instanceof Error ? err.message : 'ডাটাবেস সংরক্ষণ ব্যর্থ হয়েছে।'
      throw new Error(message)
    }
  }

  // 3. Update local storage as fallback (only in offline/demo mode)
  const existing = getStoredBoarders()
  const updated = [newBoarder, ...existing.filter(b => b.id !== newBoarder.id)]
  saveStoredBoarders(updated)

  return newBoarder
}

// ------------------------------------------------------------------------------
// Hooks
// ------------------------------------------------------------------------------

export const STAFF_ROLES = ['SUPER_ADMIN', 'ADMIN', 'MANAGER', 'ACCOUNTANT', 'MEAL_OPERATOR', 'AUDITOR']

export function useBoarders(filters?: BoarderFilters) {
  const { profile, assignedFlats } = useAuthStore()
  const isManager = profile?.role === 'MANAGER'

  return useQuery({
    queryKey: ['boarders', filters, isManager, assignedFlats],
    staleTime: 1000 * 60 * 3,
    gcTime: 10 * 60 * 1000,
    queryFn: async (): Promise<BoarderWithRelations[]> => {
      if (!isSupabaseConfigured) {
        const remote = await fetchRemoteBoarders()
        let result = (remote || getStoredBoarders()).filter(
          (b) => b.boarder_code !== 'BDR-2026-4071' && b.email !== 'shadin0158@gmail.com'
        )

        if (filters?.status && filters.status !== 'ALL') {
          result = result.filter((b) => b.status === filters.status)
        }
        if (filters?.search && filters.search.trim()) {
          const q = filters.search.toLowerCase().trim()
          result = result.filter(
            (b) =>
              b.full_name.toLowerCase().includes(q) ||
              b.phone_number.includes(q) ||
              b.boarder_code.toLowerCase().includes(q) ||
              (b.institution && b.institution.toLowerCase().includes(q))
          )
        }

        if (isManager) {
          result = filterBoardersForManager(result, assignedFlats, true)
        }

        return result
      }

      const cleanPhone = normalizePhoneTrailing10

      const today = getDhakaTodayStr()
      const BOARDER_LIST_SELECT =
        'id, user_id, boarder_code, full_name, phone_number, email, photo_url, nid_passport_number, student_id, institution, department, session, guardian_name, guardian_phone, guardian_relation, present_address, permanent_address, emergency_contact, admission_date, leaving_date, status, remarks, created_at, updated_at'
      const PROFILE_LIST_SELECT =
        'id, email, full_name, phone_number, role, is_active, avatar_url, created_at, updated_at'

      // =========================================================================
      // ULTRA-FAST PENDING APPLICATION PIPELINE (LIGHTWEIGHT & CONCURRENT)
      // When only PENDING applications are requested (Dashboard, Badges, etc.),
      // bypass the heavy full-hostel allocations tree join entirely.
      // =========================================================================
      if (filters?.status === 'PENDING') {
        const [directPendingRes, nonPendingBoardersRes, applicantProfilesRes, activeAllocsRes] = await Promise.all([
          supabase
            .from('boarders')
            .select(BOARDER_LIST_SELECT)
            .eq('status', 'PENDING')
            .order('created_at', { ascending: false }),
          supabase
            .from('boarders')
            .select('id, user_id, phone_number, email, status')
            .neq('status', 'PENDING'),
          supabase
            .from('profiles')
            .select(PROFILE_LIST_SELECT)
            .in('role', ['APPLICANT', 'BOARDER'])
            .eq('is_active', true)
            .order('created_at', { ascending: false }),
          supabase
            .from('allocations')
            .select('id, boarder_id, seat_id, status, boarder:boarders(id, user_id, phone_number, email)')
            .eq('status', 'ACTIVE'),
        ])

        const directPending = directPendingRes.data || []
        const nonPendingBoarders = nonPendingBoardersRes.data || []
        const applicantProfiles = applicantProfilesRes.data || []
        const activeAllocs = activeAllocsRes.data || []
        const allocatedBoarderIds = new Set<string>()
        const allocatedPhones = new Set<string>()
        const allocatedEmails = new Set<string>()

        activeAllocs.forEach((a: any) => {
          if (a.boarder_id) allocatedBoarderIds.add(a.boarder_id)
          const bObj = a.boarder
          if (bObj) {
            if (bObj.id) allocatedBoarderIds.add(bObj.id)
            if (bObj.user_id) allocatedBoarderIds.add(bObj.user_id)
            const ph = cleanPhone(bObj.phone_number)
            if (ph) allocatedPhones.add(ph)
            if (bObj.email) allocatedEmails.add(bObj.email.toLowerCase().trim())
          }
        })

        // Map active profiles by id/email/phone to enrich directPending boarders with their OWN avatar_url
        const profileById = new Map<string, any>()
        const profileByEmail = new Map<string, any>()
        const profileByPhone = new Map<string, any>()
        applicantProfiles.forEach((p: any) => {
          if (p.id) profileById.set(p.id, p)
          const em = p.email ? p.email.toLowerCase().trim() : ''
          if (em) profileByEmail.set(em, p)
          const ph = cleanPhone(p.phone_number)
          if (ph) profileByPhone.set(ph, p)
        })

        // Filter out any boarders who already have an active seat allocation
        const pendingList: BoarderWithRelations[] = directPending
          .filter((b: any) => {
            if (allocatedBoarderIds.has(b.id) || (b.user_id && allocatedBoarderIds.has(b.user_id))) return false
            const bPhone = cleanPhone(b.phone_number)
            if (bPhone && allocatedPhones.has(bPhone)) return false
            const bEmail = b.email ? b.email.toLowerCase().trim() : ''
            if (bEmail && allocatedEmails.has(bEmail)) return false
            return true
          })
          .map((b: any) => {
            const bEmail = b.email ? b.email.toLowerCase().trim() : ''
            const bPhone = cleanPhone(b.phone_number)
            const matchedProfile =
              (b.user_id && profileById.get(b.user_id)) ||
              profileById.get(b.id) ||
              (bEmail && profileByEmail.get(bEmail)) ||
              (bPhone && profileByPhone.get(bPhone)) ||
              null
            return {
              ...b,
              photo_url: b.photo_url || matchedProfile?.avatar_url || matchedProfile?.photo_url || undefined,
              active_allocation: null,
              charges: [],
              allocation_history: [],
            }
          })

        // Track ALL known boarders (PENDING, REJECTED, ACTIVE, LEFT) so rejected/active/left
        // applicants are NEVER re-synthesized as phantom APP-xxxxxx pending cards from profiles.
        const allKnownBoarders = [...pendingList, ...nonPendingBoarders]
        const knownBoarderIds = new Set(allKnownBoarders.map((b: any) => b.id))
        const knownUserIds = new Set(allKnownBoarders.map((b: any) => b.user_id).filter(Boolean))
        const knownPhones = new Set(allKnownBoarders.map((b: any) => cleanPhone(b.phone_number)).filter(Boolean))
        const knownEmails = new Set(allKnownBoarders.map((b: any) => (b.email ? b.email.toLowerCase().trim() : '')).filter(Boolean))

        // Merge unallocated applicant profiles
        applicantProfiles.forEach((p: any) => {
          if (p.is_active === false) return
          const pPhone = cleanPhone(p.phone_number)
          const pEmail = p.email ? p.email.toLowerCase().trim() : ''

          if (
            knownBoarderIds.has(p.id) ||
            (p.id && knownUserIds.has(p.id)) ||
            (pPhone && knownPhones.has(pPhone)) ||
            (pEmail && knownEmails.has(pEmail)) ||
            allocatedBoarderIds.has(p.id) ||
            (pPhone && allocatedPhones.has(pPhone)) ||
            (pEmail && allocatedEmails.has(pEmail))
          ) {
            return
          }

          const isApproved = p.role === 'BOARDER'
          pendingList.push({
            id: p.id,
            user_id: p.id,
            boarder_code: 'APP-' + p.id.slice(0, 6).toUpperCase(),
            full_name: p.full_name || (isApproved ? 'অনুমোদিত বোর্ডার' : 'নতুন আবেদনকারী'),
            phone_number: p.phone_number || '',
            email: p.email,
            photo_url: p.avatar_url || p.photo_url || undefined,
            nid_document_url: p.nid_document_url || undefined,
            nid_passport_number: p.nid_passport_number || undefined,
            institution: p.institution || undefined,
            department: p.department || undefined,
            student_id: p.student_id || undefined,
            session: p.session || undefined,
            guardian_name: p.guardian_name || 'অভিভাবক (প্রোফাইল)',
            guardian_phone: p.guardian_phone || p.phone_number || '',
            guardian_relation: p.guardian_relation || 'অভিভাবক',
            present_address: p.present_address || '',
            permanent_address: p.permanent_address || 'ঠিকানা অপেক্ষমান',
            admission_date: p.created_at ? p.created_at.split('T')[0] : today,
            status: 'PENDING',
            remarks: isApproved
              ? (p.remarks || 'অ্যাডমিন কর্তৃক আবেদন যাচাইপূর্বক অনুমোদিত (সিট বরাদ্দের অপেক্ষায়)।')
              : (p.remarks || 'অনলাইন রেজিস্ট্রেশন পোর্টাল থেকে নতুন আবেদন এসেছে।'),
            created_at: p.created_at,
            updated_at: p.updated_at,
            active_allocation: null,
            charges: [],
            allocation_history: [],
          })
        })

        if (filters?.search && filters.search.trim()) {
          const q = filters.search.toLowerCase().trim()
          return pendingList.filter(
            (b) =>
              b.full_name?.toLowerCase().includes(q) ||
              b.phone_number?.includes(q) ||
              b.boarder_code?.toLowerCase().includes(q) ||
              (b.institution && b.institution.toLowerCase().includes(q))
          )
        }

        return pendingList
      }

      // --- GENERAL HOSTEL BOARDERS PIPELINE: RUN QUERIES IN PARALLEL ---
      const [
        rpcRes,
        directPendingRes,
        directAllocsRes,
        applicantProfilesRes,
        staffProfilesRes,
      ] = await Promise.all([
        supabase.rpc('get_admin_boarders_list'),
        supabase.from('boarders').select(BOARDER_LIST_SELECT).eq('status', 'PENDING'),
        supabase
          .from('allocations')
          .select(`
            id,
            boarder_id,
            seat_id,
            monthly_rent,
            security_deposit,
            start_date,
            end_date,
            status,
            cancellation_reason,
            created_at,
            boarder:boarders(
              id,
              full_name,
              phone_number,
              email,
              user_id,
              status
            ),
            seat:seats(
              id,
              seat_code,
              seat_name,
              default_rent,
              room:rooms(
                id,
                room_code,
                name,
                flat:flats(
                  id,
                  flat_code,
                  name,
                  floor_number,
                  building:buildings(id, name)
                )
              )
            )
          `)
          .eq('status', 'ACTIVE')
          .order('created_at', { ascending: false }),
        supabase.from('profiles').select(PROFILE_LIST_SELECT).in('role', ['APPLICANT', 'BOARDER']),
        supabase.from('profiles').select('id').in('role', STAFF_ROLES),
      ])

      let data: any[] | null = null
      if (!rpcRes.error && Array.isArray(rpcRes.data) && rpcRes.data.length > 0) {
        data = rpcRes.data
      }

      // Merge pending boarders
      const directPending = directPendingRes.data || []
      if (directPending.length > 0) {
        const knownIds = new Set((data || []).map((b: any) => b.id))
        const missing = directPending.filter((b: any) => !knownIds.has(b.id))
        if (missing.length > 0) {
          data = [...(data || []), ...missing]
        }
      }

      // Fallback query if RPC was empty
      if (!data) {
        let query = supabase
          .from('boarders')
          .select(`
            ${BOARDER_LIST_SELECT},
            active_allocation:allocations(
              id,
              boarder_id,
              seat_id,
              monthly_rent,
              security_deposit,
              start_date,
              end_date,
              status,
              cancellation_reason,
              seat:seats(
                id,
                seat_code,
                seat_name,
                default_rent,
                room:rooms(
                  id,
                  room_code,
                  name,
                  flat:flats(
                    id,
                    flat_code,
                    name,
                    building:buildings(id, name)
                  )
                )
              )
            )
          `)
          .order('created_at', { ascending: false })

        if (filters?.search && filters.search.trim()) {
          const q = filters.search.trim()
          query = query.or(`full_name.ilike.%${q}%,phone_number.ilike.%${q}%,boarder_code.ilike.%${q}%`)
        }

        const res = await query
        data = res.data || []
      }

      let staffUserIds = new Set<string>()
      if (staffProfilesRes.data) {
        staffProfilesRes.data.forEach((p: any) => staffUserIds.add(p.id))
      }

      let directAllocs: any[] = directAllocsRes.data || []

      const allocsByBoarderId = new Map<string, any[]>()
      const allocsByUserId = new Map<string, any[]>()

      directAllocs.forEach((a: any) => {
        const bId = a.boarder_id || a.boarder?.id
        if (bId) {
          if (!allocsByBoarderId.has(bId)) allocsByBoarderId.set(bId, [])
          allocsByBoarderId.get(bId)!.push(a)
        }
        const uId = a.boarder?.user_id
        if (uId) {
          if (!allocsByUserId.has(uId)) allocsByUserId.set(uId, [])
          allocsByUserId.get(uId)!.push(a)
        }
      })

      // 1.d Attach active allocations strictly to the matching boarder identity
      // (Never borrow another boarder ID's seat allocation via phone/name lookup)
      data = (data || []).map((b: any) => {
        const matchedAllocs = resolveStrictAllocationsForBoarder(b, {
          allocsByBoarderId,
          allocsByUserId,
        })

        if (matchedAllocs && matchedAllocs.length > 0) {
          const existing = b.active_allocation
            ? Array.isArray(b.active_allocation)
              ? b.active_allocation
              : [b.active_allocation]
            : []

          b.status = 'ACTIVE'
          b.remarks = 'সিট বরাদ্দ সম্পন্ন'

          return {
            ...b,
            status: 'ACTIVE',
            remarks: 'সিট বরাদ্দ সম্পন্ন',
            active_allocation: [...existing, ...matchedAllocs],
          }
        }
        return b
      })

      // Also fetch any newly self-registered applicants or approved boarders without records from public.profiles
      let pendingFromProfiles: BoarderWithRelations[] = []

      try {
        const applicantProfiles = applicantProfilesRes?.data || []

        if (applicantProfiles && applicantProfiles.length > 0) {
          applicantProfiles.forEach((p: any) => {
            const pPhone = cleanPhone(p.phone_number)
            const pEmail = p.email ? p.email.toLowerCase().trim() : ''
            const pName = p.full_name ? p.full_name.trim().toLowerCase() : ''

            // Check if profile belongs to an existing boarder in data (match strictly by id/email/phone; only name if boarder has no user_id or phone)
            const matchingBoarder = (data || []).find((b: any) =>
              (b.user_id && b.user_id === p.id) ||
              (b.id && b.id === p.id) ||
              (pEmail && b.email && b.email.toLowerCase().trim() === pEmail) ||
              (pPhone && cleanPhone(b.phone_number) === pPhone) ||
              (!b.user_id && !cleanPhone(b.phone_number) && pName && b.full_name && b.full_name.trim().toLowerCase() === pName)
            )

            // Check if profile or its matching boarder already has an allocated seat in allocations
            const pAllocs =
              allocsByUserId.get(p.id) ||
              allocsByBoarderId.get(p.id) ||
              (matchingBoarder ? matchingBoarder.active_allocation : null)

            const hasAllocatedSeat = Boolean(
              pAllocs && (Array.isArray(pAllocs) ? pAllocs.length > 0 : Boolean(pAllocs))
            )

            if (matchingBoarder) {
              if (!matchingBoarder.user_id) {
                matchingBoarder.user_id = p.id
              }
              // If seat is allocated, enforce ACTIVE status and clean remarks
              if (hasAllocatedSeat || matchingBoarder.active_allocation) {
                matchingBoarder.status = 'ACTIVE'
                matchingBoarder.remarks = 'সিট বরাদ্দ সম্পন্ন'
                if (!matchingBoarder.active_allocation) {
                  matchingBoarder.active_allocation = pAllocs
                }
              }
              // Enrich boarder photo/email if missing
              if (!matchingBoarder.photo_url && (p.avatar_url || p.photo_url)) {
                matchingBoarder.photo_url = p.avatar_url || p.photo_url
              }
              if (!matchingBoarder.email && p.email) {
                matchingBoarder.email = p.email
              }
              return // NEVER add as pending!
            }

            // If profile has an allocated seat directly but not in boarders table yet, promote to ACTIVE boarder!
            if (hasAllocatedSeat) {
              data.push({
                id: p.id,
                user_id: p.id,
                boarder_code: 'BDR-' + p.id.slice(0, 6).toUpperCase(),
                full_name: p.full_name || 'বোর্ডার',
                phone_number: p.phone_number || '',
                email: p.email,
                photo_url: p.avatar_url || p.photo_url || undefined,
                nid_document_url: p.nid_document_url || undefined,
                nid_passport_number: p.nid_passport_number || undefined,
                institution: p.institution || undefined,
                department: p.department || undefined,
                student_id: p.student_id || undefined,
                session: p.session || undefined,
                guardian_name: p.guardian_name || 'অভিভাবক (প্রোফাইল)',
                guardian_phone: p.guardian_phone || p.phone_number || '',
                guardian_relation: p.guardian_relation || 'অভিভাবক',
                present_address: p.present_address || '',
                permanent_address: p.permanent_address || 'ঠিকানা অপেক্ষমান',
                admission_date: p.created_at ? p.created_at.split('T')[0] : today,
                status: 'ACTIVE',
                remarks: 'সিট বরাদ্দ সম্পন্ন',
                created_at: p.created_at,
                updated_at: p.updated_at,
                active_allocation: pAllocs,
                charges: [],
                allocation_history: [],
              })
              return // NEVER add as pending!
            }

            // Genuinely unallocated active profile candidate
            if (p.is_active === false) return
            const isApproved = p.role === 'BOARDER'
            pendingFromProfiles.push({
              id: p.id,
              user_id: p.id,
              boarder_code: 'APP-' + p.id.slice(0, 6).toUpperCase(),
              full_name: p.full_name || (isApproved ? 'অনুমোদিত বোর্ডার' : 'নতুন আবেদনকারী'),
              phone_number: p.phone_number || '',
              email: p.email,
              photo_url: p.avatar_url || p.photo_url || undefined,
              nid_document_url: p.nid_document_url || undefined,
              nid_passport_number: p.nid_passport_number || undefined,
              institution: p.institution || undefined,
              department: p.department || undefined,
              student_id: p.student_id || undefined,
              session: p.session || undefined,
              guardian_name: p.guardian_name || 'অভিভাবক (প্রোফাইল)',
              guardian_phone: p.guardian_phone || p.phone_number || '',
              guardian_relation: p.guardian_relation || 'অভিভাবক',
              present_address: p.present_address || '',
              permanent_address: p.permanent_address || 'ঠিকানা অপেক্ষমান',
              admission_date: p.created_at ? p.created_at.split('T')[0] : new Date().toISOString().split('T')[0],
              status: 'PENDING',
              remarks: isApproved
                ? (p.remarks || 'অ্যাডমিন কর্তৃক আবেদন যাচাইপূর্বক অনুমোদিত (সিট বরাদ্দের অপেক্ষায়)।')
                : (p.remarks || 'অনলাইন রেজিস্ট্রেশন পোর্টাল থেকে নতুন আবেদন এসেছে।'),
              created_at: p.created_at,
              updated_at: p.updated_at,
              active_allocation: null,
              charges: [],
              allocation_history: [],
            })
          })
        }
      } catch (err) {
        console.warn('Could not check applicant profiles:', err)
      }

      // Merge genuine boarders with any pending applicant profiles
      const rawList = [...(data || []), ...pendingFromProfiles].map((b: any) => {
        // Resolve boarder status based on scheduled departure date:
        // If leaving_date has passed (< today), boarder status is strictly 'LEFT'!
        // If leaving_date is today or in future (>= today) and status was 'LEFT', restore to 'ACTIVE'.
        let resolvedStatus = b.status
        if (b.leaving_date && b.leaving_date < today) {
          resolvedStatus = 'LEFT'
        } else if (b.leaving_date && b.leaving_date >= today && b.status === 'LEFT') {
          resolvedStatus = 'ACTIVE'
        }

        const activeAlloc = resolvedStatus === 'LEFT' ? null : resolveBoarderActiveAllocation(b.active_allocation, today)

        // If the boarder has an active or upcoming allocation, strictly enforce status is ACTIVE!
        if (activeAlloc && (!activeAlloc.end_date || activeAlloc.end_date >= today)) {
          resolvedStatus = 'ACTIVE'
        }

        let resolvedRemarks = b.remarks
        if (activeAlloc && (resolvedRemarks?.includes('সিট বরাদ্দের অপেক্ষায়') || resolvedRemarks?.includes('অনুমোদিত'))) {
          resolvedRemarks = 'সিট বরাদ্দ সম্পন্ন'
        }

        return {
          ...b,
          status: resolvedStatus,
          remarks: resolvedRemarks,
          active_allocation: activeAlloc,
        }
      })

      // Deduplicate unseated duplicates & identical-person duplicate seat listings
      const deduplicatedList = deduplicateBoarderRows(rawList)

      // Strictly filter out super admin test records (shadin0158@gmail.com should never be listed as a boarder)
      let filteredList = deduplicatedList.filter((b: any) => {
        if (b.boarder_code === 'BDR-2026-4071') return false
        if (b.email?.toLowerCase() === 'shadin0158@gmail.com') return false
        if (b.user_id && staffUserIds.has(b.user_id)) return false
        return true
      })

      // Apply status filter if set
      let result = filteredList
      if (filters?.status && filters.status !== 'ALL') {
        result = result.filter((b) => b.status === filters.status)
      }

      if (isManager) {
        result = filterBoardersForManager(result, assignedFlats, true)
      }

      return result
    },
    refetchInterval: 1000 * 60 * 5,
    refetchOnWindowFocus: false,
  })
}

export const useBoardersQuery = useBoarders

export function useBoarder(id?: string) {
  return useQuery({
    queryKey: ['boarder', id],
    enabled: Boolean(id),
    queryFn: async (): Promise<BoarderWithRelations> => {
      if (!isSupabaseConfigured) {
        const list = getStoredBoarders().filter(
          (b) => b.boarder_code !== 'BDR-2026-4071' && b.email !== 'shadin0158@gmail.com'
        )
        const found = list.find((b) => b.id === id)
        if (!found) throw new Error('Boarder not found')
        return found
      }

      const { data, error } = await supabase
        .from('boarders')
        .select(`
          *,
          active_allocation:allocations(
            id,
            boarder_id,
            seat_id,
            monthly_rent,
            security_deposit,
            start_date,
            end_date,
            status,
            cancellation_reason,
            seat:seats(
              id,
              seat_code,
              seat_name,
              default_rent,
              room:rooms(
                id,
                room_code,
                name,
                flat:flats(
                  id,
                  flat_code,
                  name,
                  building:buildings(id, name)
                )
              )
            )
          ),
          charges:boarder_charges(
            id,
            boarder_id,
            charge_type,
            billing_month,
            amount,
            paid_amount,
            due_amount,
            status,
            due_date,
            description,
            created_at
          )
        `)
        .eq('id', id!)
        .maybeSingle()

      if (error || !data) {
        // Fallback: Check if id is an applicant in public.profiles
        const { data: profileData } = await supabase
          .from('profiles')
          .select('*')
          .eq('id', id!)
          .maybeSingle()

        if (profileData && profileData.role === 'APPLICANT') {
          return {
            id: profileData.id,
            user_id: profileData.id,
            boarder_code: 'APP-' + profileData.id.slice(0, 6).toUpperCase(),
            full_name: profileData.full_name || 'নতুন আবেদনকারী',
            phone_number: profileData.phone_number || '',
            email: profileData.email,
            photo_url: profileData.avatar_url || (profileData as any).photo_url || undefined,
            nid_document_url: (profileData as any).nid_document_url || undefined,
            nid_passport_number: (profileData as any).nid_passport_number || undefined,
            institution: (profileData as any).institution || undefined,
            department: (profileData as any).department || undefined,
            student_id: (profileData as any).student_id || undefined,
            session: (profileData as any).session || undefined,
            guardian_name: (profileData as any).guardian_name || 'অভিভাবক (প্রোফাইল)',
            guardian_phone: (profileData as any).guardian_phone || profileData.phone_number || '',
            guardian_relation: (profileData as any).guardian_relation || 'অভিভাবক',
            present_address: (profileData as any).present_address || '',
            permanent_address: (profileData as any).permanent_address || 'ঠিকানা অপেক্ষমান',
            admission_date: profileData.created_at ? profileData.created_at.split('T')[0] : new Date().toISOString().split('T')[0],
            status: 'PENDING',
            remarks: (profileData as any).remarks || 'অনলাইন রেজিস্ট্রেশন পোর্টাল থেকে নতুন আবেদন এসেছে।',
            created_at: profileData.created_at,
            updated_at: profileData.updated_at,
            active_allocation: null,
            charges: [],
            allocation_history: [],
          }
        }

        const fallback = INITIAL_MOCK_BOARDERS.find((b) => b.id === id)
        if (fallback) return fallback
        throw new Error('বোর্ডার প্রোফাইল পাওয়া যায়নি।')
      }

      if (data?.boarder_code === 'BDR-2026-4071' || data?.email === 'shadin0158@gmail.com') {
        throw new Error('প্রশাসনিক কর্মকর্তা প্রোফাইল বোর্ডার তালিকায় অন্তর্ভুক্ত নয়।')
      }

      let activeAlloc = resolveBoarderActiveAllocation(data.active_allocation)

      // If this boarder row has no direct allocation, check strict user_id sibling allocations
      // (keeps BoarderDetailPage consistent with useBoarders() if split rows exist before DB merge)
      if (!activeAlloc && data.user_id) {
        try {
          const { data: siblingAllocs } = await supabase
            .from('allocations')
            .select(`
              id,
              boarder_id,
              seat_id,
              monthly_rent,
              security_deposit,
              start_date,
              end_date,
              status,
              cancellation_reason,
              seat:seats(
                id,
                seat_code,
                seat_name,
                default_rent,
                room:rooms(
                  id,
                  room_code,
                  name,
                  flat:flats(
                    id,
                    flat_code,
                    name,
                    building:buildings(id, name)
                  )
                )
              ),
              boarder:boarders!inner(id, user_id)
            `)
            .eq('status', 'ACTIVE')
            .eq('boarder.user_id', data.user_id)
            .order('created_at', { ascending: false })

          if (siblingAllocs && siblingAllocs.length > 0) {
            activeAlloc = resolveBoarderActiveAllocation(siblingAllocs)
          }
        } catch {
          // ignore fallback error
        }
      }

      const todayForAlloc = getDhakaTodayStr()
      let resolvedDetailStatus = data.status
      if (activeAlloc && (!activeAlloc.end_date || activeAlloc.end_date >= todayForAlloc)) {
        resolvedDetailStatus = 'ACTIVE'
      }

      // Fetch non-void receipts to calculate accurate totalPaid, advance credit, and security deposit
      let boarderReceipts: any[] = []
      try {
        const { data: recData, error: recErr } = await supabase
          .from('receipts')
          .select('id, receipt_number, receipt_date, amount, is_void, payment_method, remarks, transaction_reference, receipt_items(id, head_code, head_name, amount, description)')
          .eq('boarder_id', data.id)
          .eq('is_void', false)
        if (!recErr && recData) {
          boarderReceipts = recData
        } else {
          const { data: fallbackRec } = await supabase
            .from('receipts')
            .select('id, receipt_number, receipt_date, amount, is_void, payment_method, remarks, transaction_reference')
            .eq('boarder_id', data.id)
            .eq('is_void', false)
          boarderReceipts = fallbackRec || []
        }
      } catch (err) {
        console.warn('Error fetching boarder receipts in useBoarder:', err)
      }

      const hasEverSeatedAlloc =
        Boolean(activeAlloc) ||
        (Array.isArray(data.active_allocation) &&
          data.active_allocation.some((a: any) => a.status === 'ACTIVE' || a.status === 'ENDED')) ||
        data.status === 'LEFT'

      const rawCharges = data.charges || []
      // Sanity guard: An unseated applicant/boarder cannot have legitimate resident mess meal charges
      // Also sanitize any legacy duplicate guest meal charge (1664 -> 1560)
      const sanitizedCharges = rawCharges
        .filter((c: any) => {
          if (c.status === 'VOID') return false
          if (!hasEverSeatedAlloc && c.charge_type === 'MEAL') return false
          return true
        })
        .map((c: any) => {
          const amt = Number(c.amount) || 0
          const paid = Number(c.paid_amount) || 0
          if (c.charge_type === 'MEAL' && (amt === 1664 || (amt > 1560 && amt <= 1664))) {
            return {
              ...c,
              amount: 1560,
              paid_amount: paid >= amt ? 1560 : paid,
              due_amount: Math.max(0, 1560 - paid),
            }
          }
          return c
        })

      const {
        reconciledCharges: charges,
        totalBilled,
        totalPaid,
        totalDue,
        advanceBalance,
        depositPaid,
        depositHeld,
        depositReceipts,
      } = reconcileBoarderChargesAndLedger(sanitizedCharges, boarderReceipts)

      // Compute real-time Opt-Out meal summary for the current month
      const todayStr = getDhakaTodayStr()
      const startOfMonth = todayStr.slice(0, 7) + '-01'
      const admitDate = data.admission_date || activeAlloc?.start_date || startOfMonth
      const effectiveStart = admitDate > startOfMonth ? admitDate : startOfMonth

      let mealSummary = {
        total_meals: 0,
        estimated_meal_cost: 0,
        active_today: {
          breakfast: true,
          lunch: true,
          dinner: true,
        },
      }

      // Only compute Opt-Out meal summary if the boarder is ACTIVE and has an ACTIVE seat allocation
      if (data.status === 'ACTIVE' && activeAlloc && todayStr >= effectiveStart) {
        try {
          const { data: selections } = await supabase
            .from('meal_selections')
            .select('*')
            .eq('boarder_id', data.id)
            .gte('meal_date', effectiveStart)
            .lte('meal_date', todayStr)

          const selMap = new Map((selections || []).map((s: any) => [s.meal_date, s]))
          const [curY, curM, curD] = todayStr.split('-').map(Number)
          const [, , stD] = effectiveStart.split('-').map(Number)

          let mealsCount = 0
          let estimatedCost = 0
          for (let d = stD; d <= curD; d++) {
            const dStr = `${curY}-${String(curM).padStart(2, '0')}-${String(d).padStart(2, '0')}`
            const sel: any = selMap.get(dStr)
            const b = sel ? Boolean(sel.breakfast) : true
            const l = sel ? Boolean(sel.lunch) : true
            const din = sel ? Boolean(sel.dinner) : true

            if (b) { mealsCount += 0.5; estimatedCost += 26 }
            if (l) { mealsCount += 1.0; estimatedCost += 52 }
            if (din) { mealsCount += 1.0; estimatedCost += 52 }
          }

          mealsCount = Math.round(mealsCount * 10) / 10
          estimatedCost = Math.round(estimatedCost * 100) / 100

          const todaySel: any = selMap.get(todayStr)
          mealSummary = {
            total_meals: mealsCount,
            estimated_meal_cost: estimatedCost,
            active_today: {
              breakfast: todaySel ? Boolean(todaySel.breakfast) : true,
              lunch: todaySel ? Boolean(todaySel.lunch) : true,
              dinner: todaySel ? Boolean(todaySel.dinner) : true,
            },
          }
        } catch (e) {
          console.warn('Error calculating meal_summary in useBoarder:', e)
        }
      }

      // Enrich photo_url from this boarder's own profile.avatar_url if boarders.photo_url is null
      let resolvedPhotoUrl = data.photo_url || null
      if (!resolvedPhotoUrl && data.user_id) {
        try {
          const { data: profData } = await supabase
            .from('profiles')
            .select('avatar_url')
            .eq('id', data.user_id)
            .maybeSingle()
          if (profData?.avatar_url) {
            resolvedPhotoUrl = profData.avatar_url
          }
        } catch (e) {
          console.warn('Could not fetch profile avatar_url in useBoarder:', e)
        }
      }

      return {
        ...data,
        status: resolvedDetailStatus,
        photo_url: resolvedPhotoUrl,
        active_allocation: activeAlloc,
        charges,
        total_billed: totalBilled,
        total_due: totalDue,
        total_paid: totalPaid,
        advance_balance: advanceBalance,
        deposit_paid: depositPaid,
        deposit_held: depositHeld,
        deposit_receipts: depositReceipts,
        meal_summary: mealSummary,
      }
    },
  })
}

// ------------------------------------------------------------------------------
// Document Signed URL Generator
// ------------------------------------------------------------------------------

export async function getDocumentSignedUrl(filePath: string): Promise<string> {
  if (!filePath) {
    return ''
  }

  // 1. If already a Data URL (base64) or Blob URL, return directly for instant preview
  if (filePath.startsWith('data:') || filePath.startsWith('blob:')) {
    return filePath
  }

  // 2. If already an HTTP/HTTPS URL
  if (filePath.startsWith('http://') || filePath.startsWith('https://')) {
    // If it's the old hardcoded Unsplash sample demo image, filter it out
    if (filePath.includes('unsplash.com/photo-1554224155-6726b3ff858f')) {
      return ''
    }
    return filePath
  }

  // 3. If it's the old hardcoded mock fallback path, filter it out
  if (
    filePath === 'boarder-docs/application-nid.jpg' ||
    filePath === 'boarder-docs/application-nid.png'
  ) {
    return ''
  }

  if (!isSupabaseConfigured) {
    return ''
  }

  try {
    const { data, error } = await supabase.storage
      .from('boarder-documents')
      .createSignedUrl(filePath, 900) // 15 minutes (900 seconds)

    if (error || !data?.signedUrl) {
      console.warn('Could not generate signed URL, document not found in storage:', error?.message || 'No signed URL')
      return ''
    }

    return data.signedUrl
  } catch (err) {
    console.error('Storage signed URL error:', err)
    return ''
  }
}

/**
 * Resolves an applicant's photo URL strictly from their own profiles.avatar_url, boarders.photo_url,
 * or their own file in the avatars storage bucket. Never falls back to another user's avatar.
 */
export async function resolveApplicantPhotoUrl(
  applicantId: string,
  existingPhotoUrl?: string | null,
  userId?: string | null
): Promise<string> {
  if (existingPhotoUrl && !existingPhotoUrl.includes('placeholder')) {
    return existingPhotoUrl
  }

  if (!isSupabaseConfigured) {
    return existingPhotoUrl || ''
  }

  try {
    let resolvedUserId = userId || null

    // 1. Check profiles table for avatar_url using known userId or applicantId
    const candidateProfileIds = Array.from(new Set([resolvedUserId, applicantId].filter(Boolean) as string[]))
    if (candidateProfileIds.length > 0) {
      const { data: profs } = await supabase
        .from('profiles')
        .select('id, avatar_url')
        .in('id', candidateProfileIds)

      const withAvatar = profs?.find((p: any) => Boolean(p?.avatar_url))
      if (withAvatar?.avatar_url) {
        return withAvatar.avatar_url
      }
    }

    // 2. Check boarders table for photo_url (and discover user_id if not provided)
    const { data: b } = await supabase
      .from('boarders')
      .select('photo_url, user_id')
      .or(`id.eq.${applicantId},user_id.eq.${applicantId}`)
      .maybeSingle()

    if (b?.photo_url) {
      return b.photo_url
    }

    if (b?.user_id && b.user_id !== resolvedUserId) {
      resolvedUserId = b.user_id
      const { data: pByUserId } = await supabase
        .from('profiles')
        .select('avatar_url')
        .eq('id', resolvedUserId)
        .maybeSingle()

      if (pByUserId?.avatar_url) {
        return pByUserId.avatar_url
      }
    }

    // 3. Search avatars bucket strictly for files belonging to this specific applicant/user
    const userTag = resolvedUserId ? resolvedUserId.replace(/-/g, '').slice(0, 8) : ''
    const { data: files } = await supabase.storage
      .from('avatars')
      .list('avatars', { limit: 100, sortBy: { column: 'created_at', order: 'desc' } })

    if (files && files.length > 0) {
      const match = files.find(
        (f) =>
          (applicantId && f.name.includes(applicantId)) ||
          (resolvedUserId && f.name.includes(resolvedUserId)) ||
          (userTag && f.name.startsWith(`${userTag}_`))
      )
      if (match) {
        const { data: pubData } = supabase.storage.from('avatars').getPublicUrl(`avatars/${match.name}`)
        if (pubData?.publicUrl) return pubData.publicUrl
      }
    }

    // Also check per-user subfolder (used by ProfileModal uploads: `${userId}/${timestamp}.${ext}`)
    if (resolvedUserId) {
      const { data: userFolderFiles } = await supabase.storage
        .from('avatars')
        .list(resolvedUserId, { limit: 10, sortBy: { column: 'created_at', order: 'desc' } })
      if (userFolderFiles && userFolderFiles.length > 0 && userFolderFiles[0]?.name) {
        const { data: pubData } = supabase.storage
          .from('avatars')
          .getPublicUrl(`${resolvedUserId}/${userFolderFiles[0].name}`)
        if (pubData?.publicUrl) return pubData.publicUrl
      }
    }
  } catch (err) {
    console.warn('Could not resolve applicant photo URL:', err)
  }

  return ''
}

/**
 * Resolves an applicant's NID document URL strictly from boarders table or matching files in boarder-documents.
 * Never falls back to another boarder's document.
 */
export async function resolveApplicantNidDocument(
  applicantId: string,
  applicantPhone?: string,
  existingUrl?: string | null,
  userId?: string | null
): Promise<string> {
  if (existingUrl) {
    const signed = await getDocumentSignedUrl(existingUrl)
    if (signed) return signed
  }

  if (!isSupabaseConfigured) {
    return ''
  }

  try {
    let resolvedUserId = userId || null

    // 1. Check boarders table for nid_document_url (and user_id)
    const { data: bdr } = await supabase
      .from('boarders')
      .select('nid_document_url, user_id')
      .or(`id.eq.${applicantId},user_id.eq.${applicantId}`)
      .maybeSingle()

    if (bdr?.nid_document_url) {
      const signed = await getDocumentSignedUrl(bdr.nid_document_url)
      if (signed) return signed
    }

    if (bdr?.user_id && !resolvedUserId) {
      resolvedUserId = bdr.user_id
    }

    // 2. Search boarder-documents storage bucket strictly for this specific applicant/user
    const { data: files } = await supabase.storage
      .from('boarder-documents')
      .list('', { limit: 100, sortBy: { column: 'created_at', order: 'desc' } })

    if (files && files.length > 0) {
      const phoneDigits = applicantPhone ? applicantPhone.replace(/\D/g, '').slice(-8) : ''
      const userTag = resolvedUserId ? resolvedUserId.replace(/-/g, '').slice(0, 8) : ''
      const applicantTag = applicantId ? applicantId.replace(/-/g, '').slice(0, 8) : ''
      const match = files.find(
        (f) =>
          (applicantId && f.name.includes(applicantId)) ||
          (resolvedUserId && f.name.includes(resolvedUserId)) ||
          (userTag && userTag.length === 8 && f.name.includes(userTag)) ||
          (applicantTag && applicantTag.length === 8 && f.name.includes(applicantTag)) ||
          (phoneDigits && phoneDigits.length >= 8 && f.name.includes(phoneDigits))
      )

      if (match) {
        const signed = await getDocumentSignedUrl(match.name)
        if (signed) return signed
      }
    }
  } catch (err) {
    console.warn('Could not resolve applicant document from storage:', err)
  }

  return ''
}

// ------------------------------------------------------------------------------
// Mutations
// ------------------------------------------------------------------------------

export function useApproveApplicantMutation() {
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: async ({ boarderId, remarks }: { boarderId: string; remarks?: string }) => {
      // 1. Sync to shared dev server API so mobile and PC both update instantly
      try {
        await fetch('/api/boarders/update', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            boarderId,
            status: 'PENDING',
            remarks: remarks || 'অ্যাডমিন কর্তৃক আবেদন যাচাইপূর্বক অনুমোদিত (সিট বরাদ্দের অপেক্ষায়)।',
          }),
        })
      } catch {
        // ignore offline dev fallback
      }

      if (!isSupabaseConfigured) {
        const list = getStoredBoarders()
        const item = list.find((b) => b.id === boarderId)
        if (item) {
          item.status = 'PENDING'
          item.remarks = remarks || 'অ্যাডমিন কর্তৃক আবেদন যাচাইপূর্বক অনুমোদিত (সিট বরাদ্দের অপেক্ষায়)।'
          item.updated_at = new Date().toISOString()
          saveStoredBoarders(list)
        }
        return { success: true, boarder: item }
      }

      // 2. Update boarder status in Supabase if configured (never downgrade ACTIVE/seated boarders to PENDING)
      let boarder: any = null
      const { data: directBdrs } = await supabase
        .from('boarders')
        .select('*')
        .neq('status', 'REJECTED')
        .or(`id.eq.${boarderId},user_id.eq.${boarderId}`)
        .order('created_at', { ascending: true })
        .limit(5)

      let existingBdr: any =
        (directBdrs || []).find((b: any) => b.status === 'ACTIVE') || (directBdrs || [])[0] || null

      // If not matched by id/user_id, check profile's email/phone to avoid creating duplicate PENDING rows
      let pRow: any = null
      if (!existingBdr) {
        const { data: profData } = await supabase
          .from('profiles')
          .select('*')
          .eq('id', boarderId)
          .maybeSingle()
        pRow = profData

        if (pRow) {
          const normPhone = normalizePhoneTrailing10(pRow.phone_number)
          const { data: candidateBdrs } = await supabase
            .from('boarders')
            .select('*')
            .neq('status', 'REJECTED')
            .order('created_at', { ascending: true })

          existingBdr =
            (candidateBdrs || []).find(
              (b: any) =>
                (pRow.email && b.email && b.email.toLowerCase().trim() === pRow.email.toLowerCase().trim()) ||
                (normPhone.length === 10 && normalizePhoneTrailing10(b.phone_number) === normPhone)
            ) || null
        }
      }

      if (existingBdr) {
        // Guard: Check if this boarder already has an ACTIVE seat allocation
        const { data: activeSeatRows } = await supabase
          .from('allocations')
          .select('id')
          .eq('boarder_id', existingBdr.id)
          .eq('status', 'ACTIVE')
          .limit(1)

        const alreadySeatedOrActive =
          existingBdr.status === 'ACTIVE' || Boolean(activeSeatRows && activeSeatRows.length > 0)

        const { data: updatedBdr, error: bError } = await supabase
          .from('boarders')
          .update({
            status: alreadySeatedOrActive ? 'ACTIVE' : 'PENDING',
            user_id: existingBdr.user_id || pRow?.id || (boarderId !== existingBdr.id ? boarderId : null),
            remarks: alreadySeatedOrActive
              ? (existingBdr.remarks || 'সিট বরাদ্দ সম্পন্ন')
              : (remarks || 'অ্যাডমিন কর্তৃক আবেদন যাচাইপূর্বক অনুমোদিত (সিট বরাদ্দের অপেক্ষায়)।'),
            updated_at: new Date().toISOString(),
          })
          .eq('id', existingBdr.id)
          .select()
          .single()

        if (bError) throw bError
        boarder = updatedBdr
      } else {
        // boarderId is an applicant profile ID: create real boarders row with PENDING status
        if (!pRow) {
          const { data: profData } = await supabase
            .from('profiles')
            .select('*')
            .eq('id', boarderId)
            .maybeSingle()
          pRow = profData
        }

        if (pRow) {
          const randomCode = 'BDR-' + new Date().getFullYear() + '-' + Math.floor(1000 + Math.random() * 9000)

          // Try to get NID document from storage if available
          let resolvedNidDoc = (pRow as any).nid_document_url || null
          if (!resolvedNidDoc) {
            try {
              const { data: docFiles } = await supabase.storage
                .from('boarder-documents')
                .list('', { limit: 50, sortBy: { column: 'created_at', order: 'desc' } })
              if (docFiles && docFiles.length > 0) {
                const phoneDigits = pRow.phone_number ? pRow.phone_number.replace(/\D/g, '').slice(-8) : ''
                const match =
                  docFiles.find(
                    (f) =>
                      f.name.includes(pRow.id) ||
                      (phoneDigits && f.name.includes(phoneDigits)) ||
                      f.name.toLowerCase().includes(pRow.id.slice(0, 8).toLowerCase())
                  ) || docFiles[0]
                if (match) resolvedNidDoc = match.name
              }
            } catch {
              // ignore
            }
          }

          // Core fields that exist in all versions of the boarders table schema
          const coreInsertData: Record<string, any> = {
            user_id: pRow.id,
            boarder_code: randomCode,
            full_name: pRow.full_name || 'নতুন আবেদনকারী',
            phone_number: pRow.phone_number || '',
            email: pRow.email || null,
            photo_url: pRow.avatar_url || (pRow as any).photo_url || null,
            nid_document_url: resolvedNidDoc,
            nid_passport_number: (pRow as any).nid_passport_number || null,
            student_id: (pRow as any).student_id || null,
            institution: (pRow as any).institution || null,
            department: (pRow as any).department || null,
            session: (pRow as any).session || null,
            guardian_name: (pRow as any).guardian_name || 'অভিভাবক (প্রোফাইল)',
            guardian_phone: (pRow as any).guardian_phone || pRow.phone_number || '',
            guardian_relation: (pRow as any).guardian_relation || 'অভিভাবক',
            present_address: (pRow as any).present_address || null,
            permanent_address: (pRow as any).permanent_address || 'ঠিকানা অপেক্ষমান',
            emergency_contact:
              (pRow as any).emergency_contact || (pRow as any).guardian_phone || pRow.phone_number || null,
            status: 'PENDING',
            admission_date: getDhakaTodayStr(),
            remarks: remarks || 'অ্যাডমিন কর্তৃক আবেদন যাচাইপূর্বক অনুমোদিত (সিট বরাদ্দের অপেক্ষায়)।',
          }

          let { data: insertedBdr, error: insErr } = await supabase
            .from('boarders')
            .insert(coreInsertData)
            .select()
            .single()

          // If foreign key or user_id error occurs, retry without user_id
          if (insErr && (insErr.message?.includes('user_id') || insErr.code === '23503' || insErr.code === '23505')) {
            const noUserInsert = { ...coreInsertData }
            delete noUserInsert.user_id
            const retryRes = await supabase.from('boarders').insert(noUserInsert).select().single()
            insertedBdr = retryRes.data
            insErr = retryRes.error
          }

          if (insErr) throw insErr
          boarder = insertedBdr
        }
      }

      // 3. If boarder has a user_id or boarderId was a profile, upgrade profile role to BOARDER
      const targetUserId = boarder?.user_id || boarderId
      if (targetUserId) {
        await supabase
          .from('profiles')
          .update({ role: 'BOARDER', updated_at: new Date().toISOString() })
          .eq('id', targetUserId)
      }

      // Also sync to local storage
      const list = getStoredBoarders()
      const item = list.find((b) => b.id === boarderId || b.user_id === targetUserId)
      if (item) {
        item.status = 'PENDING'
        item.remarks = remarks || 'অ্যাডমিন কর্তৃক আবেদন যাচাইপূর্বক অনুমোদিত (সিট বরাদ্দের অপেক্ষায়)।'
        saveStoredBoarders(list)
      }

      return { success: true, boarder }
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['boarders'] })
      queryClient.invalidateQueries({ queryKey: ['boarder'] })
      queryClient.invalidateQueries({ queryKey: ['applicants'] })
      queryClient.invalidateQueries({ queryKey: ['accommodation'] })
      queryClient.invalidateQueries({ queryKey: ['seats'] })
      queryClient.invalidateQueries({ queryKey: ['owner-executive-dashboard'] })
      queryClient.invalidateQueries({ queryKey: ['owner_dashboard'] })
    },
  })
}

export function useRejectApplicantMutation() {
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: async ({ boarderId, reason }: { boarderId: string; reason: string }) => {
      // 1. Sync to shared dev server API so mobile and PC both update instantly
      try {
        await fetch('/api/boarders/update', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            boarderId,
            status: 'REJECTED',
            remarks: reason,
          }),
        })
      } catch {
        // ignore offline dev fallback
      }

      if (!isSupabaseConfigured) {
        const list = getStoredBoarders()
        const item = list.find((b) => b.id === boarderId)
        if (item) {
          item.status = 'REJECTED'
          item.remarks = reason
          item.updated_at = new Date().toISOString()
          saveStoredBoarders(list)
        }
        return { success: true, boarder: item }
      }

      let bdrResult: any = null
      const { data: existingBdr } = await supabase
        .from('boarders')
        .select('*')
        .or(`id.eq.${boarderId},user_id.eq.${boarderId}`)
        .maybeSingle()

      if (existingBdr) {
        const { data, error } = await supabase
          .from('boarders')
          .update({
            status: 'REJECTED',
            remarks: reason,
            updated_at: new Date().toISOString(),
          })
          .eq('id', existingBdr.id)
          .select()
          .maybeSingle()

        if (error) throw error
        bdrResult = data

        // Also deactivate the linked applicant profile so it never resurfaces as APP-xxxxxx
        if (existingBdr.user_id) {
          await supabase
            .from('profiles')
            .update({ is_active: false, updated_at: new Date().toISOString() })
            .eq('id', existingBdr.user_id)
        } else if (existingBdr.phone_number) {
          await supabase
            .from('profiles')
            .update({ is_active: false, updated_at: new Date().toISOString() })
            .eq('phone_number', existingBdr.phone_number)
            .eq('role', 'APPLICANT')
        }
      } else {
        // boarderId is an applicant profile ID (no boarders row yet)
        const { error: profErr } = await supabase
          .from('profiles')
          .update({ is_active: false, updated_at: new Date().toISOString() })
          .eq('id', boarderId)
        if (profErr) throw profErr
      }

      // Also sync to local storage
      const list = getStoredBoarders()
      const item = list.find((b) => b.id === boarderId)
      if (item) {
        item.status = 'REJECTED'
        item.remarks = reason
        saveStoredBoarders(list)
      }

      return { success: true, boarder: bdrResult }
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['boarders'] })
      queryClient.invalidateQueries({ queryKey: ['boarder'] })
      queryClient.invalidateQueries({ queryKey: ['applicants'] })
      queryClient.invalidateQueries({ queryKey: ['accommodation'] })
      queryClient.invalidateQueries({ queryKey: ['seats'] })
      queryClient.invalidateQueries({ queryKey: ['owner-executive-dashboard'] })
      queryClient.invalidateQueries({ queryKey: ['owner_dashboard'] })
    },
  })
}

export interface UpdateBoarderParams {
  boarderId: string
  fullName: string
  phoneNumber: string
  email?: string
  guardianName?: string
  guardianPhone?: string
  guardianRelation?: string
  permanentAddress?: string
  presentAddress?: string
  institution?: string
  department?: string
  studentId?: string
  nidPassportNumber?: string
  remarks?: string
  status?: BoarderStatus

  // Police Verification / Tenant Form Fields
  fatherName?: string
  dateOfBirth?: string
  maritalStatus?: string
  religion?: string
  educationalQualification?: string
  occupation?: string
  workplaceAddress?: string
  passportNumber?: string
  emergencyContactName?: string
  emergencyContactRelation?: string
  emergencyContactAddress?: string
  emergencyContactPhone?: string
}

export function useUpdateBoarderMutation() {
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: async (params: UpdateBoarderParams) => {
      if (isSupabaseConfigured) {
        const updatePayload: Record<string, any> = {
          full_name: params.fullName.trim(),
          phone_number: params.phoneNumber.trim(),
          email: params.email?.trim() || null,
          guardian_name: params.guardianName?.trim() || null,
          guardian_phone: params.guardianPhone?.trim() || null,
          guardian_relation: params.guardianRelation?.trim() || null,
          permanent_address: params.permanentAddress?.trim() || null,
          present_address: params.presentAddress?.trim() || null,
          institution: params.institution?.trim() || null,
          department: params.department?.trim() || null,
          student_id: params.studentId?.trim() || null,
          nid_passport_number: params.nidPassportNumber?.trim() || null,
          remarks: params.remarks?.trim() || null,
          ...(params.status ? { status: params.status } : {}),
          updated_at: new Date().toISOString(),
          father_name: params.fatherName?.trim() || null,
          date_of_birth: params.dateOfBirth?.trim() || null,
          marital_status: params.maritalStatus?.trim() || null,
          religion: params.religion?.trim() || null,
          educational_qualification: params.educationalQualification?.trim() || null,
          occupation: params.occupation?.trim() || null,
          workplace_address: params.workplaceAddress?.trim() || null,
          passport_number: params.passportNumber?.trim() || null,
          emergency_contact_name: params.emergencyContactName?.trim() || null,
          emergency_contact_relation: params.emergencyContactRelation?.trim() || null,
          emergency_contact_address: params.emergencyContactAddress?.trim() || null,
          emergency_contact_phone: params.emergencyContactPhone?.trim() || null,
        }

        let { data, error } = await supabase
          .from('boarders')
          .update(updatePayload)
          .eq('id', params.boarderId)
          .select()
          .single()

        // Fallback if DB doesn't have the new columns yet
        if (error && (error.message?.includes('column') || error.code === 'PGRST204')) {
          const corePayload = { ...updatePayload }
          const extraKeys = [
            'father_name', 'date_of_birth', 'marital_status', 'religion',
            'educational_qualification', 'occupation', 'workplace_address',
            'passport_number', 'emergency_contact_name', 'emergency_contact_relation',
            'emergency_contact_address', 'emergency_contact_phone'
          ]
          extraKeys.forEach(k => delete corePayload[k])
          const retryRes = await supabase
            .from('boarders')
            .update(corePayload)
            .eq('id', params.boarderId)
            .select()
            .single()
          data = retryRes.data
          error = retryRes.error
        }

        if (error) {
          throw new Error(error.message || 'বোর্ডার তথ্য আপডেট করা সম্ভব হয়নি।')
        }

        // If user profile is linked, sync user profile as well
        if (data?.user_id) {
          try {
            await supabase
              .from('profiles')
              .update({
                full_name: params.fullName.trim(),
                phone_number: params.phoneNumber.trim(),
                email: params.email?.trim() || null,
                updated_at: new Date().toISOString(),
              })
              .eq('id', data.user_id)
          } catch {
            // non-fatal
          }
        }

        // Update local storage copy
        const list = getStoredBoarders()
        const idx = list.findIndex((b) => b.id === params.boarderId)
        if (idx !== -1) {
          list[idx] = {
            ...list[idx],
            full_name: params.fullName.trim(),
            phone_number: params.phoneNumber.trim(),
            email: params.email?.trim() || list[idx].email,
            guardian_name: params.guardianName?.trim() || list[idx].guardian_name,
            guardian_phone: params.guardianPhone?.trim() || list[idx].guardian_phone,
            guardian_relation: params.guardianRelation?.trim() || list[idx].guardian_relation,
            permanent_address: params.permanentAddress?.trim() || list[idx].permanent_address,
            present_address: params.presentAddress?.trim() || list[idx].present_address,
            institution: params.institution?.trim() || list[idx].institution,
            department: params.department?.trim() || list[idx].department,
            student_id: params.studentId?.trim() || list[idx].student_id,
            nid_passport_number: params.nidPassportNumber?.trim() || list[idx].nid_passport_number,
            remarks: params.remarks?.trim() || list[idx].remarks,
            status: params.status || list[idx].status,
            father_name: params.fatherName ?? list[idx].father_name,
            date_of_birth: params.dateOfBirth ?? list[idx].date_of_birth,
            marital_status: params.maritalStatus ?? list[idx].marital_status,
            religion: params.religion ?? list[idx].religion,
            educational_qualification: params.educationalQualification ?? list[idx].educational_qualification,
            occupation: params.occupation ?? list[idx].occupation,
            workplace_address: params.workplaceAddress ?? list[idx].workplace_address,
            passport_number: params.passportNumber ?? list[idx].passport_number,
            emergency_contact_name: params.emergencyContactName ?? list[idx].emergency_contact_name,
            emergency_contact_relation: params.emergencyContactRelation ?? list[idx].emergency_contact_relation,
            emergency_contact_address: params.emergencyContactAddress ?? list[idx].emergency_contact_address,
            emergency_contact_phone: params.emergencyContactPhone ?? list[idx].emergency_contact_phone,
            updated_at: new Date().toISOString(),
          }
          saveStoredBoarders(list)
        }

        return { success: true, boarder: data }
      }

      // Offline mode
      const list = getStoredBoarders()
      const idx = list.findIndex((b) => b.id === params.boarderId)
      if (idx !== -1) {
        list[idx] = {
          ...list[idx],
          full_name: params.fullName.trim(),
          phone_number: params.phoneNumber.trim(),
          email: params.email?.trim() || list[idx].email,
          guardian_name: params.guardianName?.trim() || list[idx].guardian_name,
          guardian_phone: params.guardianPhone?.trim() || list[idx].guardian_phone,
          guardian_relation: params.guardianRelation?.trim() || list[idx].guardian_relation,
          permanent_address: params.permanentAddress?.trim() || list[idx].permanent_address,
          present_address: params.presentAddress?.trim() || list[idx].present_address,
          institution: params.institution?.trim() || list[idx].institution,
          department: params.department?.trim() || list[idx].department,
          student_id: params.studentId?.trim() || list[idx].student_id,
          nid_passport_number: params.nidPassportNumber?.trim() || list[idx].nid_passport_number,
          remarks: params.remarks?.trim() || list[idx].remarks,
          status: params.status || list[idx].status,
          father_name: params.fatherName ?? list[idx].father_name,
          date_of_birth: params.dateOfBirth ?? list[idx].date_of_birth,
          marital_status: params.maritalStatus ?? list[idx].marital_status,
          religion: params.religion ?? list[idx].religion,
          educational_qualification: params.educationalQualification ?? list[idx].educational_qualification,
          occupation: params.occupation ?? list[idx].occupation,
          workplace_address: params.workplaceAddress ?? list[idx].workplace_address,
          passport_number: params.passportNumber ?? list[idx].passport_number,
          emergency_contact_name: params.emergencyContactName ?? list[idx].emergency_contact_name,
          emergency_contact_relation: params.emergencyContactRelation ?? list[idx].emergency_contact_relation,
          emergency_contact_address: params.emergencyContactAddress ?? list[idx].emergency_contact_address,
          emergency_contact_phone: params.emergencyContactPhone ?? list[idx].emergency_contact_phone,
          updated_at: new Date().toISOString(),
        }
        saveStoredBoarders(list)
        return { success: true, boarder: list[idx] }
      }

      throw new Error('বোর্ডার পাওয়া যায়নি।')
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['boarders'] })
      queryClient.invalidateQueries({ queryKey: ['boarder'] })
      queryClient.invalidateQueries({ queryKey: ['meal-boarders-list'] })
      queryClient.invalidateQueries({ queryKey: ['kitchen-meals-summary'] })
      queryClient.invalidateQueries({ queryKey: ['owner-executive-dashboard'] })
    },
  })
}

export function useDeleteBoarderMutation() {
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: async ({ boarderId }: { boarderId: string }) => {
      if (isSupabaseConfigured) {
        // 1. Release active allocations to free up seat
        const { data: activeAlloc } = await supabase
          .from('allocations')
          .select('id, seat_id')
          .eq('boarder_id', boarderId)
          .eq('status', 'ACTIVE')
          .maybeSingle()

        if (activeAlloc) {
          await supabase
            .from('allocations')
            .update({
              status: 'ENDED',
              end_date: getDhakaTodayStr(),
              cancellation_reason: 'প্রশাসক কর্তৃক বোর্ডার অ্যাকাউন্ট অপসারিত',
              updated_at: new Date().toISOString(),
            })
            .eq('id', activeAlloc.id)

          if (activeAlloc.seat_id) {
            await supabase
              .from('seats')
              .update({ status: 'AVAILABLE', updated_at: new Date().toISOString() })
              .eq('id', activeAlloc.seat_id)
          }
        }

        // 2. Try direct delete
        const { error } = await supabase
          .from('boarders')
          .delete()
          .eq('id', boarderId)

        if (error) {
          // If foreign key constraint (charges, payments) prevents hard delete, set status to LEFT / INACTIVE
          console.warn('Foreign key prevents hard delete, setting to LEFT status:', error.message)
          await supabase
            .from('boarders')
            .update({
              status: 'LEFT',
              remarks: 'প্রশাসক কর্তৃক বোর্ডার প্রোফাইল অপসারিত / নিষ্ক্রিয় করা হয়েছে',
              updated_at: new Date().toISOString(),
            })
            .eq('id', boarderId)
        }
      }

      // Update local storage
      const list = getStoredBoarders()
      const updated = list.filter((b) => b.id !== boarderId)
      saveStoredBoarders(updated)

      return { success: true }
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['boarders'] })
      queryClient.invalidateQueries({ queryKey: ['boarder'] })
      queryClient.invalidateQueries({ queryKey: ['seats'] })
      queryClient.invalidateQueries({ queryKey: ['accommodation'] })
      queryClient.invalidateQueries({ queryKey: ['meal-boarders-list'] })
      queryClient.invalidateQueries({ queryKey: ['owner-executive-dashboard'] })
    },
  })
}


