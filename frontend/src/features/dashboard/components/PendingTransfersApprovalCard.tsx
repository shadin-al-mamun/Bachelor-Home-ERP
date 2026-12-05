import React, { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import {
  ArrowRightLeft,
  ArrowRight,
  CheckCircle2,
  XCircle,
  Search,
  ChevronLeft,
  ChevronRight,
  AlertCircle,
  Clock,
  User,
  Hash,
} from 'lucide-react'
import {
  useReviewTransferMutation,
  type ExtendedAccountTransfer,
} from '@/features/finance/api/useFinance'
import TransferRejectModal from '@/features/finance/components/TransferRejectModal'
import { formatDateBn } from '@/utils/date'

export function canViewPendingTransferApprovalCard(role?: string | null): boolean {
  return role === 'SUPER_ADMIN' || role === 'ADMIN'
}

interface PendingTransfersApprovalCardProps {
  userRole?: string | null
  transfers: ExtendedAccountTransfer[]
  onReviewed?: () => void
}

const TRANSFERS_PER_DASHBOARD_PAGE = 6

export const PendingTransfersApprovalCard: React.FC<PendingTransfersApprovalCardProps> = ({
  userRole,
  transfers,
  onReviewed,
}) => {
  const isAuthorized = canViewPendingTransferApprovalCard(userRole)
  const reviewMutation = useReviewTransferMutation()

  const [searchQuery, setSearchQuery] = useState('')
  const [page, setPage] = useState(0)
  const [locallyProcessedIds, setLocallyProcessedIds] = useState<Set<string>>(new Set())
  const [approvingId, setApprovingId] = useState<string | null>(null)
  const [actionError, setActionError] = useState<string | null>(null)
  const [rejectTransfer, setRejectTransfer] = useState<ExtendedAccountTransfer | null>(null)

  const pendingTransfers = useMemo(() => {
    if (!isAuthorized) return []
    return transfers.filter(
      (t) => t.status === 'PENDING' && !locallyProcessedIds.has(t.id)
    )
  }, [isAuthorized, transfers, locallyProcessedIds])

  const filteredTransfers = useMemo(() => {
    if (!searchQuery.trim()) return pendingTransfers
    const q = searchQuery.toLowerCase().trim()
    return pendingTransfers.filter(
      (t) =>
        t.transfer_number?.toLowerCase().includes(q) ||
        t.from_account_name?.toLowerCase().includes(q) ||
        t.to_account_name?.toLowerCase().includes(q) ||
        t.creator_name?.toLowerCase().includes(q) ||
        (t.reference && t.reference.toLowerCase().includes(q)) ||
        (t.remarks && t.remarks.toLowerCase().includes(q))
    )
  }, [pendingTransfers, searchQuery])

  const totalPendingAmount = useMemo(
    () => pendingTransfers.reduce((sum, t) => sum + Number(t.amount || 0), 0),
    [pendingTransfers]
  )

  const totalPages = Math.max(
    1,
    Math.ceil(filteredTransfers.length / TRANSFERS_PER_DASHBOARD_PAGE)
  )
  const safePage = Math.min(page, totalPages - 1)
  const pagedTransfers = useMemo(
    () =>
      filteredTransfers.slice(
        safePage * TRANSFERS_PER_DASHBOARD_PAGE,
        (safePage + 1) * TRANSFERS_PER_DASHBOARD_PAGE
      ),
    [filteredTransfers, safePage]
  )

  if (!isAuthorized || pendingTransfers.length === 0) {
    return null
  }

  const handleConfirmReceive = async (transfer: ExtendedAccountTransfer) => {
    setActionError(null)
    setApprovingId(transfer.id)
    try {
      await reviewMutation.mutateAsync({
        transferId: transfer.id,
        status: 'APPROVED',
      })
      setLocallyProcessedIds((prev) => new Set(prev).add(transfer.id))
      onReviewed?.()
    } catch (err: unknown) {
      const msg =
        err instanceof Error
          ? err.message
          : 'টাকা রিসিভ অনুমোদন করতে ব্যর্থ হয়েছে।'
      setActionError(msg)
    } finally {
      setApprovingId(null)
    }
  }

  const handleConfirmReject = async (transferId: string, reason: string) => {
    setActionError(null)
    await reviewMutation.mutateAsync({
      transferId,
      status: 'REJECTED',
      rejectionReason: reason,
    })
    setLocallyProcessedIds((prev) => new Set(prev).add(transferId))
    onReviewed?.()
  }

  return (
    <>
      <div className="relative overflow-hidden rounded-3xl bg-gradient-to-r from-cyan-950/75 via-slate-900 to-teal-950/60 border-2 border-cyan-500/50 p-5 sm:p-6 shadow-2xl">
        <div className="absolute top-0 right-0 w-80 h-80 bg-cyan-500/10 rounded-full blur-3xl pointer-events-none" />

        {/* Card Header */}
        <div className="relative z-10 flex flex-col lg:flex-row lg:items-center justify-between gap-4 pb-4 border-b border-cyan-500/30">
          <div className="flex items-center gap-3">
            <div className="w-12 h-12 rounded-2xl bg-cyan-500/20 border border-cyan-500/40 text-cyan-300 flex items-center justify-center shrink-0 shadow-lg shadow-cyan-500/20">
              <Clock className="w-6 h-6 animate-pulse" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-base sm:text-lg font-bold text-white">
                  নতুন টাকা ট্রান্সফার রিসিভ অনুমোদন ({pendingTransfers.length}টি অপেক্ষমান)
                </h2>
                <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-cyan-400 text-slate-950">
                  রিসিভ অনুমোদন প্রয়োজন
                </span>
                <span className="px-2.5 py-0.5 rounded-full text-[11px] font-mono font-bold bg-slate-950/80 text-cyan-300 border border-cyan-500/30">
                  মোট: ৳{totalPendingAmount.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                </span>
              </div>
              <p className="text-xs text-cyan-200/80 mt-0.5">
                ম্যানেজার টাকা ট্রান্সফারের অনুরোধ পাঠিয়েছেন। বাস্তবে নগদ, ব্যাংক বা বিকাশ টাকা বুঝে পেয়ে রিসিভ অনুমোদন (Confirm) করলে তবেই ব্যালেন্স জমা হবে।
              </p>
            </div>
          </div>

          {/* Search, Pagination & View All */}
          <div className="flex items-center gap-2.5 flex-wrap self-start lg:self-center">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-cyan-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                placeholder="ট্রান্সফার নং বা প্রেরক..."
                value={searchQuery}
                onChange={(e) => {
                  setSearchQuery(e.target.value)
                  setPage(0)
                }}
                className="bg-slate-950/90 border border-cyan-500/30 rounded-xl pl-8 pr-2.5 py-1 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-cyan-400 w-36 sm:w-44 transition-all"
              />
            </div>

            {totalPages > 1 && (
              <div className="flex items-center gap-1 bg-slate-950/90 border border-cyan-500/30 rounded-xl px-2 py-1 text-xs text-cyan-300">
                <button
                  type="button"
                  onClick={() => setPage((p) => Math.max(0, p - 1))}
                  disabled={safePage === 0}
                  className="p-1 rounded-lg hover:bg-cyan-500/20 disabled:opacity-30 disabled:cursor-not-allowed transition-colors"
                  title="আগের পেজ"
                >
                  <ChevronLeft className="w-3.5 h-3.5" />
                </button>
                <span className="text-[11px] font-mono font-medium px-1">
                  {safePage + 1}/{totalPages}
                </span>
                <button
                  type="button"
                  onClick={() => setPage((p) => Math.min(totalPages - 1, p + 1))}
                  disabled={safePage >= totalPages - 1}
                  className="p-1 rounded-lg hover:bg-cyan-500/20 disabled:opacity-30 disabled:cursor-not-allowed transition-colors"
                  title="পরের পেজ"
                >
                  <ChevronRight className="w-3.5 h-3.5" />
                </button>
              </div>
            )}

            <Link
              to="/finance/transfers"
              className="inline-flex items-center gap-1.5 text-xs font-bold text-cyan-300 hover:text-cyan-200 transition-colors bg-cyan-500/10 px-3 py-1.5 rounded-xl border border-cyan-500/30"
            >
              <span>সকল ট্রান্সফার</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </Link>
          </div>
        </div>

        {actionError && (
          <div className="relative z-10 mt-3 p-3 rounded-xl bg-rose-500/15 border border-rose-500/40 text-xs text-rose-200 flex items-center gap-2">
            <AlertCircle className="w-4 h-4 text-rose-400 shrink-0" />
            <span>{actionError}</span>
          </div>
        )}

        {/* Paginated Transfer Cards */}
        <div className="relative z-10 grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3.5 pt-4">
          {pagedTransfers.map((transfer) => {
            const isThisApproving = approvingId === transfer.id && reviewMutation.isPending
            return (
              <div
                key={transfer.id}
                className="p-4 rounded-2xl bg-slate-950/90 border border-cyan-500/30 hover:border-cyan-400/60 transition-all space-y-3 shadow-md flex flex-col justify-between"
              >
                <div className="space-y-2.5">
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <div className="w-9 h-9 rounded-xl bg-cyan-500/15 border border-cyan-500/30 flex items-center justify-center text-cyan-300 shrink-0">
                        <ArrowRightLeft className="w-4 h-4" />
                      </div>
                      <div className="min-w-0">
                        <span className="font-mono text-xs font-bold text-cyan-300 block truncate">
                          {transfer.transfer_number}
                        </span>
                        <span className="text-[10px] text-slate-400">
                          {formatDateBn(transfer.transfer_date)}
                        </span>
                      </div>
                    </div>

                    <div className="text-right shrink-0">
                      <span className="font-mono text-sm font-extrabold text-emerald-400 block">
                        ৳{Number(transfer.amount || 0).toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                      </span>
                    </div>
                  </div>

                  {/* Route Pill */}
                  <div className="p-2 rounded-xl bg-slate-900/90 border border-slate-800 flex items-center justify-between gap-1.5 text-[11px]">
                    <span className="px-2 py-0.5 rounded-lg bg-rose-950/50 text-rose-300 border border-rose-800/40 truncate max-w-[44%]">
                      {transfer.from_account_name}
                    </span>
                    <ArrowRight className="w-3.5 h-3.5 text-cyan-400 shrink-0" />
                    <span className="px-2 py-0.5 rounded-lg bg-emerald-950/50 text-emerald-300 border border-emerald-800/40 truncate max-w-[44%]">
                      {transfer.to_account_name}
                    </span>
                  </div>

                  {transfer.remarks && (
                    <p className="text-xs text-slate-300 line-clamp-2 leading-relaxed" title={transfer.remarks}>
                      {transfer.remarks}
                    </p>
                  )}

                  <div className="text-[11px] text-slate-400 space-y-1 pt-1 border-t border-slate-800/80">
                    <div className="flex items-center gap-1.5 truncate">
                      <User className="w-3 h-3 text-slate-500 shrink-0" />
                      <span className="text-slate-500">প্রেরক:</span>
                      <span className="text-slate-200 font-medium truncate">{transfer.creator_name}</span>
                    </div>
                    {transfer.reference && (
                      <div className="flex items-center gap-1.5 truncate">
                        <Hash className="w-3 h-3 text-slate-500 shrink-0" />
                        <span className="text-slate-500">রেফারেন্স:</span>
                        <span className="font-mono text-slate-200 truncate">{transfer.reference}</span>
                      </div>
                    )}
                  </div>
                </div>

                {/* Action Row */}
                <div className="flex items-center gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => handleConfirmReceive(transfer)}
                    disabled={reviewMutation.isPending}
                    className="flex-1 py-2 px-3 rounded-xl bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-500 hover:to-teal-500 text-white font-bold text-xs inline-flex items-center justify-center gap-1.5 shadow-md shadow-emerald-600/25 transition-all disabled:opacity-50 cursor-pointer"
                  >
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    <span>{isThisApproving ? 'হচ্ছে...' : 'রিসিভ অনুমোদন করুন'}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setRejectTransfer(transfer)}
                    disabled={reviewMutation.isPending}
                    className="px-2.5 py-2 rounded-xl bg-rose-500/10 hover:bg-rose-500/20 text-rose-300 border border-rose-500/30 text-xs font-semibold inline-flex items-center justify-center gap-1 transition-colors disabled:opacity-50 cursor-pointer"
                    title="প্রত্যাখ্যান (Reject) করুন"
                  >
                    <XCircle className="w-3.5 h-3.5" />
                    <span>প্রত্যাখ্যান</span>
                  </button>
                </div>
              </div>
            )
          })}
        </div>
      </div>

      <TransferRejectModal
        transfer={rejectTransfer}
        isOpen={Boolean(rejectTransfer)}
        onClose={() => setRejectTransfer(null)}
        onConfirmReject={handleConfirmReject}
        isLoading={reviewMutation.isPending}
      />
    </>
  )
}

export default PendingTransfersApprovalCard
