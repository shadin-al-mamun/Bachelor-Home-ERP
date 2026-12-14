import React, { useState, useMemo, useCallback, useEffect } from 'react'
import { useSearchParams } from 'react-router-dom'
import {
  BedDouble,
  Plus,
  Filter,
  User,
  Wrench,
  Ban,
  CheckCircle2,
  DollarSign,
  Search,
  ArrowRightLeft,
  LogOut,
  DoorOpen,
  ArrowLeft,
  ArrowRight,
  Layers,
  Building,
  Edit3,
  Clock,
} from 'lucide-react'
import { Button, Card, Badge } from '@/components/common'
import { useSeats, useBuildings, useFlats, useRooms, useUpdateSeatStatus } from '../api/useAccommodation'
import { formatBDT, formatDateBn } from '@/utils/date'
import { formatFloorBn } from '@/utils/floor'
import SeatModal from './SeatModal'
import RoomModal from './RoomModal'
import AllocateSeatModal from './AllocateSeatModal'
import TransferSeatModal, { type CurrentAllocationTransferInfo } from './TransferSeatModal'
import CancelAllocationModal, { type AllocationCancelInfo } from './CancelAllocationModal'
import type { SeatStatus, Flat, Room, Seat } from '@/types/database'

interface SeatMatrixViewProps {
  onAllocateSeat?: (seatId: string) => void
}

