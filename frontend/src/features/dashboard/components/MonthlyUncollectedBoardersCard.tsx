import React, { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { supabase, isSupabaseConfigured } from '@/lib/supabaseClient'
import { fetchAllSupabaseRows } from '@/utils/supabasePagination'
import { useBoarders } from '@/features/boarders/api/useBoarders'
import { useBoarderDuesSummary } from '@/features/billing/api/useBilling'
import type { ExtendedReceipt } from '@/features/billing/api/useReceipts'
import type { BoarderCharge } from '@/types/database'
import { formatCurrencyBn, formatDateBn, formatYearMonthBn, getDhakaTodayStr } from '@/utils/date'
import { formatFloorBn } from '@/utils/floor'
import {
  computeRunningMonthUnpaidBoardersByFlat,
  type FlatUncollectedGroup,
} from '../utils/unpaidBoarders'
import {
  AlertTriangle,
  Building2,
  ChevronDown,
  ChevronUp,
  Phone,
  Receipt,
  Search,
  UserCheck,
} from 'lucide-react'

interface MonthlyUncollectedBoardersCardProps {
  receipts: ExtendedReceipt[]
}

export const MonthlyUncollectedBoardersCard: React.FC<MonthlyUncollectedBoardersCardProps> = ({
  receipts,
}) => {
  const todayStr = useMemo(() => getDhakaTodayStr(), [])
  const runningMonth = useMemo(() => todayStr.slice(0, 7), [todayStr])

  const [selectedFlatId, setSelectedFlatId] = useState<string>('ALL')
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'NO_RECEIPT' | 'PARTIAL_DUE' | 'ONLY_DUES'>('ALL')
  const [searchQuery, setSearchQuery] = useState<string>('')
  const [isCardExpanded, setIsCardExpanded] = useState<boolean>(true)
  const [collapsedFlats, setCollapsedFlats] = useState<Set<string>>(new Set())

  const { data: activeBoarders = [], isLoading: isLoadingBoarders } = useBoarders({
    status: 'ACTIVE',
  })
  const { data: duesSummary = [] } = useBoarderDuesSummary()

  const { data: activeCharges = [] } = useQuery({
    queryKey: ['dashboard-active-boarder-charges'],
    queryFn: async (): Promise<BoarderCharge[]> => {
      if (!isSupabaseConfigured) return []
      const { data, error } = await fetchAllSupabaseRows((from, to) =>
        supabase
          .from('boarder_charges')
          .select('id, boarder_id, charge_type, billing_month, amount, paid_amount, due_amount, status, due_date, description')
          .neq('status', 'VOID')
          .order('id', { ascending: true })
          .range(from, to)
      )
      if (error) {
        console.warn('dashboard-active-boarder-charges fetch failed:', error.message)
        return []
      }
      return (data || []) as BoarderCharge[]
    },
    staleTime: 60 * 1000,
  })

  const report = useMemo(() => {
    return computeRunningMonthUnpaidBoardersByFlat({
      boarders: activeBoarders,
      receipts,
      duesSummary,
      charges: activeCharges,
      targetMonth: runningMonth,
      todayStr,
    })
  }, [activeBoarders, receipts, duesSummary, activeCharges, runningMonth, todayStr])

  const filteredGroups = useMemo<FlatUncollectedGroup[]>(() => {
    const q = searchQuery.trim().toLowerCase()

    return report.flatGroups
      .filter((g) => selectedFlatId === 'ALL' || g.flatId === selectedFlatId)
      .map((g) => {
        const filteredBoarders = g.boarders.filter((b) => {
          if (statusFilter === 'NO_RECEIPT' && b.paymentStatus !== 'NO_RECEIPT') return false
          if (statusFilter === 'PARTIAL_DUE' && b.paymentStatus !== 'PARTIAL_DUE') return false
          if (statusFilter === 'ONLY_DUES' && b.totalDue <= 0) return false
          if (!q) return true
          return (
            b.fullName.toLowerCase().includes(q) ||
            b.boarderCode.toLowerCase().includes(q) ||
            b.phoneNumber.includes(q) ||
            b.seatCode.toLowerCase().includes(q) ||
            b.flatName.toLowerCase().includes(q)
          )
        })

        return {
          ...g,
          boarders: filteredBoarders,
          boarderCount: filteredBoarders.length,
          noReceiptCount: filteredBoarders.filter((b) => b.paymentStatus === 'NO_RECEIPT').length,
          partialDueCount: filteredBoarders.filter((b) => b.paymentStatus === 'PARTIAL_DUE').length,
          dueBoarderCount: filteredBoarders.filter((b) => b.totalDue > 0).length,
          totalDueAmount: filteredBoarders.reduce((sum, b) => sum + b.totalDue, 0),
        }
      })
      .filter((g) => g.boarders.length > 0)
  }, [report.flatGroups, selectedFlatId, statusFilter, searchQuery])

  const visibleTotals = useMemo(() => {
    return {
      boarders: filteredGroups.reduce((s, g) => s + g.boarderCount, 0),
      noReceipt: filteredGroups.reduce((s, g) => s + g.noReceiptCount, 0),
      partialDue: filteredGroups.reduce((s, g) => s + g.partialDueCount, 0),
      withDues: filteredGroups.reduce((s, g) => s + g.dueBoarderCount, 0),
      totalDue: filteredGroups.reduce((s, g) => s + g.totalDueAmount, 0),
    }
  }, [filteredGroups])

  const toggleFlatCollapse = (flatId: string) => {
    setCollapsedFlats((prev) => {
      const next = new Set(prev)
      if (next.has(flatId)) {
        next.delete(flatId)
      } else {
        next.add(flatId)
      }
      return next
    })
  }

  const isLoading = isLoadingBoarders

  return (
    <div className="glass-card rounded-3xl border border-rose-500/25 bg-slate-900/70 overflow-hidden shadow-xl">
      {/* Section Header */}
      <div className="p-5 sm:p-6 border-b border-slate-800/80 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="space-y-1.5">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-sm sm:text-base font-bold text-white flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0" />
              <span>রানিং মাসে রিসিপ্টবিহীন ও আংশিক বকেয়া বর্ডার তালিকা (ফ্ল্যাটওয়ারী)</span>
            </h2>
            <span className="px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-indigo-500/15 border border-indigo-500/30 text-indigo-300">
              {formatYearMonthBn(runningMonth)} (চলতি মাস)
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="px-2.5 py-1 rounded-lg bg-amber-500/10 border border-amber-500/25 text-amber-300 font-semibold">
              রিসিপ্টবিহীন: {report.totalNoReceiptCount} জন ({report.noReceiptFlatCount} টি ফ্ল্যাট)
            </span>
            <span className="px-2.5 py-1 rounded-lg bg-cyan-500/10 border border-cyan-500/25 text-cyan-300 font-semibold">
              আংশিক জমা (বকেয়া বাকি): {report.totalPartialPaidWithDuesCount} জন
            </span>
            <span className="px-2.5 py-1 rounded-lg bg-rose-500/10 border border-rose-500/25 text-rose-300 font-semibold">
              মোট বকেয়া: {formatCurrencyBn(report.totalDueAmount)} ({report.totalWithDuesCount} জন বকেয়াসহ)
            </span>
          </div>
        </div>

        <button
          type="button"
          onClick={() => setIsCardExpanded((prev) => !prev)}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-950/90 hover:bg-slate-800 border border-slate-700 text-xs font-semibold text-slate-200 transition-colors self-start lg:self-center cursor-pointer"
        >
          <span>{isCardExpanded ? 'তালিকা সংক্ষিপ্ত করুন' : 'তালিকা দেখুন'}</span>
          {isCardExpanded ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
        </button>
      </div>

      {isCardExpanded && (
        <div className="p-5 sm:p-6 space-y-4">
          {/* Controls Bar */}
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2.5">
              {/* Flat Filter Dropdown */}
              <div className="flex items-center gap-2">
                <label
                  htmlFor="uncollected-flat-filter"
                  className="text-xs text-slate-400 flex items-center gap-1"
                >
                  <Building2 className="w-3.5 h-3.5 text-indigo-400" />
                  <span>ফ্ল্যাট:</span>
                </label>
                <select
                  id="uncollected-flat-filter"
                  aria-label="ফ্ল্যাটওয়ারী ফিল্টার"
                  value={selectedFlatId}
                  onChange={(e) => setSelectedFlatId(e.target.value)}
                  className="px-3 py-1.5 rounded-xl bg-slate-950 border border-slate-700 text-white text-xs font-medium focus:outline-none focus:border-indigo-500 cursor-pointer"
                >
                  <option value="ALL">সকল ফ্ল্যাট (ফ্ল্যাটওয়ারী)</option>
                  {report.flatGroups.map((g) => (
                    <option key={g.flatId} value={g.flatId}>
                      {g.flatName} ({g.boarderCount} জন)
                    </option>
                  ))}
                </select>
              </div>

              {/* Status & Dues Filter Toggle */}
              <div className="flex flex-wrap items-center bg-slate-950 border border-slate-800 rounded-xl p-1 text-[11px] font-semibold gap-0.5">
                <button
                  type="button"
                  onClick={() => setStatusFilter('ALL')}
                  className={`px-2.5 py-1 rounded-lg transition-all cursor-pointer ${
                    statusFilter === 'ALL' ? 'bg-indigo-600 text-white' : 'text-slate-400 hover:text-white'
                  }`}
                >
                  সকল ({report.totalUncollectedBoarders})
                </button>
                <button
                  type="button"
                  onClick={() => setStatusFilter('NO_RECEIPT')}
                  className={`px-2.5 py-1 rounded-lg transition-all cursor-pointer ${
                    statusFilter === 'NO_RECEIPT' ? 'bg-amber-600 text-white' : 'text-slate-400 hover:text-white'
                  }`}
                >
                  রিসিপ্টবিহীন ({report.totalNoReceiptCount})
                </button>
                <button
                  type="button"
                  onClick={() => setStatusFilter('PARTIAL_DUE')}
                  className={`px-2.5 py-1 rounded-lg transition-all cursor-pointer ${
                    statusFilter === 'PARTIAL_DUE' ? 'bg-cyan-600 text-white' : 'text-slate-400 hover:text-white'
                  }`}
                >
                  আংশিক জমা ({report.totalPartialPaidWithDuesCount})
                </button>
                <button
                  type="button"
                  onClick={() => setStatusFilter('ONLY_DUES')}
                  className={`px-2.5 py-1 rounded-lg transition-all cursor-pointer ${
                    statusFilter === 'ONLY_DUES' ? 'bg-rose-600 text-white' : 'text-slate-400 hover:text-white'
                  }`}
                >
                  শুধু বকেয়া আছে ({report.totalWithDuesCount})
                </button>
              </div>
            </div>

            {/* Search Input */}
            <div className="relative w-full md:w-64">
              <Search className="w-3.5 h-3.5 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                placeholder="নাম, কোড, সিট বা ফ্ল্যাট খুঁজুন..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="w-full pl-8 pr-3 py-1.5 rounded-xl bg-slate-950 border border-slate-700 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-indigo-500"
              />
            </div>
          </div>

          {/* Flat-wise Groups List */}
          {isLoading ? (
            <div className="py-10 text-center text-xs text-slate-400">
              ফ্ল্যাটওয়ারী বর্ডার ও বকেয়া তথ্য লোড হচ্ছে...
            </div>
          ) : filteredGroups.length === 0 ? (
            <div className="p-8 rounded-2xl bg-emerald-500/5 border border-emerald-500/20 text-center space-y-2">
              <UserCheck className="w-8 h-8 text-emerald-400 mx-auto" />
              <p className="text-xs font-semibold text-emerald-300">
                {report.totalUncollectedBoarders === 0
                  ? `${formatYearMonthBn(runningMonth)} মাসে সকল সক্রিয় বর্ডারের টাকা জমার রিসিপ্ট পাওয়া গেছে!`
                  : 'নির্বাচিত ফিল্টার অনুযায়ী কোনো রিসিপ্টবিহীন বর্ডার পাওয়া যায়নি।'}
              </p>
            </div>
          ) : (
            <div className="space-y-3 max-h-[560px] overflow-y-auto pr-1">
              {filteredGroups.map((group) => {
                const isCollapsed = collapsedFlats.has(group.flatId)

                return (
                  <div
                    key={group.flatId}
                    className="rounded-2xl border border-slate-800 bg-slate-950/60 overflow-hidden"
                  >
                    {/* Flat Group Header */}
                    <button
                      type="button"
                      onClick={() => toggleFlatCollapse(group.flatId)}
                      className="w-full px-4 py-3 bg-slate-900/90 hover:bg-slate-800/70 border-b border-slate-800/80 flex flex-wrap items-center justify-between gap-2 text-left transition-colors cursor-pointer"
                    >
                      <div className="flex items-center gap-2.5 flex-wrap">
                        <Building2 className="w-4 h-4 text-indigo-400 shrink-0" />
                        <span className="text-xs sm:text-sm font-bold text-white">
                          {group.flatName}
                        </span>
                        {group.floorNumber !== null && (
                          <span className="text-[11px] text-slate-400">
                            ({formatFloorBn(group.floorNumber)})
                          </span>
                        )}
                        {group.buildingName && (
                          <span className="text-[11px] text-slate-500">• {group.buildingName}</span>
                        )}
                      </div>

                      <div className="flex items-center gap-2 text-[11px]">
                        <span className="px-2 py-0.5 rounded-md bg-amber-500/10 border border-amber-500/25 text-amber-300 font-semibold">
                          {group.boarderCount} জন
                        </span>
                        {group.partialDueCount > 0 && (
                          <span className="px-2 py-0.5 rounded-md bg-cyan-500/10 border border-cyan-500/25 text-cyan-300 font-semibold">
                            {group.partialDueCount} আংশিক
                          </span>
                        )}
                        <span
                          className={`px-2 py-0.5 rounded-md border font-mono font-bold ${
                            group.totalDueAmount > 0
                              ? 'bg-rose-500/10 border-rose-500/25 text-rose-300'
                              : 'bg-slate-800 border-slate-700 text-slate-400'
                          }`}
                        >
                          বকেয়া: {formatCurrencyBn(group.totalDueAmount)}
                        </span>
                        {isCollapsed ? (
                          <ChevronDown className="w-4 h-4 text-slate-400" />
                        ) : (
                          <ChevronUp className="w-4 h-4 text-slate-400" />
                        )}
                      </div>
                    </button>

                    {/* Boarders inside this Flat */}
                    {!isCollapsed && (
                      <div className="overflow-x-auto">
                        <table className="w-full text-left text-xs">
                          <thead>
                            <tr className="border-b border-slate-800/70 bg-slate-950/60 text-slate-400 text-[11px] uppercase">
                              <th className="py-2.5 px-4">বর্ডার ও আইডি</th>
                              <th className="py-2.5 px-4">সিট ও মাসিক ভাড়া</th>
                              <th className="py-2.5 px-4">সর্বশেষ রিসিপ্ট ও জমা</th>
                              <th className="py-2.5 px-4 text-right">বর্তমান বকেয়া</th>
                              <th className="py-2.5 px-4 text-right">পদক্ষেপ</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-800/50">
                            {group.boarders.map((b) => (
                              <tr key={b.boarderId} className="hover:bg-slate-900/50 transition-colors">
                                <td className="py-2.5 px-4">
                                  <div className="font-semibold text-white">{b.fullName}</div>
                                  <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-400 mt-0.5">
                                    {b.boarderCode && (
                                      <span className="font-mono text-indigo-300">{b.boarderCode}</span>
                                    )}
                                    {b.phoneNumber && (
                                      <a
                                        href={`tel:${b.phoneNumber}`}
                                        className="inline-flex items-center gap-1 hover:text-indigo-300"
                                      >
                                        <Phone className="w-3 h-3" />
                                        {b.phoneNumber}
                                      </a>
                                    )}
                                  </div>
                                </td>
                                <td className="py-2.5 px-4">
                                  <span className="font-mono font-medium text-slate-200 block">
                                    {b.seatCode}
                                  </span>
                                  {b.monthlyRent > 0 && (
                                    <span className="text-[11px] text-slate-400">
                                      ভাড়া: {formatCurrencyBn(b.monthlyRent)}
                                    </span>
                                  )}
                                </td>
                                <td className="py-2.5 px-4 text-slate-400 text-[11px]">
                                  {b.paymentStatus === 'PARTIAL_DUE' ? (
                                    <div className="space-y-0.5">
                                      <span className="inline-block px-1.5 py-0.5 rounded bg-cyan-500/15 border border-cyan-500/30 text-cyan-300 text-[10px] font-semibold">
                                        আংশিক জমা: {formatCurrencyBn(b.runningMonthPaid)}
                                      </span>
                                      {b.lastPaymentDate && (
                                        <span className="block text-[10px] text-slate-400">
                                          সর্বশেষ: {formatDateBn(b.lastPaymentDate)}
                                        </span>
                                      )}
                                    </div>
                                  ) : b.lastPaymentDate ? (
                                    <div>
                                      <span>{formatDateBn(b.lastPaymentDate)}</span>
                                      <span className="block text-[10px] text-amber-400/90">
                                        এ মাসে জমা নেই
                                      </span>
                                    </div>
                                  ) : (
                                    <span className="text-amber-400/90">কোনো রিসিপ্ট নেই</span>
                                  )}
                                </td>
                                <td className="py-2.5 px-4 text-right">
                                  {b.totalDue > 0 ? (
                                    <div>
                                      <span className="font-mono font-bold text-rose-400 block">
                                        {formatCurrencyBn(b.totalDue)}
                                      </span>
                                      {b.depositDue > 0 && b.regularDue > 0 && (
                                        <span className="text-[10px] text-slate-400 block">
                                          বিল: {formatCurrencyBn(b.regularDue)} + জামানত:{' '}
                                          {formatCurrencyBn(b.depositDue)}
                                        </span>
                                      )}
                                      {b.depositDue > 0 && b.regularDue === 0 && (
                                        <span className="text-[10px] text-amber-300 block">
                                          জামানত বিল বকেয়া
                                        </span>
                                      )}
                                    </div>
                                  ) : (
                                    <div>
                                      <span className="text-slate-400 font-mono">৳0.00</span>
                                      {b.advanceBalance > 0 && (
                                        <span className="text-[10px] text-cyan-400 block">
                                          অগ্রিম: {formatCurrencyBn(b.advanceBalance)}
                                        </span>
                                      )}
                                    </div>
                                  )}
                                </td>
                                <td className="py-2.5 px-4 text-right whitespace-nowrap">
                                  <div className="inline-flex items-center gap-1.5">
                                    <Link
                                      to={`/boarders/${b.boarderId}?tab=ledger`}
                                      className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-[11px] font-semibold transition-colors"
                                    >
                                      প্রোফাইল
                                    </Link>
                                    <Link
                                      to={`/billing/receipts?boarderId=${b.boarderId}`}
                                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-600/20 hover:bg-emerald-600/30 border border-emerald-500/30 text-emerald-300 text-[11px] font-semibold transition-colors"
                                    >
                                      <Receipt className="w-3 h-3" />
                                      টাকা নিন
                                    </Link>
                                  </div>
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>
                )
              })}
            </div>
          )}

          {filteredGroups.length > 0 && (
            <div className="pt-2 border-t border-slate-800/70 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-400">
              <span>
                প্রদর্শিত ফ্ল্যাট: {filteredGroups.length} টি • বর্ডার: {visibleTotals.boarders} জন (রিসিপ্টবিহীন{' '}
                {visibleTotals.noReceipt}, আংশিক জমা {visibleTotals.partialDue}, বকেয়াসহ {visibleTotals.withDues} জন)
              </span>
              <span className="font-mono font-bold text-rose-300">
                প্রদর্শিত মোট বকেয়া: {formatCurrencyBn(visibleTotals.totalDue)}
              </span>
            </div>
          )}
        </div>
      )}
    </div>
  )
}
