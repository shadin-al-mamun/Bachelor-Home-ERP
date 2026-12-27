import React, { useState, useEffect } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Modal } from '@/components/common/Modal'
import { Button } from '@/components/common/Button'
import { supabase } from '@/lib/supabaseClient'
import { useAuthStore } from '@/app/store/useAuthStore'
import {
  useFinancialAccounts,
  useRecordReceiptMutation,
  getVisibleFinancialAccounts,
} from '@/features/billing/api/useReceipts'
import { useRecordExpenseMutation, EXPENSE_CATEGORY_UUIDS } from '@/features/expenses/api/useExpenses'
import { useLiveAccountBalanceMap } from '@/features/finance/hooks/useLiveAccountBalanceMap'
import { fetchBoarderDepositSettlementSummary } from '@/utils/depositSettlement'
import { formatCurrencyBn, formatDateBn, getDhakaTodayStr } from '@/utils/date'
import {
  ShieldCheck,
  AlertCircle,
  CheckCircle2,
  Loader2,
  Banknote,
  Sparkles,
  Receipt,
} from 'lucide-react'

interface DepositSettlementModalProps {
  isOpen: boolean
  onClose: () => void
  boarderId?: string | null
  boarderName?: string
  boarderCode?: string
  onOpenCollectReceipt?: (boarderId: string) => void
}