export const SeatMatrixView: React.FC<SeatMatrixViewProps> = ({ onAllocateSeat }) => {
  // Navigation & Drilldown State
  const [searchParams, setSearchParams] = useSearchParams()
  const urlStatus = searchParams.get('status') || searchParams.get('filter')
  const [selectedFlatId, setSelectedFlatId] = useState<string | null>(null)
  const [selectedBuilding, setSelectedBuilding] = useState<string>('ALL')
  const [statusFilter, setStatusFilter] = useState<string>(urlStatus || 'ALL')
  const [searchQuery, setSearchQuery] = useState('')

  useEffect(() => {
    if (urlStatus && ['ALL', 'AVAILABLE', 'OCCUPIED', 'MAINTENANCE', 'NOTICE'].includes(urlStatus)) {
      setStatusFilter(urlStatus)
    }
  }, [urlStatus])

  const handleStatusFilterChange = (newStatus: string) => {
    setStatusFilter(newStatus)
    if (newStatus === 'ALL') {
      searchParams.delete('status')
      searchParams.delete('filter')
      setSearchParams(searchParams)
    } else {
      setSearchParams({ status: newStatus })
    }
  }

  // Modals
  const [isSeatModalOpen, setIsSeatModalOpen] = useState(false)
  const [editingSeat, setEditingSeat] = useState<Seat | null>(null)
  const [isRoomModalOpen, setIsRoomModalOpen] = useState(false)
  const [editingRoom, setEditingRoom] = useState<Room | null>(null)
  const [allocatingSeatId, setAllocatingSeatId] = useState<string | null>(null)
  const urlBoarderId = searchParams.get('boarderId')
  const [targetBoarderId, setTargetBoarderId] = useState<string | null>(urlBoarderId || null)

  useEffect(() => {
    if (urlBoarderId) {
      setTargetBoarderId(urlBoarderId)
    }
  }, [urlBoarderId])
  const [transferringAllocation, setTransferringAllocation] = useState<CurrentAllocationTransferInfo | null>(null)
  const [cancellingAllocation, setCancellingAllocation] = useState<AllocationCancelInfo | null>(null)

  // API Data
  const { data: buildings = [] } = useBuildings()
  const { data: flats = [] } = useFlats(selectedBuilding !== 'ALL' ? selectedBuilding : undefined)
  const { data: rooms = [] } = useRooms()
  const { data: seats = [], isLoading } = useSeats({
    status: statusFilter !== 'ALL' ? statusFilter : undefined,
  })

  const updateSeatStatusMutation = useUpdateSeatStatus()

  // Helper to resolve which flat a seat belongs to
  const getSeatFlatId = useCallback(
    (seat: any): string => {
      if (seat.room?.flat?.id) return seat.room.flat.id
      if (seat.room?.flat_id) return seat.room.flat_id
      const r = rooms.find((rm) => rm.id === seat.room_id)
      return r?.flat_id || 'UNASSIGNED'
    },
    [rooms]
  )

  // Calculate Flat-wise aggregated stats
  const flatStatsList = useMemo(() => {
    return flats.map((flat) => {
      const flatSeats = seats.filter((s) => getSeatFlatId(s) === flat.id)
      const available = flatSeats.filter((s) => s.status === 'AVAILABLE').length
      const occupied = flatSeats.filter((s) => s.status === 'OCCUPIED').length
      const maintenance = flatSeats.filter((s) => s.status === 'MAINTENANCE').length
      const notice = flatSeats.filter((s: any) => s.has_notice_to_vacate).length
      const inactive = flatSeats.filter((s) => s.status === 'INACTIVE').length
      const staff = flatSeats.filter((s: any) =>
        Boolean(
          s.is_staff ||
          s.occupant_rent === 0 ||
          s.active_allocation?.monthly_rent === 0 ||
          s.active_allocation?.remarks?.includes('স্টাফ') ||
          s.active_allocation?.remarks?.includes('কর্মচারী') ||
          s.occupant_code?.startsWith('STF-')
        )
      ).length
      const total = flatSeats.length
      const occupancyRate = total > 0 ? Math.round((occupied / total) * 100) : 0

      // Resolve building name
      const buildingObj = buildings.find((b) => b.id === flat.building_id)

      return {
        flat,
        buildingName: buildingObj?.name || 'মেইন বিল্ডিং',
        total,
        available,
        occupied,
        maintenance,
        notice,
        inactive,
        staff,
        occupancyRate,
        seats: flatSeats,
      }
    })
  }, [flats, seats, buildings, getSeatFlatId])

  // Check for any unassigned seats
  const unassignedSeats = useMemo(() => {
    const flatIds = new Set(flats.map((f) => f.id))
    return seats.filter((s) => !flatIds.has(getSeatFlatId(s)))
  }, [seats, flats, getSeatFlatId])

  // Currently active flat in drill-down mode
  const activeFlatInfo = useMemo(() => {
    if (!selectedFlatId) return null
    if (selectedFlatId === 'UNASSIGNED') {
      return {
        flat: {
          id: 'UNASSIGNED',
          name: 'অন্যান্য / সাধারণ সিট (Unassigned)',
          flat_code: 'OTHER',
          building_id: '',
          floor_number: null,
          status: 'ACTIVE' as const,
          created_at: '',
          updated_at: '',
        } as Flat,
        buildingName: 'সাধারণ',
        total: unassignedSeats.length,
        available: unassignedSeats.filter((s) => s.status === 'AVAILABLE').length,
        occupied: unassignedSeats.filter((s) => s.status === 'OCCUPIED').length,
        maintenance: unassignedSeats.filter((s) => s.status === 'MAINTENANCE').length,
        notice: unassignedSeats.filter((s: any) => s.has_notice_to_vacate).length,
        inactive: unassignedSeats.filter((s) => s.status === 'INACTIVE').length,
        occupancyRate: 0,
        seats: unassignedSeats,
      }
    }
    return flatStatsList.find((f) => f.flat.id === selectedFlatId) || null
  }, [selectedFlatId, flatStatsList, unassignedSeats])

  // Filtered flats for top-level search
  const filteredFlats = useMemo(() => {
    if (!searchQuery) return flatStatsList
    const q = searchQuery.toLowerCase()
    return flatStatsList.filter(
      (f) =>
        f.flat.name.toLowerCase().includes(q) ||
        f.flat.flat_code.toLowerCase().includes(q) ||
        f.buildingName.toLowerCase().includes(q)
    )
  }, [flatStatsList, searchQuery])

  // Rooms belonging to the active flat
  const activeFlatRooms = useMemo(() => {
    if (!selectedFlatId || selectedFlatId === 'UNASSIGNED') return []
    return rooms.filter((r) => r.flat_id === selectedFlatId)
  }, [rooms, selectedFlatId])

  // Filtered seats inside the selected flat
  const seatsInActiveFlat = useMemo(() => {
    if (!activeFlatInfo) return []
    let list = activeFlatInfo.seats

    if (searchQuery) {
      const q = searchQuery.toLowerCase()
      list = list.filter((s: any) => {
        const code = s.seat_code.toLowerCase()
        const name = s.seat_name.toLowerCase()
        const occupant = s.occupant_name?.toLowerCase() || ''
        const upcoming = s.upcoming_occupant_name?.toLowerCase() || ''
        return code.includes(q) || name.includes(q) || occupant.includes(q) || upcoming.includes(q)
      })
    }

    if (statusFilter === 'NOTICE') {
      list = list.filter((s: any) => s.has_notice_to_vacate)
    } else if (statusFilter !== 'ALL') {
      list = list.filter((s) => s.status === statusFilter)
    }

    return list
  }, [activeFlatInfo, searchQuery, statusFilter])

  // All notice seats across the hostel & advance booking count
  const allNoticeSeats = useMemo(() => {
    return seats.filter((s: any) => s.has_notice_to_vacate)
  }, [seats])

  const noticeBookedCount = useMemo(() => {
    return allNoticeSeats.filter((s: any) =>
      Boolean(s.has_upcoming_allocation && s.upcoming_occupant_name)
    ).length
  }, [allNoticeSeats])

  // Overall hostel stats
  const overallStats = useMemo(() => {
    return {
      totalFlats: flats.length,
      totalSeats: seats.length,
      available: seats.filter((s) => s.status === 'AVAILABLE').length,
      occupied: seats.filter((s) => s.status === 'OCCUPIED').length,
      maintenance: seats.filter((s) => s.status === 'MAINTENANCE').length,
      notice: seats.filter((s: any) => s.has_notice_to_vacate).length,
      noticeBooked: noticeBookedCount,
    }
  }, [flats, seats, noticeBookedCount])

  const handleQuickStatusChange = (seatId: string, currentStatus: SeatStatus) => {
    const nextStatus: SeatStatus =
      currentStatus === 'AVAILABLE'
        ? 'MAINTENANCE'
        : currentStatus === 'MAINTENANCE'
        ? 'AVAILABLE'
        : 'AVAILABLE'
    updateSeatStatusMutation.mutate({ seatId, status: nextStatus })
  }

  return (
    <div className="space-y-6 animate-fade-in">
      {/* ========================================================================= */}
      {/* 1. TOP OVERVIEW / BREADCRUMB HEADER */}
      {/* ========================================================================= */}
      {selectedFlatId && activeFlatInfo ? (
        /* Inside Flat Drilldown Header */
        <div className="glass-card p-4 sm:p-5 rounded-2xl border border-slate-800 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={() => {
                  setSelectedFlatId(null)
                  setSearchQuery('')
                  setStatusFilter('ALL')
                }}
                className="px-3 py-2 rounded-xl bg-slate-900 border border-slate-700 hover:border-slate-500 hover:bg-slate-800 text-slate-300 hover:text-white transition-all flex items-center gap-2 text-xs font-semibold shadow-sm"
              >
                <ArrowLeft className="w-4 h-4 text-primary-400" />
                <span>সকল ফ্ল্যাট</span>
              </button>

              <div>
                <div className="flex items-center gap-2">
                  <h2 className="text-lg sm:text-xl font-bold text-white tracking-tight flex items-center gap-2">
                    <DoorOpen className="w-5 h-5 text-primary-400" />
                    <span>{activeFlatInfo.flat.name}</span>
                  </h2>
                  <span className="text-[10px] font-mono px-2 py-0.5 rounded-md bg-slate-800 text-slate-300 border border-slate-700">
                    {activeFlatInfo.flat.flat_code}
                  </span>
                </div>
                <p className="text-xs text-slate-400 mt-0.5">
                  {activeFlatInfo.flat.floor_number ? `${formatFloorBn(activeFlatInfo.flat.floor_number)} • ` : ''}
                  {activeFlatInfo.buildingName} • এই ফ্ল্যাটের সকল সিট অকুপেন্সি তালিকা
                </p>
              </div>
            </div>

            {/* Quick Switch Dropdown & Add Seat */}
            <div className="flex items-center gap-2">
              <select
                value={selectedFlatId}
                onChange={(e) => {
                  setSelectedFlatId(e.target.value)
                  setSearchQuery('')
                }}
                className="py-2 px-3 rounded-xl bg-slate-900/90 border border-slate-700 text-xs text-white focus:outline-none focus:border-primary-500 cursor-pointer"
              >
                {flats.map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.name}
                  </option>
                ))}
                {unassignedSeats.length > 0 && (
                  <option value="UNASSIGNED">অন্যান্য সিট (Unassigned)</option>
                )}
              </select>

              <Button
                variant="primary"
                size="sm"
                onClick={() => {
                  setEditingSeat(null)
                  setIsSeatModalOpen(true)
                }}
                leftIcon={<Plus className="w-4 h-4" />}
              >
                নতুন সিট
              </Button>
            </div>
          </div>

          {/* KPI Statistics of this specific flat */}
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5 pt-1">
            <button
              type="button"
              onClick={() => handleStatusFilterChange('ALL')}
              className={`p-2.5 rounded-xl border text-left transition-all ${
                statusFilter === 'ALL'
                  ? 'bg-primary-600/15 border-primary-500/40 shadow-sm'
                  : 'bg-slate-900/50 border-slate-800 hover:border-slate-700'
              }`}
            >
              <span className="text-[10px] text-slate-400 block font-medium">ফ্ল্যাটের মোট সিট</span>
              <span className="text-lg font-bold text-white tracking-tight">{activeFlatInfo.total}টি</span>
            </button>

            <button
              type="button"
              onClick={() => handleStatusFilterChange('AVAILABLE')}
              className={`p-2.5 rounded-xl border text-left transition-all ${
                statusFilter === 'AVAILABLE'
                  ? 'bg-emerald-500/15 border-emerald-500/40 shadow-sm'
                  : 'bg-slate-900/50 border-slate-800 hover:border-slate-700'
              }`}
            >
              <span className="text-[10px] text-emerald-400 block font-medium">খালি সিট</span>
              <span className="text-lg font-bold text-emerald-300 tracking-tight">{activeFlatInfo.available}টি</span>
            </button>

            <button
              type="button"
              onClick={() => handleStatusFilterChange('OCCUPIED')}
              className={`p-2.5 rounded-xl border text-left transition-all ${
                statusFilter === 'OCCUPIED'
                  ? 'bg-indigo-500/15 border-indigo-500/40 shadow-sm'
                  : 'bg-slate-900/50 border-slate-800 hover:border-slate-700'
              }`}
            >
              <span className="text-[10px] text-indigo-400 block font-medium">বরাদ্দকৃত</span>
              <span className="text-lg font-bold text-indigo-300 tracking-tight">{activeFlatInfo.occupied}টি</span>
            </button>

            <button
              type="button"
              onClick={() => handleStatusFilterChange(statusFilter === 'NOTICE' ? 'ALL' : 'NOTICE')}
              className={`p-2.5 rounded-xl border text-left transition-all ${
                statusFilter === 'NOTICE'
                  ? 'bg-amber-500/25 border-amber-500/60 ring-2 ring-amber-500/40 shadow-sm'
                  : 'bg-amber-950/20 border-amber-500/30 hover:border-amber-500/50'
              }`}
            >
              <span className="text-[10px] text-amber-400 block font-medium flex items-center gap-1">
                <Clock className="w-3 h-3" />
                আসন্ন খালি
              </span>
              <span className="text-lg font-bold text-amber-300 tracking-tight">{activeFlatInfo.notice || 0}টি</span>
            </button>

            <button
              type="button"
              onClick={() => handleStatusFilterChange('MAINTENANCE')}
              className={`p-2.5 rounded-xl border text-left transition-all ${
                statusFilter === 'MAINTENANCE'
                  ? 'bg-amber-500/15 border-amber-500/40 shadow-sm'
                  : 'bg-slate-900/50 border-slate-800 hover:border-slate-700'
              }`}
            >
              <span className="text-[10px] text-slate-400 block font-medium">মেরামত চলছে</span>
              <span className="text-lg font-bold text-slate-300 tracking-tight">{activeFlatInfo.maintenance}টি</span>
            </button>
          </div>

          {/* Seat Search within Flat */}
          <div className="relative flex items-center pt-1">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 pointer-events-none" />
            <input
              type="text"
              placeholder={`${activeFlatInfo.flat.name} এর সিট কোড বা বর্ডার নাম দিয়ে খুঁজুন...`}
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="w-full pl-9 pr-3 py-2 rounded-xl bg-slate-900/80 border border-slate-700/80 text-xs text-white placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-primary-500"
            />
          </div>

          {/* Rooms in this Flat with Edit Option */}
          {activeFlatRooms.length > 0 && (
            <div className="pt-2 border-t border-slate-800/80 space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-bold text-slate-300 uppercase tracking-wider flex items-center gap-1.5">
                  <DoorOpen className="w-3.5 h-3.5 text-primary-400" />
                  এই ফ্ল্যাটের রুমসমূহ ({activeFlatRooms.length}টি রুম)
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setEditingRoom(null)
                    setIsRoomModalOpen(true)
                  }}
                  className="text-[11px] font-medium text-primary-400 hover:text-primary-300 transition-colors flex items-center gap-1"
                >
                  <Plus className="w-3 h-3" /> নতুন রুম যোগ
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                {activeFlatRooms.map((room) => {
                  const roomSeats = activeFlatInfo.seats.filter((s) => s.room_id === room.id)
                  const roomAvailable = roomSeats.filter((s) => s.status === 'AVAILABLE').length
                  const roomOccupied = roomSeats.filter((s) => s.status === 'OCCUPIED').length

                  return (
                    <div
                      key={room.id}
                      className="p-3 rounded-xl bg-slate-900/60 border border-slate-800 hover:border-slate-700 transition-all flex items-center justify-between gap-2"
                    >
                      <div className="truncate">
                        <div className="flex items-center gap-1.5 truncate">
                          <span className="text-xs font-bold text-white truncate">{room.name}</span>
                          <span className="text-[10px] font-mono text-primary-400 bg-primary-950/40 px-1.5 py-0.5 rounded border border-primary-800/40 shrink-0">
                            {room.room_code}
                          </span>
                        </div>
                        <div className="text-[10px] text-slate-400 flex items-center gap-2 mt-0.5">
                          <span>ক্যাপাসিটি: {room.capacity} সিট</span>
                          <span>•</span>
                          <span className="text-emerald-400">{roomAvailable} খালি</span>
                          <span>•</span>
                          <span className="text-indigo-400">{roomOccupied} বুকড</span>
                        </div>
                      </div>

                      <button
                        type="button"
                        onClick={() => {
                          setEditingRoom(room)
                          setIsRoomModalOpen(true)
                        }}
                        className="px-2 py-1 rounded-lg bg-slate-800 hover:bg-primary-600/30 border border-slate-700 hover:border-primary-500/50 text-slate-300 hover:text-primary-300 transition-all flex items-center gap-1.5 text-xs font-medium shrink-0 shadow-sm"
                        title="রুম এডিট করুন"
                      >
                        <Edit3 className="w-3.5 h-3.5 text-primary-400" />
                        <span>এডিট</span>
                      </button>
                    </div>
                  )
                })}
              </div>
            </div>
          )}
        </div>
      ) : (
        /* Top Level Flats Overview Filter Bar */
        <div className="glass-card p-4 sm:p-5 rounded-2xl border border-slate-800 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h2 className="text-lg sm:text-xl font-bold text-white tracking-tight flex items-center gap-2">
                <DoorOpen className="w-5 h-5 text-primary-400" />
                <span>ফ্ল্যাট ভিত্তিক আবাসন ব্যবস্থাপনা (Flats & Seat Overview)</span>
              </h2>
              <p className="text-xs text-slate-400 mt-0.5">
                ফ্ল্যাটের কার্ডে ক্লিক করে ভিতরে প্রবেশ করুন এবং প্রতিটি সিটের বিস্তারিত স্ট্যাটাস পরিচালনা করুন
              </p>
            </div>

            <Button
              variant="primary"
              size="sm"
              onClick={() => {
                setEditingSeat(null)
                setIsSeatModalOpen(true)
              }}
              leftIcon={<Plus className="w-4 h-4" />}
            >
              নতুন সিট তৈরি করুন
            </Button>
          </div>

          {/* Overall Hostel Stats */}
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5 pt-1">
            <button
              type="button"
              onClick={() => handleStatusFilterChange('ALL')}
              className={`p-2.5 rounded-xl border text-left transition-all ${
                statusFilter === 'ALL'
                  ? 'bg-slate-800/90 border-primary-500/50 shadow-sm'
                  : 'bg-slate-900/60 border-slate-800 hover:border-slate-700'
              }`}
            >
              <span className="text-[10px] text-slate-400 block font-medium flex items-center gap-1">
                <DoorOpen className="w-3 h-3 text-primary-400" />
                মোট সক্রিয় ফ্ল্যাট
              </span>
              <span className="text-lg font-bold text-white tracking-tight">{overallStats.totalFlats}টি</span>
            </button>

            <button
              type="button"
              onClick={() => handleStatusFilterChange('ALL')}
              className={`p-2.5 rounded-xl border text-left transition-all ${
                statusFilter === 'ALL'
                  ? 'bg-slate-800/90 border-primary-500/50 shadow-sm'
                  : 'bg-slate-900/60 border-slate-800 hover:border-slate-700'
              }`}
            >
              <span className="text-[10px] text-slate-400 block font-medium flex items-center gap-1">
                <BedDouble className="w-3 h-3 text-slate-400" />
                সর্বমোট সিট সংখ্যা
              </span>
              <span className="text-lg font-bold text-white tracking-tight">{overallStats.totalSeats}টি</span>
            </button>

            <button
              type="button"
              onClick={() => handleStatusFilterChange(statusFilter === 'AVAILABLE' ? 'ALL' : 'AVAILABLE')}
              className={`p-2.5 rounded-xl border text-left transition-all ${
                statusFilter === 'AVAILABLE'
                  ? 'bg-emerald-500/25 border-emerald-500/60 ring-2 ring-emerald-500/40 shadow-sm'
                  : 'bg-emerald-950/30 border-emerald-500/20 hover:border-emerald-500/40'
              }`}
            >
              <span className="text-[10px] text-emerald-400 block font-medium flex items-center gap-1">
                <CheckCircle2 className="w-3 h-3" />
                খালি সিট (Available)
              </span>
              <span className="text-lg font-bold text-emerald-300 tracking-tight">{overallStats.available}টি</span>
            </button>

            <button
              type="button"
              onClick={() => handleStatusFilterChange(statusFilter === 'OCCUPIED' ? 'ALL' : 'OCCUPIED')}
              className={`p-2.5 rounded-xl border text-left transition-all ${
                statusFilter === 'OCCUPIED'
                  ? 'bg-indigo-500/25 border-indigo-500/60 ring-2 ring-indigo-500/40 shadow-sm'
                  : 'bg-indigo-950/30 border-indigo-500/20 hover:border-indigo-500/40'
              }`}
            >
              <span className="text-[10px] text-indigo-400 block font-medium flex items-center gap-1">
                <User className="w-3 h-3" />
                বরাদ্দকৃত (Occupied)
              </span>
              <span className="text-lg font-bold text-indigo-300 tracking-tight">{overallStats.occupied}টি</span>
            </button>

            <button
              type="button"
              onClick={() => handleStatusFilterChange(statusFilter === 'NOTICE' ? 'ALL' : 'NOTICE')}
              className={`p-2.5 rounded-xl border text-left transition-all col-span-2 sm:col-span-1 ${
                statusFilter === 'NOTICE'
                  ? 'bg-amber-500/25 border-amber-500/60 ring-2 ring-amber-500/40 shadow-sm'
                  : 'bg-amber-950/30 border-amber-500/20 hover:border-amber-500/40'
              }`}
            >
              <span className="text-[10px] text-amber-400 block font-medium flex items-center gap-1">
                <Clock className="w-3 h-3" />
                আসন্ন খালি (Notice)
              </span>
              <div className="flex items-baseline gap-1.5 flex-wrap">
                <span className="text-lg font-bold text-amber-300 tracking-tight">{overallStats.notice}টি</span>
                {overallStats.notice > 0 && (
                  <span className="text-[10px] font-semibold text-emerald-300">
                    ({overallStats.noticeBooked}টি অগ্রিম বরাদ্দ)
                  </span>
                )}
              </div>
            </button>
          </div>

          {/* Search & Building Filters */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
            <div className="relative flex items-center">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 pointer-events-none" />
              <input
                type="text"
                placeholder="ফ্ল্যাটের নাম বা কোড দিয়ে খুঁজুন..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="w-full pl-9 pr-3 py-2 rounded-xl bg-slate-900/80 border border-slate-700/80 text-xs text-white placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-primary-500"
              />
            </div>

            <div className="flex items-center gap-2">
              <Filter className="w-4 h-4 text-slate-400 shrink-0" />
              <select
                value={selectedBuilding}
                onChange={(e) => setSelectedBuilding(e.target.value)}
                className="w-full py-2 px-3 rounded-xl bg-slate-900/80 border border-slate-700/80 text-xs text-white focus:outline-none focus:ring-2 focus:ring-primary-500 cursor-pointer"
              >
                <option value="ALL">সকল বিল্ডিং (All Buildings)</option>
                {buildings.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
              </select>
            </div>
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* 2. BODY CONTENT: FLAT CARDS GRID OR SEATS GRID */}
      {/* ========================================================================= */}
      {isLoading ? (
        <div className="p-12 text-center text-xs text-slate-400">
          সিট ও ফ্ল্যাটের তথ্য লোড হচ্ছে...
        </div>
      ) : selectedFlatId && activeFlatInfo ? (
        /* ========================================================================= */
        /* VIEW 2: INSIDE FLAT — SEATS GRID ("এ ফ্ল্যাট এর সকল সিট আগের মত শো করবে") */
        /* ========================================================================= */
        seatsInActiveFlat.length === 0 ? (
          <div className="glass-card p-12 text-center rounded-2xl border border-slate-800 space-y-3">
            <BedDouble className="w-10 h-10 text-slate-600 mx-auto" />
            <p className="text-sm text-slate-300 font-semibold">এই ফ্ল্যাটে কোনো সিট পাওয়া যায়নি</p>
            <p className="text-xs text-slate-500">সিট ফিল্টার পরিবর্তন করুন বা নতুন সিট যুক্ত করুন।</p>
            <Button
              size="sm"
              variant="outline"
              onClick={() => setIsSeatModalOpen(true)}
              leftIcon={<Plus className="w-3.5 h-3.5" />}
              className="mt-2"
            >
              নতুন সিট যোগ করুন
            </Button>
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {seatsInActiveFlat.map((seat: any) => {
              const isAvailable = seat.status === 'AVAILABLE'
              const isOccupied = seat.status === 'OCCUPIED'
              const isMaintenance = seat.status === 'MAINTENANCE'
              const hasCurrentOccupant = Boolean(seat.occupant_name)
              const hasNotice = Boolean(seat.has_notice_to_vacate && hasCurrentOccupant)
              const hasUpcoming = Boolean(seat.has_upcoming_allocation && seat.upcoming_occupant_name)
              const isHandover = Boolean(hasCurrentOccupant && hasUpcoming)
              const isAdvanceBookedVacant = Boolean(!hasCurrentOccupant && hasUpcoming)
              const isStaffSeat = Boolean(
                (seat as any).is_staff ||
                seat.occupant_rent === 0 ||
                seat.active_allocation?.monthly_rent === 0 ||
                seat.active_allocation?.remarks?.includes('স্টাফ') ||
                seat.active_allocation?.remarks?.includes('কর্মচারী') ||
                seat.occupant_code?.startsWith('STF-')
              )

              return (
                <Card
                  key={seat.id}
                  variant="glass"
                  className={`transition-all duration-300 border ${
                    isAvailable
                      ? 'hover:border-emerald-500/50 hover:shadow-glow-emerald border-emerald-500/20 bg-slate-900/70'
                      : isAdvanceBookedVacant
                      ? 'hover:border-emerald-500/50 hover:shadow-glow-emerald border-emerald-500/30 bg-slate-900/70'
                      : isOccupied
                      ? isStaffSeat
                        ? 'hover:border-purple-500/50 hover:shadow-glow-purple border-purple-500/30 bg-slate-900/70'
                        : hasNotice && !hasUpcoming
                        ? 'hover:border-amber-500/50 hover:shadow-glow-amber border-amber-500/30 bg-slate-900/70'
                        : isHandover
                        ? 'hover:border-indigo-500/50 hover:shadow-glow-primary border-indigo-500/30 bg-slate-900/70'
                        : 'hover:border-indigo-500/50 hover:shadow-glow-primary border-indigo-500/20 bg-slate-900/70'
                      : isMaintenance
                      ? 'border-amber-500/20 bg-slate-900/70'
                      : 'border-slate-800 opacity-60'
                  }`}
                >
                  <div className="p-4 space-y-3">
                    {/* Card Header: Code & Status */}
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-2">
                        <div
                          className={`w-8 h-8 rounded-xl flex items-center justify-center ${
                            isAvailable || isAdvanceBookedVacant
                              ? 'bg-emerald-500/15 text-emerald-400'
                              : isStaffSeat
                              ? 'bg-purple-500/15 text-purple-400'
                              : isOccupied
                              ? hasNotice && !hasUpcoming
                                ? 'bg-amber-500/15 text-amber-400'
                                : 'bg-indigo-500/15 text-indigo-400'
                              : 'bg-amber-500/15 text-amber-400'
                          }`}
                        >
                          <BedDouble className="w-4 h-4" />
                        </div>
                        <div>
                          <span className="font-bold text-sm text-white block tracking-tight font-mono">
                            {seat.seat_code}
                          </span>
                          <span className="text-[10px] text-slate-400 block truncate max-w-[130px]">
                            {seat.seat_name}
                          </span>
                        </div>
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => {
                            setEditingSeat(seat)
                            setIsSeatModalOpen(true)
                          }}
                          className="p-1 rounded-lg text-slate-400 hover:text-primary-300 hover:bg-slate-800 transition-colors"
                          title="সিটের তথ্য এডিট করুন"
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                        </button>
                        {isStaffSeat ? (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-purple-500/20 text-purple-300 border border-purple-500/30">
                            <span className="w-1.5 h-1.5 rounded-full bg-purple-400"></span>
                            কর্মচারী আবাসন (ফ্রি)
                          </span>
                        ) : isHandover ? (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-indigo-500/20 text-indigo-300 border border-indigo-500/30">
                            <span className="w-1.5 h-1.5 rounded-full bg-indigo-400"></span>
                            হস্তান্তর প্রক্রিয়াধীন
                          </span>
                        ) : isAdvanceBookedVacant ? (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-emerald-500/20 text-emerald-300 border border-emerald-500/30">
                            <span className="w-1.5 h-1.5 rounded-full bg-emerald-400"></span>
                            অগ্রিম বরাদ্দকৃত ({formatDateBn(seat.upcoming_start_date)} থেকে)
                          </span>
                        ) : hasNotice && !hasUpcoming ? (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-amber-500/20 text-amber-300 border border-amber-500/30">
                            <span className="w-1.5 h-1.5 rounded-full bg-amber-400 animate-pulse"></span>
                            আসন্ন খালি ({formatDateBn(seat.vacant_from_date)})
                          </span>
                        ) : (
                          <Badge status={seat.status} showDot={true}>
                            {seat.status === 'AVAILABLE'
                              ? 'খালি'
                              : seat.status === 'OCCUPIED'
                              ? 'বরাদ্দকৃত'
                              : seat.status === 'MAINTENANCE'
                              ? 'মেরামত'
                              : 'নিষ্ক্রিয়'}
                          </Badge>
                        )}
                      </div>
                    </div>

                    {/* Rent and Room Info */}
                    <div className="p-2.5 rounded-xl bg-slate-950/50 border border-slate-800/80 flex items-center justify-between text-xs">
                      <div>
                        <span className="text-[10px] text-slate-400 block">
                          {isStaffSeat ? 'কর্মচারী সিট ভাড়া:' : 'মাসিক ডিফল্ট ভাড়া:'}
                        </span>
                        <span className={`font-semibold flex items-center gap-0.5 ${isStaffSeat ? 'text-purple-300' : 'text-emerald-400'}`}>
                          {isStaffSeat ? (
                            <>
                              <span>৳০ (ফ্রি সুবিধা)</span>
                              <span className="text-[10px] text-slate-500 font-normal ml-1">
                                (ডিফল্ট: {formatBDT(seat.default_rent)})
                              </span>
                            </>
                          ) : (
                            <>
                              <DollarSign className="w-3 h-3" />
                              {formatBDT(seat.default_rent)}
                            </>
                          )}
                        </span>
                      </div>

                      <div className="text-right">
                        <span className="text-[10px] text-slate-400 block">সিটের ধরন:</span>
                        <span className="font-medium text-slate-200">
                          {seat.seat_type === 'SINGLE_BED' ? 'সিঙ্গেল বেড' : seat.seat_type}
                        </span>
                      </div>
                    </div>

                    {/* Occupants or Maintenance Status Info */}
                    {isOccupied && (
                      <div className="space-y-2">
                        {/* Current Occupant (ONLY render if a real boarder is actively residing today) */}
                        {hasCurrentOccupant ? (
                          <div
                            className={`p-2.5 rounded-xl border text-xs space-y-1.5 ${
                              isStaffSeat
                                ? 'bg-purple-500/10 border-purple-500/25 text-purple-200'
                                : hasNotice || isHandover
                                ? 'bg-amber-500/10 border-amber-500/25 text-amber-200'
                                : 'bg-indigo-500/10 border-indigo-500/20 text-indigo-200'
                            }`}
                          >
                            <div className="flex items-center justify-between">
                              <div className="flex items-center gap-2 min-w-0">
                                <User
                                  className={`w-3.5 h-3.5 shrink-0 ${
                                    isStaffSeat
                                      ? 'text-purple-400'
                                      : hasNotice || isHandover
                                      ? 'text-amber-400'
                                      : 'text-indigo-400'
                                  }`}
                                />
                                <span className="font-semibold truncate">
                                  {seat.occupant_name}
                                  {isStaffSeat && (
                                    <span className="ml-1.5 px-1.5 py-0.5 rounded text-[9.5px] bg-purple-500/25 text-purple-300 font-normal">
                                      হোস্টেল কর্মী
                                    </span>
                                  )}
                                </span>
                              </div>
                              <span
                                className={`text-[10px] font-mono shrink-0 ${
                                  isStaffSeat
                                    ? 'text-purple-300'
                                    : hasNotice || isHandover
                                    ? 'text-amber-300'
                                    : 'text-indigo-300'
                                }`}
                              >
                                {seat.occupant_code || (isStaffSeat ? 'STF-ACTIVE' : 'BDR-ACTIVE')}
                              </span>
                            </div>

                            {hasNotice && seat.vacate_date && (
                              <div className="flex items-center justify-between text-[10.5px] text-amber-300/90 pt-1 border-t border-amber-500/20">
                                <span className="flex items-center gap-1">
                                  <LogOut className="w-3 h-3 text-amber-400" />
                                  প্রস্থান নোটিশ:
                                </span>
                                <span className="font-semibold font-mono">
                                  {formatDateBn(seat.vacate_date)} পর্যন্ত
                                </span>
                              </div>
                            )}
                          </div>
                        ) : (
                          /* If no current occupant, but advance booked in the future */
                          isAdvanceBookedVacant && (
                            <div className="p-2 rounded-xl bg-slate-950/60 border border-slate-800 text-xs flex items-center justify-between text-slate-400">
                              <span className="flex items-center gap-1.5">
                                <BedDouble className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                                বর্তমান অবস্থা:
                              </span>
                              <span className="text-slate-300 font-medium">বর্তমানে সিটটি ফাঁকা</span>
                            </div>
                          )
                        )}

                        {/* Upcoming Occupant if advance booking made */}
                        {hasUpcoming && seat.upcoming_occupant_name && (
                          <div className="p-2.5 rounded-xl bg-emerald-500/10 border border-emerald-500/25 text-xs space-y-1.5">
                            <div className="flex items-center justify-between">
                              <div className="flex items-center gap-2 text-emerald-200 min-w-0">
                                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                                <span className="font-semibold truncate">
                                  {hasCurrentOccupant ? `পরবর্তী: ${seat.upcoming_occupant_name}` : `অগ্রিম বরাদ্দ: ${seat.upcoming_occupant_name}`}
                                </span>
                              </div>
                              <span className="text-[10px] text-emerald-300 font-mono shrink-0">
                                {seat.upcoming_occupant_code || 'BDR-ACTIVE'}
                              </span>
                            </div>
                            {seat.upcoming_start_date && (
                              <div className="flex items-center justify-between text-[10.5px] text-emerald-300/90 pt-1 border-t border-emerald-500/20">
                                <span className="flex items-center gap-1">
                                  <Clock className="w-3 h-3 text-emerald-400" />
                                  কার্যকর হবে:
                                </span>
                                <span className="font-semibold font-mono">
                                  {formatDateBn(seat.upcoming_start_date)} থেকে
                                </span>
                              </div>
                            )}
                          </div>
                        )}

                        {/* Vacancy Callout if notice given and not yet booked */}
                        {hasNotice && !hasUpcoming && seat.vacant_from_date && (
                          <div className="p-2 rounded-xl bg-emerald-950/40 border border-emerald-500/30 text-xs flex items-center justify-between text-emerald-300">
                            <span className="flex items-center gap-1.5">
                              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                              সিট ফাঁকা হবে:
                            </span>
                            <span className="font-bold font-mono">
                              {formatDateBn(seat.vacant_from_date)} থেকে
                            </span>
                          </div>
                        )}
                      </div>
                    )}

                    {isMaintenance && (
                      <div className="p-2 rounded-xl bg-amber-500/10 border border-amber-500/20 text-[11px] text-amber-300 flex items-center gap-1.5">
                        <Wrench className="w-3.5 h-3.5 shrink-0" />
                        <span>রক্ষণাবেক্ষণ চলছে • সাময়িক বুকিং স্থগিত</span>
                      </div>
                    )}

                    {/* Quick Action Buttons */}
                    <div className="pt-1 flex items-center justify-between gap-2 border-t border-slate-800/60">
                      {isAvailable ? (
                        <Button
                          size="sm"
                          variant="primary"
                          className="w-full text-xs py-1.5 bg-emerald-600 hover:bg-emerald-500 text-white"
                          onClick={() => {
                            setAllocatingSeatId(seat.id)
                            onAllocateSeat?.(seat.id)
                          }}
                          leftIcon={<CheckCircle2 className="w-3.5 h-3.5" />}
                        >
                          সিট বরাদ্দ করুন (Allocate)
                        </Button>
                      ) : isOccupied ? (
                        hasNotice && !hasUpcoming ? (
                          <div className="space-y-1.5 w-full">
                            <Button
                              size="sm"
                              variant="primary"
                              className="w-full text-xs py-1.5 bg-emerald-600 hover:bg-emerald-500 text-white font-medium shadow-sm"
                              onClick={() => {
                                setAllocatingSeatId(seat.id)
                                onAllocateSeat?.(seat.id)
                              }}
                              leftIcon={<CheckCircle2 className="w-3.5 h-3.5" />}
                            >
                              অগ্রিম বরাদ্দ করুন ({formatDateBn(seat.vacant_from_date)} থেকে)
                            </Button>
                            <div className="flex items-center gap-1.5 w-full">
                              <Button
                                size="sm"
                                variant="outline"
                                className="flex-1 text-[11px] py-1 text-primary-400 border-primary-500/30 hover:bg-primary-500/10"
                                onClick={() => {
                                  const activeAlloc =
                                    seat.active_allocation ||
                                    seat.allocations?.find((a: any) => a.status === 'ACTIVE') ||
                                    seat.allocations?.[0]

                                  setTransferringAllocation({
                                    allocationId: activeAlloc?.id || seat.allocation_id || '',
                                    boarderId: activeAlloc?.boarder?.id || activeAlloc?.boarder_id || seat.occupant_id || '',
                                    boarderName: activeAlloc?.boarder?.full_name || seat.occupant_name || 'বর্তমান বর্ডার',
                                    boarderCode: activeAlloc?.boarder?.boarder_code || seat.occupant_code || 'BDR-ACTIVE',
                                    currentSeatId: seat.id,
                                    currentSeatCode: seat.seat_code,
                                    currentRent: activeAlloc?.monthly_rent ?? seat.occupant_rent ?? seat.default_rent,
                                  })
                                }}
                                leftIcon={<ArrowRightLeft className="w-3 h-3" />}
                              >
                                স্থানান্তর
                              </Button>
                              <Button
                                size="sm"
                                variant="outline"
                                className="flex-1 text-[11px] py-1 text-amber-400 border-amber-500/30 hover:bg-amber-500/10"
                                onClick={() => {
                                  const activeAlloc =
                                    seat.active_allocation ||
                                    seat.allocations?.find((a: any) => a.status === 'ACTIVE') ||
                                    seat.allocations?.[0]

                                  setCancellingAllocation({
                                    allocationId: activeAlloc?.id || seat.allocation_id || '',
                                    seatId: seat.id,
                                    boarderId: activeAlloc?.boarder_id || activeAlloc?.boarder?.id || seat.occupant_id || '',
                                    boarderName: activeAlloc?.boarder?.full_name || seat.occupant_name || 'বর্তমান বর্ডার',
                                    boarderCode: activeAlloc?.boarder?.boarder_code || seat.occupant_code || 'BDR-ACTIVE',
                                    seatCode: seat.seat_code,
                                  })
                                }}
                                leftIcon={<Edit3 className="w-3 h-3" />}
                              >
                                নোটিশ পরিবর্তন
                              </Button>
                            </div>
                          </div>
                        ) : hasUpcoming ? (
                          hasCurrentOccupant ? (
                            <div className="flex items-center gap-1.5 w-full">
                              <Button
                                size="sm"
                                variant="outline"
                                className="flex-1 text-[11px] py-1 text-primary-400 border-primary-500/30 hover:bg-primary-500/10"
                                onClick={() => {
                                  const activeAlloc =
                                    seat.active_allocation ||
                                    seat.allocations?.find((a: any) => a.status === 'ACTIVE') ||
                                    seat.allocations?.[0]

                                  setTransferringAllocation({
                                    allocationId: activeAlloc?.id || seat.allocation_id || '',
                                    boarderId: activeAlloc?.boarder?.id || activeAlloc?.boarder_id || seat.occupant_id || '',
                                    boarderName: activeAlloc?.boarder?.full_name || seat.occupant_name || 'বর্তমান বর্ডার',
                                    boarderCode: activeAlloc?.boarder?.boarder_code || seat.occupant_code || 'BDR-ACTIVE',
                                    currentSeatId: seat.id,
                                    currentSeatCode: seat.seat_code,
                                    currentRent: activeAlloc?.monthly_rent ?? seat.occupant_rent ?? seat.default_rent,
                                  })
                                }}
                                leftIcon={<ArrowRightLeft className="w-3 h-3" />}
                              >
                                স্থানান্তর
                              </Button>
                              <span className="text-[10px] font-medium text-emerald-400 bg-emerald-950/40 border border-emerald-500/30 px-2.5 py-1 rounded-lg">
                                অগ্রিম বরাদ্দ নিশ্চিত
                              </span>
                            </div>
                          ) : (
                            <div className="flex items-center justify-between gap-1.5 w-full">
                              <span className="text-[10px] font-medium text-emerald-400 bg-emerald-950/40 border border-emerald-500/30 px-2.5 py-1.5 rounded-lg flex-1 text-center">
                                অগ্রিম বরাদ্দ নিশ্চিত ({formatDateBn(seat.upcoming_start_date)} থেকে)
                              </span>
                              <Button
                                size="sm"
                                variant="outline"
                                className="text-[11px] py-1 text-primary-400 border-primary-500/30 hover:bg-primary-500/10"
                                onClick={() => {
                                  const upcomingAlloc =
                                    seat.upcoming_allocation ||
                                    seat.allocations?.find((a: any) => a.id === seat.upcoming_occupant_id) ||
                                    seat.allocations?.[0]

                                  setTransferringAllocation({
                                    allocationId: upcomingAlloc?.id || seat.allocation_id || '',
                                    boarderId: upcomingAlloc?.boarder?.id || upcomingAlloc?.boarder_id || seat.upcoming_occupant_id || '',
                                    boarderName: upcomingAlloc?.boarder?.full_name || seat.upcoming_occupant_name || 'বুকিংকৃত বর্ডার',
                                    boarderCode: upcomingAlloc?.boarder?.boarder_code || seat.upcoming_occupant_code || 'BDR-ACTIVE',
                                    currentSeatId: seat.id,
                                    currentSeatCode: seat.seat_code,
                                    currentRent: upcomingAlloc?.monthly_rent ?? seat.default_rent,
                                  })
                                }}
                                leftIcon={<ArrowRightLeft className="w-3 h-3" />}
                              >
                                স্থানান্তর
                              </Button>
                            </div>
                          )
                        ) : (
                          <div className="flex items-center gap-1.5 w-full">
                            <Button
                              size="sm"
                              variant="outline"
                              className="flex-1 text-[11px] py-1 text-primary-400 border-primary-500/30 hover:bg-primary-500/10"
                              onClick={() => {
                                const activeAlloc =
                                  seat.active_allocation ||
                                  seat.allocations?.find((a: any) => a.status === 'ACTIVE') ||
                                  seat.allocations?.[0]

                                const allocId = activeAlloc?.id || seat.allocation_id || ''
                                const boarderName = activeAlloc?.boarder?.full_name || seat.occupant_name || 'বর্তমান বর্ডার'
                                const boarderCode = activeAlloc?.boarder?.boarder_code || seat.occupant_code || 'BDR-ACTIVE'
                                const boarderId = activeAlloc?.boarder?.id || (activeAlloc as any)?.boarder_id || seat.occupant_id || ''
                                const rent = activeAlloc?.monthly_rent ?? seat.occupant_rent ?? seat.default_rent

                                setTransferringAllocation({
                                  allocationId: allocId,
                                  boarderId: boarderId,
                                  boarderName: boarderName,
                                  boarderCode: boarderCode,
                                  currentSeatId: seat.id,
                                  currentSeatCode: seat.seat_code,
                                  currentRent: rent,
                                })
                              }}
                              leftIcon={<ArrowRightLeft className="w-3 h-3" />}
                            >
                              স্থানান্তর
                            </Button>
                            <Button
                              size="sm"
                              variant="outline"
                              className="flex-1 text-[11px] py-1 text-rose-400 border-rose-500/30 hover:bg-rose-500/10"
                              onClick={() => {
                                const activeAlloc =
                                  seat.active_allocation ||
                                  seat.allocations?.find((a: any) => a.status === 'ACTIVE') ||
                                  seat.allocations?.[0]

                                const allocId = activeAlloc?.id || seat.allocation_id || ''
                                const boarderId = activeAlloc?.boarder_id || activeAlloc?.boarder?.id || seat.occupant_id || ''
                                const boarderName = activeAlloc?.boarder?.full_name || seat.occupant_name || 'বর্তমান বর্ডার'
                                const boarderCode = activeAlloc?.boarder?.boarder_code || seat.occupant_code || 'BDR-ACTIVE'

                                setCancellingAllocation({
                                  allocationId: allocId,
                                  seatId: seat.id,
                                  boarderId: boarderId,
                                  boarderName: boarderName,
                                  boarderCode: boarderCode,
                                  seatCode: seat.seat_code,
                                })
                              }}
                              leftIcon={<LogOut className="w-3 h-3" />}
                            >
                              প্রস্থান
                            </Button>
                          </div>
                        )
                      ) : (
                        <Button
                          size="sm"
                          variant="outline"
                          className="w-full text-xs py-1.5"
                          onClick={() => handleQuickStatusChange(seat.id, seat.status)}
                        >
                          সক্রিয় করুন (Mark Available)
                        </Button>
                      )}

                      {!isOccupied && (
                        <button
                          type="button"
                          onClick={() => handleQuickStatusChange(seat.id, seat.status)}
                          className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 text-xs transition-colors"
                          title={isAvailable ? "সংস্কার বা রক্ষণাবেক্ষণ মোডে নিন (Set Maintenance)" : "সিট উন্মুক্ত ও সক্রিয় করুন (Mark Available)"}
                        >
                          {isAvailable ? <Wrench className="w-4 h-4 text-amber-400" /> : <Ban className="w-4 h-4 text-emerald-400" />}
                        </button>
                      )}
                    </div>
                  </div>
                </Card>
              )
            })}
          </div>
        )
      ) : (
        /* ========================================================================= */
        /* VIEW 1: TOP LEVEL — FLAT CARDS (ফ্ল্যাটের নাম ও সিট সংখ্যা সংক্রান্ত তথ্য) */
        /* ========================================================================= */
        <div className="space-y-6">
          {/* Active NOTICE Filter Section */}
          {statusFilter === 'NOTICE' && (
            <div className="glass-card p-5 rounded-2xl border border-amber-500/40 bg-gradient-to-r from-amber-950/30 via-slate-900 to-slate-900 space-y-4 shadow-xl">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded-2xl bg-amber-500/20 text-amber-300 border border-amber-500/30 flex items-center justify-center font-bold">
                    <Clock className="w-5 h-5 text-amber-400" />
                  </div>
                  <div>
                    <h3 className="font-bold text-base text-white flex flex-wrap items-center gap-2">
                      <span>আসন্ন খালি সিটসমূহ ({allNoticeSeats.length}টি সিট)</span>
                      <span className="px-2 py-0.5 rounded-full text-[10px] bg-emerald-500/20 text-emerald-300 border border-emerald-500/30">
                        {noticeBookedCount}টি অগ্রিম বরাদ্দ হয়েছে
                      </span>
                      <span className="px-2 py-0.5 rounded-full text-[10px] bg-amber-500/20 text-amber-300 border border-amber-500/30">
                        {Math.max(0, allNoticeSeats.length - noticeBookedCount)}টি বরাদ্দ বাকি
                      </span>
                    </h3>
                    <p className="text-xs text-slate-400 mt-0.5">
                      এই সিটগুলোর বর্ডারদের প্রস্থান নোটিশ সংরক্ষিত রয়েছে। নির্ধারিত প্রস্থান তারিখ পর্যন্ত তাদের ভাড়া ও আবাসন চলমান থাকবে এবং এর পর সিটগুলো খালি হবে।
                    </p>
                  </div>
                </div>

                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => handleStatusFilterChange('ALL')}
                  className="border-slate-700 text-slate-300 hover:text-white"
                >
                  ফিল্টার মুছুন (সকল ফ্ল্যাট)
                </Button>
              </div>

              {allNoticeSeats.length === 0 ? (
                <div className="p-8 text-center text-xs text-slate-400 border border-dashed border-slate-800 rounded-xl">
                  বর্তমানে কোনো আসন্ন খালি সিট নেই।
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 pt-2">
                  {allNoticeSeats.map((seat: any) => {
                    const flatObj = flats.find((f) => f.id === getSeatFlatId(seat))
                    const isNoticeBooked = Boolean(seat.has_upcoming_allocation && seat.upcoming_occupant_name)
                    return (
                      <Card
                        key={seat.id}
                        variant="glass"
                        className={`p-4 space-y-3 bg-slate-900/90 transition-all shadow-md ${
                          isNoticeBooked
                            ? 'border-emerald-500/40 hover:border-emerald-500/70'
                            : 'border-amber-500/40 hover:border-amber-500/70'
                        }`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div>
                            <span className="text-[11px] font-bold text-indigo-400 block">
                              {flatObj?.name || seat.room?.flat?.name || 'ফ্ল্যাট ২০৬ (Flat-206)'} • {seat.room?.name || 'রুম'}
                            </span>
                            <span className="font-mono font-bold text-sm text-white block mt-0.5">
                              {seat.seat_code} <span className="text-xs font-normal text-slate-400">({seat.seat_name})</span>
                            </span>
                          </div>
                          <div className="flex flex-col items-end gap-1 shrink-0">
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-amber-500/20 text-amber-300 border border-amber-500/30 whitespace-nowrap">
                              <Clock className="w-3 h-3 text-amber-400" />
                              {formatDateBn(seat.vacate_date)} প্রস্থান
                            </span>
                            {isNoticeBooked ? (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-emerald-500/20 text-emerald-300 border border-emerald-500/30 whitespace-nowrap">
                                অগ্রিম বরাদ্দকৃত
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-slate-800 text-slate-300 border border-slate-700 whitespace-nowrap">
                                অগ্রিম বরাদ্দ বাকি
                              </span>
                            )}
                          </div>
                        </div>

                        <div className="p-2.5 rounded-xl bg-slate-950/70 border border-slate-800 space-y-1.5 text-xs">
                          <div className="flex items-center justify-between">
                            <span className="text-slate-400 text-[11px]">বর্তমান বর্ডার:</span>
                            <span className="text-white font-bold">{seat.occupant_name || 'জাহিদ হাসান'}</span>
                          </div>
                          {seat.occupant_code && (
                            <div className="flex items-center justify-between text-[11px]">
                              <span className="text-slate-500">বর্ডার কোড:</span>
                              <span className="font-mono text-slate-400">{seat.occupant_code}</span>
                            </div>
                          )}
                          <div className="flex items-center justify-between text-[11px]">
                            <span className="text-slate-400">পরবর্তী বরাদ্দযোগ্য:</span>
                            <span className="text-emerald-400 font-semibold">{formatDateBn(seat.vacant_from_date || seat.vacate_date)} থেকে</span>
                          </div>
                          {isNoticeBooked && (
                            <div className="flex items-center justify-between text-[11px] pt-1 border-t border-slate-800/80">
                              <span className="text-emerald-300 font-semibold">অগ্রিম বরাদ্দ:</span>
                              <span className="text-emerald-200 font-bold text-right">
                                {seat.upcoming_occupant_name}
                                {seat.upcoming_start_date ? ` (${formatDateBn(seat.upcoming_start_date)} থেকে)` : ''}
                              </span>
                            </div>
                          )}
                          <div className="flex items-center justify-between text-[11px]">
                            <span className="text-slate-400">মাসিক ভাড়া:</span>
                            <span className="text-emerald-300 font-bold">{formatBDT(seat.occupant_rent || seat.default_rent)}</span>
                          </div>
                        </div>

                        <div className="pt-1">
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => {
                              const fId = getSeatFlatId(seat)
                              if (fId && fId !== 'UNASSIGNED') {
                                setSelectedFlatId(fId)
                                setStatusFilter('NOTICE')
                              }
                            }}
                            className="text-xs py-1.5 px-3 border-amber-500/30 text-amber-300 hover:bg-amber-500/20 w-full flex items-center justify-center gap-1.5"
                          >
                            <span>এই ফ্ল্যাটে যান</span>
                            <ArrowRight className="w-3.5 h-3.5" />
                          </Button>
                        </div>
                      </Card>
                    )
                  })}
                </div>
              )}
            </div>
          )}

          <div className="flex items-center justify-between px-1">
            <span className="text-xs font-bold text-slate-300 uppercase tracking-wider flex items-center gap-1.5">
              <Layers className="w-4 h-4 text-primary-400" />
              ফ্ল্যাট তালিকা ({filteredFlats.length}টি)
            </span>
            <span className="text-xs text-slate-400">
              যেকোনো ফ্ল্যাটে ক্লিক করে সিটগুলো দেখুন
            </span>
          </div>

          {filteredFlats.length === 0 ? (
            <div className="glass-card p-12 text-center rounded-2xl border border-slate-800 space-y-3">
              <DoorOpen className="w-10 h-10 text-slate-600 mx-auto" />
              <p className="text-sm text-slate-300 font-semibold">কোনো ফ্ল্যাট পাওয়া যায়নি</p>
              <p className="text-xs text-slate-500">অনুসন্ধান ফিল্টার পরিবর্তন করুন।</p>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              {filteredFlats.map((item) => {
                const { flat, buildingName, total, available, occupied, maintenance, occupancyRate } = item

                return (
                  <div
                    key={flat.id}
                    onClick={() => {
                      setSelectedFlatId(flat.id)
                      setSearchQuery('')
                      setStatusFilter('ALL')
                    }}
                    className={`p-5 rounded-2xl transition-all duration-300 cursor-pointer space-y-4 group relative overflow-hidden flex flex-col justify-between ${
                      flat.status === 'INACTIVE'
                        ? 'bg-slate-950/80 border border-rose-900/40 opacity-80'
                        : 'bg-slate-900/70 border border-slate-800/90 hover:border-primary-500/60 hover:shadow-xl hover:shadow-primary-500/10'
                    }`}
                  >
                    {/* Top Glow Accent on Hover */}
                    <div className="absolute top-0 left-0 right-0 h-1 bg-gradient-to-r from-primary-500 to-indigo-500 opacity-0 group-hover:opacity-100 transition-opacity" />

                    <div className="space-y-3.5">
                      {/* Flat Name & Badges */}
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex items-center gap-3">
                          <div className={`w-10 h-10 rounded-2xl border flex items-center justify-center font-bold group-hover:scale-105 transition-transform ${
                            flat.status === 'INACTIVE'
                              ? 'bg-rose-600/15 border-rose-500/30 text-rose-400'
                              : 'bg-primary-600/15 border-primary-500/30 text-primary-400'
                          }`}>
                            <DoorOpen className="w-5 h-5" />
                          </div>
                          <div>
                            <h3 className="font-bold text-base text-white group-hover:text-primary-300 transition-colors">
                              {flat.name}
                            </h3>
                            <p className="text-xs text-slate-400 flex items-center gap-1">
                              <Building className="w-3 h-3 text-slate-500" />
                              <span>{buildingName}</span>
                              {flat.floor_number && (
                                <>
                                  <span>•</span>
                                  <span>{formatFloorBn(flat.floor_number)}</span>
                                </>
                              )}
                            </p>
                          </div>
                        </div>

                        <div className="flex items-center gap-1.5 shrink-0">
                          {flat.status === 'INACTIVE' && (
                            <span className="text-[10px] font-semibold px-2 py-0.5 rounded-md bg-rose-500/20 text-rose-300 border border-rose-500/40">
                              নিষ্ক্রিয়
                            </span>
                          )}
                          <span className="text-[10px] font-mono px-2 py-0.5 rounded-md bg-slate-800/80 text-slate-300 border border-slate-700/60">
                            {flat.flat_code}
                          </span>
                        </div>
                      </div>

                      {/* Seat Count Badges Grid */}
                      <div className="grid grid-cols-3 gap-2 pt-1">
                        {/* Total Seats */}
                        <div className="p-2.5 rounded-xl bg-slate-950/60 border border-slate-800/90 text-center">
                          <span className="text-[10px] text-slate-400 block font-medium">মোট সিট</span>
                          <span className="text-base font-bold text-white font-mono">{total}টি</span>
                        </div>

                        {/* Available Seats */}
                        <div className="p-2.5 rounded-xl bg-emerald-950/30 border border-emerald-500/20 text-center">
                          <span className="text-[10px] text-emerald-400 block font-medium">খালি সিট</span>
                          <span className="text-base font-bold text-emerald-300 font-mono">{available}টি</span>
                        </div>

                        {/* Occupied Seats */}
                        <div className="p-2.5 rounded-xl bg-indigo-950/30 border border-indigo-500/20 text-center">
                          <span className="text-[10px] text-indigo-400 block font-medium">বরাদ্দকৃত</span>
                          <span className="text-base font-bold text-indigo-300 font-mono">{occupied}টি</span>
                        </div>
                      </div>

                      {/* Staff Accommodation Notice if any */}
                      {item.staff > 0 && (
                        <div className="p-2 rounded-xl bg-purple-500/10 border border-purple-500/20 flex items-center justify-between text-xs text-purple-300">
                          <span className="flex items-center gap-1.5 font-medium text-[11px]">
                            <User className="w-3.5 h-3.5 text-purple-400" />
                            কর্মচারী আবাসন
                          </span>
                          <span className="font-bold font-mono">{item.staff}টি সিট (ফ্রি)</span>
                        </div>
                      )}

                      {/* Maintenance Notice if any */}
                      {maintenance > 0 && (
                        <div className="p-2 rounded-xl bg-amber-500/10 border border-amber-500/20 flex items-center justify-between text-xs text-amber-300">
                          <span className="flex items-center gap-1.5 font-medium text-[11px]">
                            <Wrench className="w-3.5 h-3.5 text-amber-400" />
                            মেরামত চলছে
                          </span>
                          <span className="font-bold font-mono">{maintenance}টি সিট</span>
                        </div>
                      )}

                      {/* Upcoming Notice Seats if any */}
                      {item.notice > 0 && (
                        <div className="p-2 rounded-xl bg-amber-500/15 border border-amber-500/30 flex items-center justify-between text-xs text-amber-300">
                          <span className="flex items-center gap-1.5 font-medium text-[11px]">
                            <Clock className="w-3.5 h-3.5 text-amber-400" />
                            আসন্ন খালি হতে চলা সিট
                          </span>
                          <span className="font-bold font-mono">{item.notice}টি সিট</span>
                        </div>
                      )}

                      {/* Occupancy Progress Bar */}
                      <div className="space-y-1.5 pt-1">
                        <div className="flex items-center justify-between text-[11px]">
                          <span className="text-slate-400 font-medium">অকুপেন্সি হার:</span>
                          <span className="font-mono font-bold text-indigo-300">{occupancyRate}% পূর্ণ</span>
                        </div>
                        <div className="w-full bg-slate-950 rounded-full h-2 overflow-hidden border border-slate-800 flex">
                          <div
                            style={{ width: `${occupancyRate}%` }}
                            className="bg-gradient-to-r from-primary-500 to-indigo-500 rounded-full transition-all duration-500"
                          />
                        </div>
                      </div>
                    </div>

                    {/* Card Action Link */}
                    <div className="pt-3 mt-3 border-t border-slate-800/80 flex items-center justify-between text-xs font-semibold text-primary-400 group-hover:text-primary-300">
                      <span>সিটগুলো দেখুন ও পরিচালনা করুন</span>
                      <ArrowRight className="w-4 h-4 transition-transform group-hover:translate-x-1" />
                    </div>
                  </div>
                )
              })}

              {/* Card for Unassigned Seats if any */}
              {unassignedSeats.length > 0 && (
                <div
                  onClick={() => {
                    setSelectedFlatId('UNASSIGNED')
                    setSearchQuery('')
                    setStatusFilter('ALL')
                  }}
                  className="p-5 rounded-2xl bg-slate-900/70 border border-dashed border-slate-700 hover:border-primary-500/60 hover:shadow-xl transition-all duration-300 cursor-pointer space-y-4 group flex flex-col justify-between"
                >
                  <div className="space-y-3">
                    <div className="flex items-center gap-3">
                      <div className="w-10 h-10 rounded-2xl bg-slate-800 text-slate-300 flex items-center justify-center font-bold">
                        <BedDouble className="w-5 h-5" />
                      </div>
                      <div>
                        <h3 className="font-bold text-base text-white">অন্যান্য সিট (Unassigned)</h3>
                        <p className="text-xs text-slate-400">কোনো নির্দিষ্ট ফ্ল্যাটে অন্তর্ভুক্ত নয় এমন সিট</p>
                      </div>
                    </div>

                    <div className="p-3 rounded-xl bg-slate-950/60 border border-slate-800 flex items-center justify-between">
                      <span className="text-xs text-slate-400">মোট সাধারণ সিট:</span>
                      <span className="font-bold text-white font-mono">{unassignedSeats.length}টি</span>
                    </div>
                  </div>

                  <div className="pt-3 border-t border-slate-800/80 flex items-center justify-between text-xs font-semibold text-primary-400">
                    <span>সিটগুলো দেখুন</span>
                    <ArrowRight className="w-4 h-4 transition-transform group-hover:translate-x-1" />
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* ========================================================================= */}
      {/* 3. MODALS */}
      {/* ========================================================================= */}
      <SeatModal
        isOpen={isSeatModalOpen}
        onClose={() => {
          setIsSeatModalOpen(false)
          setEditingSeat(null)
        }}
        seatToEdit={editingSeat}
      />

      <AllocateSeatModal
        isOpen={Boolean(allocatingSeatId) || Boolean(targetBoarderId)}
        onClose={() => {
          setAllocatingSeatId(null)
          setTargetBoarderId(null)
          if (searchParams.get('boarderId')) {
            const nextParams = new URLSearchParams(searchParams)
            nextParams.delete('boarderId')
            setSearchParams(nextParams)
          }
        }}
        preSelectedSeatId={allocatingSeatId || undefined}
        preSelectedBoarderId={targetBoarderId || undefined}
      />

      <TransferSeatModal
        isOpen={Boolean(transferringAllocation)}
        onClose={() => setTransferringAllocation(null)}
        currentAllocation={transferringAllocation}
      />

      <CancelAllocationModal
        isOpen={Boolean(cancellingAllocation)}
        onClose={() => setCancellingAllocation(null)}
        allocation={cancellingAllocation}
      />

      <RoomModal
        isOpen={isRoomModalOpen}
        onClose={() => {
          setIsRoomModalOpen(false)
          setEditingRoom(null)
        }}
        flatId={selectedFlatId !== 'UNASSIGNED' ? selectedFlatId || undefined : undefined}
        roomToEdit={editingRoom}
      />
    </div>
  )
}

export default SeatMatrixView
