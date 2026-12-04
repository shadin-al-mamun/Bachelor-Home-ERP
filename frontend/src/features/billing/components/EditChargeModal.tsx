import React, { useEffect, useState } from 'react'
import {
  X,
  Pencil,
  AlertCircle,
  ShieldCheck,
  Save,
  Calendar,
  Trash2,
} from 'lucide-react'
import {
  useSuperAdminUpdateChargeMutation,
  useSuperAdminVoidChargeMutation,
} from '../api/useBilling'
import { sanitizeDecimalAmountInput } from '@/features/expenses/components/AddExpenseModal'
import type { BoarderCharge, ChargeType } from '@/types/database'

interface EditChargeModalProps {
  charge: BoarderCharge | null
  boarderId?: string
  boarderName?: string
  isOpen: boolean
  onClose: () => void
}

const CHARGE_TYPES: { value: ChargeType; label: string }[] = [
  { value: 'RENT', label: 'মাসিক সিট ভাড়া (Rent)' },
  { value: 'MEAL', label: 'মিল বিল (Meal)' },
  { value: 'UTILITY', label: 'বিবিধ ইউটিলিটি (Utility)' },
  { value: 'ADMISSION_FEE', label: 'ভর্তি / সার্ভিস চার্জ' },
  { value: 'PENALTY', label: 'জরিমানা (Penalty)' },
  { value: 'OTHER', label: 'অন্যান্য চার্জ (Other)' },
]

