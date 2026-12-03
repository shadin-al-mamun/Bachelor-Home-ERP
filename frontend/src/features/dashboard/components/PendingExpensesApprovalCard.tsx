import React, { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import {
  Receipt,
  Clock,
  CheckCircle2,
  XCircle,
  Eye,
  FileText,
  Building2,
  Search,
  ChevronLeft,
  ChevronRight,
  ArrowRight,
  AlertCircle,
} from 'lucide-react'
import {
  useReviewExpenseMutation,
  type ExtendedExpense,
} from '@/features/expenses/api/useExpenses'
import VoucherPreviewModal from '@/features/expenses/components/VoucherPreviewModal'
import ExpenseRejectModal from '@/features/expenses/components/ExpenseRejectModal'
import { formatDateBn } from '@/utils/date'

export function canViewPendingExpenseApprovalCard(role?: string | null): boolean {
  return role === 'SUPER_ADMIN' || role === 'ADMIN'
}

interface PendingExpensesApprovalCardProps {
  userRole?: string | null
  expenses: ExtendedExpense[]
  onReviewed?: () => void
}

const EXPENSES_PER_DASHBOARD_PAGE = 6

export const PendingExpensesApprovalCard: React.FC<PendingExpensesApprovalCardProps> = ({
  userRole,
  expenses,
  onReviewed,
}) => {
  const isAuthorized = canViewPendingExpenseApprovalCard(userRole)
  const reviewMutation = useReviewExpenseMutation()

  const [searchQuery, setSearchQuery] = useState('')
  const [page, setPage] = useState(0)
  const [locallyProcessedIds, setLocallyProcessedIds] = useState<Set<string>>(new Set())
  const [approvingId, setApprovingId] = useState<string | null>(null)
  const [actionError, setActionError] = useState<string | null>(null)
  const [previewExpense, setPreviewExpense] = useState<ExtendedExpense | null>(null)
  const [rejectExpense, setRejectExpense] = useState<ExtendedExpense | null>(null)

  const pendingExpenses = useMemo(() => {
    if (!isAuthorized) return []
    return expenses.filter(
      (e) => e.approval_status === 'PENDING' && !locallyProcessedIds.has(e.id)
    )
  }, [isAuthorized, expenses, locallyProcessedIds])

  const filteredExpenses = useMemo(() => {
    if (!searchQuery.trim()) return pendingExpenses
    const q = searchQuery.toLowerCase().trim()
    return pendingExpenses.filter(
      (e) =>
        e.expense_voucher_no?.toLowerCase().includes(q) ||
        e.category_name?.toLowerCase().includes(q) ||
        e.description?.toLowerCase().includes(q) ||
        e.payer_name?.toLowerCase().includes(q) ||
        (e.flat_name && e.flat_name.toLowerCase().includes(q))
    )
  }, [pendingExpenses, searchQuery])

  const totalPendingAmount = useMemo(
    () => pendingExpenses.reduce((sum, e) => sum + Number(e.amount || 0), 0),
    [pendingExpenses]
  )

  const totalPages = Math.max(1, Math.ceil(filteredExpenses.length / EXPENSES_PER_DASHBOARD_PAGE))
  const safePage = Math.min(page, totalPages - 1)
  const pagedExpenses = useMemo(
    () =>
      filteredExpenses.slice(
        safePage * EXPENSES_PER_DASHBOARD_PAGE,
        (safePage + 1) * EXPENSES_PER_DASHBOARD_PAGE
      ),
    [filteredExpenses, safePage]
  )

  if (!isAuthorized || pendingExpenses.length === 0) {
    return null
  }

  const handleQuickApprove = async (expense: ExtendedExpense) => {
    setActionError(null)
    setApprovingId(expense.id)
    try {
      await reviewMutation.mutateAsync({
        expenseId: expense.id,
        status: 'APPROVED',
      })
      setLocallyProcessedIds((prev) => new Set(prev).add(expense.id))
      onReviewed?.()
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'ভাউচার অনুমোদন করতে ব্যর্থ হয়েছে।'
      setActionError(msg)
    } finally {
      setApprovingId(null)
    }
  }

  const handleConfirmReject = async (expenseId: string, reason: string) => {
    setActionError(null)
    await reviewMutation.mutateAsync({
      expenseId,
      status: 'REJECTED',
      rejectionReason: reason,
    })
    setLocallyProcessedIds((prev) => new Set(prev).add(expenseId))
    onReviewed?.()
  }

  return (
    <>
      <div className="relative overflow-hidden rounded-3xl bg-gradient-to-r from-orange-950/70 via-slate-900 to-rose-950/60 border-2 border-orange-500/50 p-5 sm:p-6 shadow-2xl">
        <div className="absolute top-0 right-0 w-80 h-80 bg-orange-500/10 rounded-full blur-3xl pointer-events-none" />

        {/* Card Header */}
        <div className="relative z-10 flex flex-col lg:flex-row lg:items-center justify-between gap-4 pb-4 border-b border-orange-500/30">
          <div className="flex items-center gap-3">
            <div className="w-12 h-12 rounded-2xl bg-orange-500/20 border border-orange-500/40 text-orange-400 flex items-center justify-center shrink-0 shadow-lg shadow-orange-500/20">
              <Clock className="w-6 h-6 animate-pulse" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-base sm:text-lg font-bold text-white">
                  নতুন খরচের ভাউচার অনুমোদন ({pendingExpenses.length}টি অপেক্ষমান)
                </h2>
                <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-orange-500 text-slate-950">
                  অনুমোদন প্রয়োজন
                </span>
                <span className="px-2.5 py-0.5 rounded-full text-[11px] font-mono font-bold bg-slate-950/80 text-orange-300 border border-orange-500/30">
                  মোট: ৳{totalPendingAmount.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                </span>
              </div>
              <p className="text-xs text-orange-200/80 mt-0.5">
                ম্যানেজার বা কর্মচারী নতুন খরচের ভাউচার এন্ট্রি করেছেন। মেমো ও বিবরণ যাচাই করে সরাসরি অনুমোদন বা বাতিল করুন।
              </p>
            </div>
          </div>

          {/* Quick Search, Pagination & View All */}
          <div className="flex items-center gap-2.5 flex-wrap self-start lg:self-center">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-orange-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                placeholder="ভাউচার বা বিবরণ..."
                value={searchQuery}
                onChange={(e) => {
                  setSearchQuery(e.target.value)
                  setPage(0)
                }}
                className="bg-slate-950/90 border border-orange-500/30 rounded-xl pl-8 pr-2.5 py-1 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-orange-400 w-36 sm:w-44 transition-all"
              />
            </div>

            {totalPages > 1 && (
              <div className="flex items-center gap-1 bg-slate-950/90 border border-orange-500/30 rounded-xl px-2 py-1 text-xs text-orange-300">
                <button
                  type="button"
                  onClick={() => setPage((p) => Math.max(0, p - 1))}
                  disabled={safePage === 0}
                  className="p-1 rounded-lg hover:bg-orange-500/20 disabled:opacity-30 disabled:cursor-not-allowed transition-colors"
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
                  className="p-1 rounded-lg hover:bg-orange-500/20 disabled:opacity-30 disabled:cursor-not-allowed transition-colors"
                  title="পরের পেজ"
                >
                  <ChevronRight className="w-3.5 h-3.5" />
                </button>
              </div>
            )}

            <Link
              to="/expenses"
              className="inline-flex items-center gap-1.5 text-xs font-bold text-orange-300 hover:text-orange-200 transition-colors bg-orange-500/10 px-3 py-1.5 rounded-xl border border-orange-500/30"
            >
              <span>সকল খরচ</span>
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

        {/* Paginated Expense Voucher Cards */}
        <div className="relative z-10 grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3.5 pt-4">
          {pagedExpenses.map((expense) => {
            const isThisApproving = approvingId === expense.id && reviewMutation.isPending
            return (
              <div
                key={expense.id}
                className="p-4 rounded-2xl bg-slate-950/90 border border-orange-500/30 hover:border-orange-400/60 transition-all space-y-3 shadow-md flex flex-col justify-between"
              >
                <div className="space-y-2.5">
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <div className="w-9 h-9 rounded-xl bg-orange-500/15 border border-orange-500/30 flex items-center justify-center text-orange-400 shrink-0">
                        <Receipt className="w-4 h-4" />
                      </div>
                      <div className="min-w-0">
                        <span className="font-mono text-xs font-bold text-orange-300 block truncate">
                          {expense.expense_voucher_no}
                        </span>
                        <span className="text-[10px] text-slate-400">
                          {formatDateBn(expense.expense_date)}
                        </span>
                      </div>
                    </div>

                    <div className="text-right shrink-0">
                      <span className="font-mono text-sm font-extrabold text-emerald-400 block">
                        ৳{Number(expense.amount || 0).toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                      </span>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="px-2 py-0.5 rounded-lg bg-indigo-500/10 text-indigo-300 border border-indigo-500/20 text-[10px] font-semibold">
                      {expense.category_name}
                    </span>
                    {expense.flat_name ? (
                      <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] bg-cyan-950/60 text-cyan-400 border border-cyan-800/50">
                        <Building2 className="w-2.5 h-2.5" />
                        {expense.flat_name}
                      </span>
                    ) : (
                      <span className="px-1.5 py-0.5 rounded text-[10px] bg-slate-800/80 text-slate-400">
                        সার্বিক হোস্টেল
                      </span>
                    )}
                  </div>

                  <p className="text-xs text-slate-200 line-clamp-2 leading-relaxed" title={expense.description}>
                    {expense.description}
                  </p>

                  <div className="text-[11px] text-slate-400 space-y-0.5 pt-1 border-t border-slate-800/80">
                    <div className="truncate">
                      <span className="text-slate-500">উৎস:</span>{' '}
                      <span className="text-slate-300 font-medium">{expense.source_account_name}</span>
                    </div>
                    <div className="truncate">
                      <span className="text-slate-500">পরিশোধক:</span>{' '}
                      <span className="text-slate-300">{expense.payer_name}</span>
                    </div>
                  </div>
                </div>

                {/* Action Row */}
                <div className="flex items-center gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => setPreviewExpense(expense)}
                    className="px-2.5 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-semibold inline-flex items-center justify-center gap-1 border border-slate-700 transition-colors cursor-pointer"
                    title="ভাউচার ও মেমো বিস্তারিত দেখুন"
                  >
                    {expense.voucher_attachment_url ? (
                      <FileText className="w-3.5 h-3.5 text-indigo-400" />
                    ) : (
                      <Eye className="w-3.5 h-3.5 text-slate-400" />
                    )}
                    <span>দেখুন</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => handleQuickApprove(expense)}
                    disabled={reviewMutation.isPending}
                    className="flex-1 py-2 px-3 rounded-xl bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-500 hover:to-teal-500 text-white font-bold text-xs inline-flex items-center justify-center gap-1.5 shadow-md shadow-emerald-600/25 transition-all disabled:opacity-50 cursor-pointer"
                  >
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    <span>{isThisApproving ? 'হচ্ছে...' : 'অনুমোদন করুন'}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setRejectExpense(expense)}
                    disabled={reviewMutation.isPending}
                    className="px-2.5 py-2 rounded-xl bg-rose-500/10 hover:bg-rose-500/20 text-rose-300 border border-rose-500/30 text-xs font-semibold inline-flex items-center justify-center gap-1 transition-colors disabled:opacity-50 cursor-pointer"
                    title="প্রত্যাখ্যান / বাতিল করুন"
                  >
                    <XCircle className="w-3.5 h-3.5" />
                    <span>বাতিল</span>
                  </button>
                </div>
              </div>
            )
          })}
        </div>
      </div>

      {/* Voucher Details & Attachment Preview Modal */}
      <VoucherPreviewModal
        expense={previewExpense}
        isOpen={Boolean(previewExpense)}
        onClose={() => setPreviewExpense(null)}
      />

      {/* Reject Reason Modal */}
      <ExpenseRejectModal
        expense={rejectExpense}
        isOpen={Boolean(rejectExpense)}
        onClose={() => setRejectExpense(null)}
        onConfirmReject={handleConfirmReject}
        isLoading={reviewMutation.isPending}
      />
    </>
  )
}

export default PendingExpensesApprovalCard