export const DepositSettlementModal: React.FC<DepositSettlementModalProps> = ({
  isOpen,
  onClose,
  boarderId,
  boarderName,
  boarderCode,
  onOpenCollectReceipt,
}) => {
  const queryClient = useQueryClient()
  const { profile } = useAuthStore()
  const { data: accounts = [] } = useFinancialAccounts()
  const visibleAccounts = getVisibleFinancialAccounts(accounts, profile).filter((a) => a.is_active)
  const { getAccountBalance } = useLiveAccountBalanceMap(accounts, isOpen)

  const recordReceiptMutation = useRecordReceiptMutation()
  const recordExpenseMutation = useRecordExpenseMutation()

  const { data: summary, isLoading } = useQuery({
    queryKey: ['boarder-deposit-settlement', boarderId],
    enabled: Boolean(isOpen && boarderId),
    queryFn: () =>
      fetchBoarderDepositSettlementSummary({
        boarderId: boarderId || undefined,
        boarderName,
        boarderCode,
      }),
  })

  const [adjustFromDeposit, setAdjustFromDeposit] = useState(true)
  const [adjustAmount, setAdjustAmount] = useState<number>(0)
  const [shouldRefundCash, setShouldRefundCash] = useState(false)
  const [refundAmount, setRefundAmount] = useState<number>(0)
  const [refundAccountId, setRefundAccountId] = useState('')
  const [note, setNote] = useState('')
  const [errorMsg, setErrorMsg] = useState<string | null>(null)
  const [isSuccess, setIsSuccess] = useState(false)

  useEffect(() => {
    if (isOpen) {
      setErrorMsg(null)
      setIsSuccess(false)
      setNote('')
    }
  }, [isOpen, boarderId])

  useEffect(() => {
    if (!summary) return
    const defaultAdj = Math.min(summary.availableDeposit, summary.outstandingDue)
    setAdjustFromDeposit(defaultAdj > 0)
    setAdjustAmount(defaultAdj)

    const remainingDepositAfterAdj = Math.max(0, summary.availableDeposit - defaultAdj)
    const remainingDueAfterAdj = Math.max(0, summary.outstandingDue - defaultAdj)
    const netRefund = Math.max(0, remainingDepositAfterAdj + summary.advanceBalance - remainingDueAfterAdj)
    setShouldRefundCash(netRefund > 0)
    setRefundAmount(netRefund)

    if (visibleAccounts.length > 0 && !visibleAccounts.some((a) => a.id === refundAccountId)) {
      const cashAcc = visibleAccounts.find((a) => a.account_type === 'CASH_MANAGER' || a.account_type === 'CASH_OWNER')
      setRefundAccountId(cashAcc ? cashAcc.id : visibleAccounts[0].id)
    }
  }, [summary, visibleAccounts, refundAccountId])

  if (!boarderId) return null

  const availableDeposit = summary?.availableDeposit || 0
  const advanceBalance = summary?.advanceBalance || 0
  const outstandingDue = summary?.outstandingDue || 0
  const effectiveAdj = adjustFromDeposit ? Math.min(Math.max(0, adjustAmount), availableDeposit, outstandingDue) : 0
  const maxRefundable = Math.max(0, availableDeposit - effectiveAdj + advanceBalance)
  const effectiveRefund = shouldRefundCash ? Math.min(Math.max(0, refundAmount), maxRefundable) : 0
  const remainingDueAfterSettlement = Math.max(0, outstandingDue - effectiveAdj)

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setErrorMsg(null)

    if (!summary) return

    if (effectiveAdj <= 0 && effectiveRefund <= 0) {
      setErrorMsg('সমন্বয় বা রিফান্ডের জন্য কমপক্ষে একটি টাকার পরিমাণ ০ টাকার বেশি হতে হবে।')
      return
    }

    if (effectiveRefund > 0 && !refundAccountId) {
      setErrorMsg('রিফান্ড প্রদানের জন্য ক্যাশ/ব্যাংক অ্যাকাউন্ট নির্বাচন করুন।')
      return
    }

    try {
      // 1. Non-cash Deposit Adjustment Receipt against unpaid dues
      if (effectiveAdj > 0) {
        const currentMonth = getDhakaTodayStr().slice(0, 7)
        const fallbackAccountId =
          refundAccountId || visibleAccounts[0]?.id || accounts[0]?.id || 'deposit-adjustment-account'
        const remarkNote = note.trim()
          ? `[DEPOSIT_ADJUSTMENT] প্রস্থান পরবর্তী জামানত থেকে বকেয়া সমন্বয় — ${note.trim()}`
          : '[DEPOSIT_ADJUSTMENT] প্রস্থান পরবর্তী জামানত থেকে বকেয়া সমন্বয়'

        await recordReceiptMutation.mutateAsync({
          boarderId: summary.boarderId,
          destinationAccountId: fallbackAccountId,
          paymentMethod: 'ADJUSTMENT',
          amount: effectiveAdj,
          collectionDate: new Date().toISOString(),
          reference: '[DEPOSIT_ADJUSTMENT] জামানত নিষ্পত্তি',
          remarks: remarkNote,
          items: [
            {
              head_code: 'REGULAR_BILL',
              head_name: 'জামানত থেকে বকেয়া সমন্বয়',
              amount: effectiveAdj,
              billing_month: `${currentMonth}-01`,
              description: remarkNote,
            },
          ],
        })
      }

      // 2. Real Cash/Bank Refund Expense Voucher for remaining refundable deposit / advance
      if (effectiveRefund > 0 && refundAccountId) {
        const today = getDhakaTodayStr()
        const extraNote = note.trim() ? ` (${note.trim()})` : ''
        await recordExpenseMutation.mutateAsync({
          categoryId: EXPENSE_CATEGORY_UUIDS.MISCELLANEOUS,
          amount: effectiveRefund,
          sourceAccountId: refundAccountId,
          expenseDate: today,
          approvalStatus: 'APPROVED',
          description: `বর্ডার ${summary.boarderName} (${summary.boarderCode}) এর প্রস্থান পরবর্তী জামানত নিষ্পত্তি ও রিফান্ড [জামানত: ৳${availableDeposit}, অতিরিক্ত জমা: ৳${advanceBalance}, বকেয়া সমন্বয়: ৳${effectiveAdj}]${extraNote} [APPROVED]`,
        })
      }

      // 3. Zero out settled allocation security_deposit so no stale obligation remains
      if (summary.latestAllocationId && availableDeposit - effectiveAdj - effectiveRefund <= 0) {
        try {
          await supabase
            .from('allocations')
            .update({
              security_deposit: 0,
              updated_at: new Date().toISOString(),
            })
            .eq('boarder_id', summary.boarderId)
            .neq('status', 'CANCELLED')
        } catch (err) {
          console.warn('Could not zero out allocation security_deposit:', err)
        }
      }

      queryClient.invalidateQueries({ queryKey: ['boarder-deposit-settlement'] })
      queryClient.invalidateQueries({ queryKey: ['boarder-dues'] })
      queryClient.invalidateQueries({ queryKey: ['boarder-charges'] })
      queryClient.invalidateQueries({ queryKey: ['boarder'] })
      queryClient.invalidateQueries({ queryKey: ['boarders'] })
      queryClient.invalidateQueries({ queryKey: ['receipts'] })
      queryClient.invalidateQueries({ queryKey: ['expenses'] })
      queryClient.invalidateQueries({ queryKey: ['financial-accounts'] })
      queryClient.invalidateQueries({ queryKey: ['live-account-balance-map'] })
      queryClient.invalidateQueries({ queryKey: ['owner-executive-dashboard'] })

      setIsSuccess(true)
      setTimeout(() => {
        onClose()
      }, 1300)
    } catch (err: any) {
      setErrorMsg(err?.message || 'জামানত নিষ্পত্তি সম্পন্ন করা যায়নি।')
    }
  }

  const isSubmitting = recordReceiptMutation.isPending || recordExpenseMutation.isPending

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title="প্রস্থানকৃত বর্ডারের জামানত ও বকেয়া নিষ্পত্তি (Deposit Settlement)"
      maxWidth="lg"
    >
      {isLoading ? (
        <div className="py-12 flex flex-col items-center justify-center gap-3 text-slate-400 text-xs">
          <Loader2 className="w-6 h-6 animate-spin text-indigo-400" />
          <span>বর্ডারের জামানত ও বকেয়া হিসাব যাচাই করা হচ্ছে...</span>
        </div>
      ) : !summary ? (
        <div className="py-8 text-center text-xs text-rose-400">
          বর্ডারের জামানত তথ্য লোড করা যায়নি।
        </div>
      ) : (
        <form onSubmit={handleSubmit} className="space-y-4">
          {errorMsg && (
            <div className="p-3 rounded-xl border border-rose-500/30 bg-rose-500/10 text-rose-300 text-xs flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{errorMsg}</span>
            </div>
          )}

          {isSuccess && (
            <div className="p-3 rounded-xl border border-emerald-500/30 bg-emerald-500/10 text-emerald-300 text-xs flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>জামানত ও বকেয়া নিষ্পত্তি সফলভাবে সম্পন্ন হয়েছে!</span>
            </div>
          )}

          {/* Boarder Header Card */}
          <div className="p-3.5 rounded-xl bg-slate-900/70 border border-slate-800 flex flex-wrap items-center justify-between gap-2 text-xs">
            <div>
              <div className="flex items-center gap-2">
                <span className="font-bold text-white text-sm">{summary.boarderName}</span>
                <span className="font-mono text-[11px] px-2 py-0.5 rounded bg-slate-800 text-slate-300 border border-slate-700">
                  {summary.boarderCode}
                </span>
                {summary.boarderStatus === 'LEFT' && (
                  <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-amber-500/15 text-amber-300 border border-amber-500/30">
                    প্রস্থানকৃত
                  </span>
                )}
              </div>
              <span className="text-[11px] text-slate-400 block mt-0.5">
                {summary.lastSeatCode ? `পূর্বের সিট: ${summary.lastSeatCode}` : 'সিট রেকর্ড নেই'}
                {summary.lastFlatName ? ` (${summary.lastFlatName})` : ''}
                {summary.leavingDate ? ` • প্রস্থান: ${formatDateBn(summary.leavingDate)}` : ''}
              </span>
            </div>
          </div>

          {/* 4-Card Summary */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs">
            <div className="p-3 rounded-xl bg-teal-950/30 border border-teal-500/30">
              <span className="text-slate-400 text-[10px] block mb-0.5">অবশিষ্ট জামানত</span>
              <span className="text-teal-300 font-mono font-bold text-sm">
                {formatCurrencyBn(availableDeposit)}
              </span>
              {(summary.receiptAdjustedDeposit > 0 || summary.alreadyRefundedDeposit > 0) && (
                <span className="text-[10px] text-slate-400 block mt-0.5">
                  পূর্বে ব্যবহৃত: {formatCurrencyBn(summary.receiptAdjustedDeposit + summary.alreadyRefundedDeposit)}
                </span>
              )}
            </div>

            <div className="p-3 rounded-xl bg-cyan-950/30 border border-cyan-500/30">
              <span className="text-slate-400 text-[10px] block mb-0.5">অতিরিক্ত জমা (অগ্রিম)</span>
              <span className="text-cyan-300 font-mono font-bold text-sm">
                {formatCurrencyBn(advanceBalance)}
              </span>
            </div>

            <div className="p-3 rounded-xl bg-rose-950/30 border border-rose-500/30">
              <span className="text-slate-400 text-[10px] block mb-0.5">বর্তমান বকেয়া পাওনা</span>
              <span className="text-rose-400 font-mono font-bold text-sm">
                {formatCurrencyBn(outstandingDue)}
              </span>
            </div>

            <div className="p-3 rounded-xl bg-emerald-950/30 border border-emerald-500/30">
              <span className="text-slate-400 text-[10px] block mb-0.5">নিট ফেরতযোগ্য (হিসাব)</span>
              <span className="text-emerald-400 font-mono font-bold text-sm">
                {formatCurrencyBn(summary.netRefundable)}
              </span>
            </div>
          </div>

          {availableDeposit <= 0 && advanceBalance <= 0 ? (
            <div className="p-4 rounded-xl border border-slate-800 bg-slate-900/50 text-xs text-slate-300 space-y-2.5">
              <div className="flex items-center gap-2 text-amber-300 font-semibold">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>এই বর্ডারের কোনো অবশিষ্ট জামানত বা অতিরিক্ত জমা নেই।</span>
              </div>
              {outstandingDue > 0 && onOpenCollectReceipt && (
                <div className="flex items-center justify-between pt-2 border-t border-slate-800">
                  <span className="text-rose-300">
                    বকেয়া পাওনা <strong>{formatCurrencyBn(outstandingDue)}</strong> নগদ/ব্যাংকে আদায় করতে পারেন:
                  </span>
                  <Button
                    type="button"
                    size="sm"
                    onClick={() => {
                      onClose()
                      onOpenCollectReceipt(summary.boarderId)
                    }}
                    className="bg-emerald-600 hover:bg-emerald-500 text-xs"
                  >
                    <Receipt className="w-3.5 h-3.5 mr-1" />
                    বকেয়া আদায় করুন
                  </Button>
                </div>
              )}
            </div>
          ) : (
            <div className="space-y-3">
              {/* Step 1: Adjust unpaid dues from Deposit */}
              {availableDeposit > 0 && outstandingDue > 0 && (
                <div className="p-3.5 rounded-xl border border-teal-500/30 bg-teal-950/20 space-y-2.5">
                  <label className="flex items-center gap-2 cursor-pointer text-xs font-bold text-teal-300">
                    <input
                      type="checkbox"
                      checked={adjustFromDeposit}
                      onChange={(e) => {
                        const checked = e.target.checked
                        setAdjustFromDeposit(checked)
                        if (checked) {
                          const def = Math.min(availableDeposit, outstandingDue)
                          setAdjustAmount(def)
                          setRefundAmount(Math.max(0, availableDeposit - def + advanceBalance))
                        } else {
                          setAdjustAmount(0)
                        }
                      }}
                      className="rounded border-slate-700 text-teal-500 focus:ring-teal-500"
                    />
                    <Sparkles className="w-4 h-4 text-teal-400" />
                    <span>জামানত তহবিল থেকে বকেয়া বিল সমন্বয় করুন (ক্যাশবহির্ভূত)</span>
                  </label>

                  {adjustFromDeposit && (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pl-6 text-xs">
                      <div>
                        <label className="text-[11px] text-slate-400 block mb-1">
                          সমন্বয়ের পরিমাণ (সর্বোচ্চ {formatCurrencyBn(Math.min(availableDeposit, outstandingDue))})
                        </label>
                        <input
                          type="number"
                          min={0}
                          max={Math.min(availableDeposit, outstandingDue)}
                          value={adjustAmount}
                          onChange={(e) => {
                            const val = Math.min(
                              Math.max(0, Number(e.target.value) || 0),
                              Math.min(availableDeposit, outstandingDue)
                            )
                            setAdjustAmount(val)
                          }}
                          className="w-full px-3 py-1.5 rounded-xl bg-slate-950 border border-teal-500/40 text-white font-mono text-xs focus:outline-none focus:border-teal-400"
                        />
                      </div>
                      <div className="flex flex-col justify-end text-[11px] text-slate-400 pb-1">
                        <span>
                          সমন্বয়ের পর অবশিষ্ট বকেয়া:{' '}
                          <strong className={remainingDueAfterSettlement > 0 ? 'text-rose-400' : 'text-emerald-400'}>
                            {formatCurrencyBn(remainingDueAfterSettlement)}
                          </strong>
                        </span>
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* Step 2: Refund remaining deposit / advance in cash */}
              {maxRefundable > 0 && (
                <div className="p-3.5 rounded-xl border border-indigo-500/30 bg-indigo-950/20 space-y-2.5">
                  <label className="flex items-center gap-2 cursor-pointer text-xs font-bold text-indigo-300">
                    <input
                      type="checkbox"
                      checked={shouldRefundCash}
                      onChange={(e) => setShouldRefundCash(e.target.checked)}
                      className="rounded border-slate-700 text-indigo-500 focus:ring-indigo-500"
                    />
                    <Banknote className="w-4 h-4 text-emerald-400" />
                    <span>অবশিষ্ট জামানত / অতিরিক্ত জমা নগদ বা ব্যাংকে ফেরত (রিফান্ড ভাউচার)</span>
                  </label>

                  {shouldRefundCash && (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pl-6 text-xs">
                      <div>
                        <label className="text-[11px] text-slate-400 block mb-1">
                          প্রদানকারী একাউন্ট (ড্রয়ার / ব্যাংক)
                        </label>
                        <select
                          value={refundAccountId}
                          onChange={(e) => setRefundAccountId(e.target.value)}
                          className="w-full px-3 py-1.5 rounded-xl bg-slate-950 border border-slate-700 text-white text-xs focus:outline-none focus:border-indigo-400"
                          required
                        >
                          {visibleAccounts.map((acc) => (
                            <option key={acc.id} value={acc.id}>
                              {acc.account_name} (৳{getAccountBalance(acc).toLocaleString('en-IN')})
                            </option>
                          ))}
                        </select>
                      </div>

                      <div>
                        <label className="text-[11px] text-slate-400 block mb-1">
                          রিফান্ড টাকার পরিমাণ (সর্বোচ্চ {formatCurrencyBn(maxRefundable)})
                        </label>
                        <input
                          type="number"
                          min={0}
                          max={maxRefundable}
                          value={refundAmount}
                          onChange={(e) => {
                            const val = Math.min(Math.max(0, Number(e.target.value) || 0), maxRefundable)
                            setRefundAmount(val)
                          }}
                          className="w-full px-3 py-1.5 rounded-xl bg-slate-950 border border-indigo-500/40 text-emerald-400 font-mono font-bold text-xs focus:outline-none focus:border-indigo-400"
                        />
                      </div>
                    </div>
                  )}
                </div>
              )}

              <div>
                <label className="text-[11px] text-slate-400 block mb-1">মন্তব্য / নোট (ঐচ্ছিক)</label>
                <input
                  type="text"
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  placeholder="যেমন: ৩১ ডিসেম্বর প্রস্থান চূড়ান্ত হিসাব নিষ্পত্তি"
                  className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-white text-xs focus:outline-none focus:border-primary-500"
                />
              </div>

              {remainingDueAfterSettlement > 0 && (
                <div className="p-2.5 rounded-xl bg-amber-500/10 border border-amber-500/30 text-[11px] text-amber-300 flex items-center justify-between gap-2">
                  <span>
                    জামানত সমন্বয়ের পরও <strong>{formatCurrencyBn(remainingDueAfterSettlement)}</strong> বকেয়া থাকবে — যা পরবর্তীতে "ভাড়া আদায়" বাটন থেকে সংগ্রহ করা যাবে।
                  </span>
                </div>
              )}
            </div>
          )}

          <div className="flex items-center justify-end gap-2.5 pt-3 border-t border-slate-800">
            <Button type="button" variant="ghost" size="sm" onClick={onClose} disabled={isSubmitting}>
              বন্ধ করুন
            </Button>
            {(availableDeposit > 0 || advanceBalance > 0) && (
              <Button
                type="submit"
                variant="primary"
                size="sm"
                disabled={isSubmitting || isSuccess || (effectiveAdj <= 0 && effectiveRefund <= 0)}
                className="bg-teal-600 hover:bg-teal-500 font-bold"
              >
                {isSubmitting ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 mr-1.5 animate-spin" />
                    নিষ্পত্তি হচ্ছে...
                  </>
                ) : (
                  <>
                    <ShieldCheck className="w-3.5 h-3.5 mr-1.5" />
                    নিষ্পত্তি সম্পন্ন করুন
                  </>
                )}
              </Button>
            )}
          </div>
        </form>
      )}
    </Modal>
  )
}

export default DepositSettlementModal