export const EditChargeModal: React.FC<EditChargeModalProps> = ({
  charge,
  boarderId,
  boarderName,
  isOpen,
  onClose,
}) => {
  const updateMutation = useSuperAdminUpdateChargeMutation()
  const voidMutation = useSuperAdminVoidChargeMutation()

  const [chargeType, setChargeType] = useState<ChargeType>('RENT')
  const [billingMonth, setBillingMonth] = useState('')
  const [dueDate, setDueDate] = useState('')
  const [amountInput, setAmountInput] = useState('')
  const [description, setDescription] = useState('')
  const [voidReason, setVoidReason] = useState('')
  const [showVoidConfirm, setShowVoidConfirm] = useState(false)
  const [errorMsg, setErrorMsg] = useState<string | null>(null)

  useEffect(() => {
    if (isOpen && charge) {
      setChargeType(charge.charge_type || 'RENT')
      setBillingMonth((charge.billing_month || '').slice(0, 7))
      setDueDate((charge.due_date || '').slice(0, 10))
      setAmountInput(String(charge.amount ?? ''))
      setDescription(charge.description || '')
      setVoidReason('')
      setShowVoidConfirm(false)
      setErrorMsg(null)
    }
  }, [isOpen, charge])

  if (!isOpen || !charge) return null

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setErrorMsg(null)

    const parsedAmt = Math.round((parseFloat(amountInput) || 0) * 100) / 100
    if (!Number.isFinite(parsedAmt) || parsedAmt <= 0) {
      setErrorMsg('বিলের টাকার পরিমাণ অবশ্যই ০ টাকার বেশি হতে হবে।')
      return
    }

    try {
      await updateMutation.mutateAsync({
        chargeId: charge.id,
        boarderId: boarderId || charge.boarder_id,
        amount: parsedAmt,
        chargeType,
        billingMonth: `${billingMonth.slice(0, 7)}-01`,
        dueDate,
        description: description.trim() || null,
      })
      onClose()
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'বিল সংশোধন করতে ব্যর্থ হয়েছে।'
      setErrorMsg(msg)
    }
  }

  const handleVoidCharge = async () => {
    setErrorMsg(null)
    try {
      await voidMutation.mutateAsync({
        chargeId: charge.id,
        boarderId: boarderId || charge.boarder_id,
        reason: voidReason.trim() || 'ভুল বিল বাতিল',
      })
      onClose()
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'বিল বাতিল করতে ব্যর্থ হয়েছে।'
      setErrorMsg(msg)
    }
  }

  const isBusy = updateMutation.isPending || voidMutation.isPending

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 overflow-y-auto bg-slate-950/80 backdrop-blur-md">
      <div className="relative w-full max-w-lg bg-slate-900 border border-slate-800 rounded-3xl shadow-2xl overflow-hidden my-6">
        <div className="px-6 py-4 border-b border-slate-800 bg-slate-900/90 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-2xl bg-amber-500/15 border border-amber-500/30 flex items-center justify-center text-amber-400">
              <Pencil className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-base font-bold text-white">বর্ডারের বিল সংশোধন</h3>
              <p className="text-xs text-amber-300">
                {boarderName || 'বর্ডার'} • বিলিং মাস: {charge.billing_month}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-xl text-slate-400 hover:text-white hover:bg-slate-800 transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-6 space-y-4">
          {errorMsg && (
            <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-xs text-rose-300 flex items-start gap-2">
              <AlertCircle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
              <span>{errorMsg}</span>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <label className="text-xs font-semibold text-slate-300">বিলের ধরন *</label>
              <select
                value={chargeType}
                onChange={(e) => setChargeType(e.target.value as ChargeType)}
                className="w-full px-3 py-2.5 rounded-xl bg-slate-950/90 border border-slate-700/80 text-white text-xs focus:outline-none focus:border-amber-500"
              >
                {CHARGE_TYPES.map((t) => (
                  <option key={t.value} value={t.value}>
                    {t.label}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-semibold text-slate-300">টাকার পরিমাণ (BDT) *</label>
              <div className="relative">
                <span className="absolute inset-y-0 left-0 pl-3 flex items-center text-slate-400 font-bold text-xs">
                  ৳
                </span>
                <input
                  type="text"
                  inputMode="decimal"
                  value={amountInput}
                  onChange={(e) => setAmountInput(sanitizeDecimalAmountInput(e.target.value))}
                  aria-label="সংশোধিত বিলের পরিমাণ"
                  required
                  className="w-full pl-7 pr-3 py-2.5 rounded-xl bg-slate-950/90 border border-slate-700/80 text-white font-mono text-sm font-bold focus:outline-none focus:border-amber-500"
                />
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <label className="text-xs font-semibold text-slate-300 flex items-center gap-1.5">
                <Calendar className="w-3.5 h-3.5 text-slate-400" />
                বিলিং মাস *
              </label>
              <input
                type="month"
                value={billingMonth}
                onChange={(e) => setBillingMonth(e.target.value)}
                required
                className="w-full px-3 py-2.5 rounded-xl bg-slate-950/90 border border-slate-700/80 text-white text-xs focus:outline-none focus:border-amber-500"
              />
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-semibold text-slate-300 flex items-center gap-1.5">
                <Calendar className="w-3.5 h-3.5 text-slate-400" />
                শেষ তারিখ (Due Date) *
              </label>
              <input
                type="date"
                value={dueDate}
                onChange={(e) => setDueDate(e.target.value)}
                required
                className="w-full px-3 py-2.5 rounded-xl bg-slate-950/90 border border-slate-700/80 text-white text-xs focus:outline-none focus:border-amber-500"
              />
            </div>
          </div>

          <div className="space-y-1.5">
            <label className="text-xs font-semibold text-slate-300">বিলের বিবরণ</label>
            <textarea
              rows={2}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="বিল সংক্রান্ত বিবরণ..."
              className="w-full px-3 py-2 rounded-xl bg-slate-950/90 border border-slate-700/80 text-white text-xs focus:outline-none focus:border-amber-500 resize-none"
            />
          </div>

          <div className="p-3 rounded-xl bg-amber-500/10 border border-amber-500/20 text-[11px] text-amber-200 flex items-start gap-2">
            <ShieldCheck className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
            <span>
              সংশোধিত বিল অনুযায়ী বর্ডারের মোট বকেয়া (Due) বা অগ্রিম (Advance) হিসাব স্বয়ংক্রিয়ভাবে আপডেট হবে।
            </span>
          </div>

          {/* Void Charge Option */}
          {!showVoidConfirm ? (
            <div className="pt-1">
              <button
                type="button"
                onClick={() => setShowVoidConfirm(true)}
                className="text-xs font-semibold text-rose-400 hover:text-rose-300 inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>ভুল বিল হলে সম্পূর্ণ বাতিল (Void) করুন</span>
              </button>
            </div>
          ) : (
            <div className="p-3.5 rounded-xl bg-rose-950/30 border border-rose-500/30 space-y-2.5">
              <p className="text-xs font-semibold text-rose-300">
                নিশ্চিত থাকলে বাতিলের কারণ লিখে "বিল বাতিল নিশ্চিত করুন" চাপুন:
              </p>
              <input
                type="text"
                value={voidReason}
                onChange={(e) => setVoidReason(e.target.value)}
                placeholder="বাতিলের কারণ (যেমন: ডাবল বিল হয়েছে)"
                className="w-full px-3 py-2 rounded-lg bg-slate-950 border border-rose-500/30 text-white text-xs focus:outline-none focus:border-rose-400"
              />
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={handleVoidCharge}
                  disabled={isBusy}
                  className="px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-500 text-white text-xs font-bold cursor-pointer disabled:opacity-50"
                >
                  {voidMutation.isPending ? 'বাতিল হচ্ছে...' : 'বিল বাতিল নিশ্চিত করুন'}
                </button>
                <button
                  type="button"
                  onClick={() => setShowVoidConfirm(false)}
                  className="px-3 py-1.5 rounded-lg bg-slate-800 text-slate-300 text-xs"
                >
                  ফিরে যান
                </button>
              </div>
            </div>
          )}

          <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-800">
            <button
              type="button"
              onClick={onClose}
              disabled={isBusy}
              className="px-4 py-2 text-xs font-semibold text-slate-300 hover:text-white bg-slate-800 hover:bg-slate-700 rounded-xl transition-colors"
            >
              বাতিল
            </button>
            <button
              type="submit"
              disabled={isBusy}
              className="px-5 py-2 text-xs font-bold text-slate-950 bg-amber-400 hover:bg-amber-300 rounded-xl shadow-lg shadow-amber-500/20 flex items-center gap-1.5 transition-all disabled:opacity-50 cursor-pointer"
            >
              <Save className="w-3.5 h-3.5" />
              <span>{updateMutation.isPending ? 'সংরক্ষণ হচ্ছে...' : 'বিল সংশোধন করুন'}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}

export default EditChargeModal
