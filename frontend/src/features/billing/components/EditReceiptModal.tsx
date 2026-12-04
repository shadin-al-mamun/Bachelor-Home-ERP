import React, { useEffect, useState } from 'react'
import {
  X,
  Pencil,
  AlertCircle,
  ShieldCheck,
  Save,
  Calendar,
  CreditCard,
  Wallet,
} from 'lucide-react'
import {
  useFinancialAccounts,
  useSuperAdminUpdateReceiptMutation,
  type ExtendedReceipt,
  type SuperAdminUpdateReceiptItem,
} from '../api/useReceipts'
import { sanitizeDecimalAmountInput } from '@/features/expenses/components/AddExpenseModal'
import type { PaymentMethod } from '@/types/database'

interface EditReceiptModalProps {
  receipt: ExtendedReceipt | null
  isOpen: boolean
  onClose: () => void
}

interface EditableItemRow extends SuperAdminUpdateReceiptItem {
  localId: string
  amountInput: string
}

export const EditReceiptModal: React.FC<EditReceiptModalProps> = ({
  receipt,
  isOpen,
  onClose,
}) => {
  const { data: accounts = [] } = useFinancialAccounts()
  const updateMutation = useSuperAdminUpdateReceiptMutation()

  const [amountInput, setAmountInput] = useState('')
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('CASH')
  const [destinationAccountId, setDestinationAccountId] = useState('')
  const [receiptDate, setReceiptDate] = useState('')
  const [transactionReference, setTransactionReference] = useState('')
  const [remarks, setRemarks] = useState('')
  const [editableItems, setEditableItems] = useState<EditableItemRow[]>([])
  const [errorMsg, setErrorMsg] = useState<string | null>(null)

  useEffect(() => {
    if (isOpen && receipt) {
      setAmountInput(String(receipt.amount ?? ''))
      setPaymentMethod(receipt.payment_method || 'CASH')
      setDestinationAccountId(receipt.destination_account_id || '')
      setReceiptDate((receipt.receipt_date || '').slice(0, 10))
      setTransactionReference(receipt.transaction_reference || '')
      setRemarks(receipt.remarks || '')
      setEditableItems(
        (receipt.items || []).map((it, idx) => ({
          localId: `${idx}-${it.head_code}`,
          head_code: it.head_code,
          head_name: it.head_name,
          amount: Number(it.amount || 0),
          amountInput: String(it.amount ?? ''),
          billing_month: it.billing_month || null,
          description: it.description || '',
        }))
      )
      setErrorMsg(null)
    }
  }, [isOpen, receipt])

  if (!isOpen || !receipt) return null

  const hasItems = editableItems.length > 0
  const itemsTotal = Math.round(
    editableItems.reduce((sum, it) => sum + (parseFloat(it.amountInput) || 0), 0) * 100
  ) / 100

  const handleUpdateItemAmount = (localId: string, rawVal: string) => {
    const clean = sanitizeDecimalAmountInput(rawVal)
    setEditableItems((prev) =>
      prev.map((it) => (it.localId === localId ? { ...it, amountInput: clean } : it))
    )
  }

  const handleUpdateItemDesc = (localId: string, val: string) => {
    setEditableItems((prev) =>
      prev.map((it) => (it.localId === localId ? { ...it, description: val } : it))
    )
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setErrorMsg(null)

    const finalAmount = hasItems ? itemsTotal : Math.round((parseFloat(amountInput) || 0) * 100) / 100
    if (!Number.isFinite(finalAmount) || finalAmount <= 0) {
      setErrorMsg('রিসিপ্টের টাকার পরিমাণ অবশ্যই ০ টাকার বেশি হতে হবে।')
      return
    }

    const preparedItems: SuperAdminUpdateReceiptItem[] | null = hasItems
      ? editableItems
          .map((it) => ({
            head_code: it.head_code,
            head_name: it.head_name,
            amount: Math.round((parseFloat(it.amountInput) || 0) * 100) / 100,
            billing_month: it.billing_month || null,
            description: it.description?.trim() || null,
          }))
          .filter((it) => it.amount > 0)
      : null

    if (hasItems && (!preparedItems || preparedItems.length === 0)) {
      setErrorMsg('কমপক্ষে একটি রিসিপ্ট আইটেমের পরিমাণ ০ টাকার বেশি হতে হবে।')
      return
    }

    // Preserve Dhaka time on date change or keep original timestamp if same day
    const originalDateOnly = (receipt.receipt_date || '').slice(0, 10)
    const finalIsoDate =
      receiptDate === originalDateOnly && receipt.receipt_date
        ? receipt.receipt_date
        : `${receiptDate}T12:00:00+06:00`

    try {
      await updateMutation.mutateAsync({
        receiptId: receipt.id,
        amount: finalAmount,
        paymentMethod,
        destinationAccountId,
        receiptDate: finalIsoDate,
        transactionReference: transactionReference.trim() || null,
        remarks: remarks.trim() || null,
        items: preparedItems,
      })
      onClose()
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'রিসিপ্ট সংশোধন করতে ব্যর্থ হয়েছে।'
      setErrorMsg(msg)
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 overflow-y-auto bg-slate-950/80 backdrop-blur-md">
      <div className="relative w-full max-w-xl bg-slate-900 border border-slate-800 rounded-3xl shadow-2xl overflow-hidden my-6">
        <div className="px-6 py-4 border-b border-slate-800 bg-slate-900/90 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-2xl bg-amber-500/15 border border-amber-500/30 flex items-center justify-center text-amber-400">
              <Pencil className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-base font-bold text-white">মানি রিসিপ্ট ভাউচার সংশোধন</h3>
              <p className="text-xs text-amber-300 font-mono">
                {receipt.receipt_number} — {receipt.boarder_name} ({receipt.boarder_code})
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
            {/* Payment Method */}
            <div className="space-y-1.5">
              <label className="text-xs font-semibold text-slate-300 flex items-center gap-1.5">
                <CreditCard className="w-3.5 h-3.5 text-slate-400" />
                পেমেন্ট মাধ্যম *
              </label>
              <select
                value={paymentMethod}
                onChange={(e) => setPaymentMethod(e.target.value as PaymentMethod)}
                className="w-full px-3 py-2.5 rounded-xl bg-slate-950/90 border border-slate-700/80 text-white text-xs focus:outline-none focus:border-amber-500"
              >
                <option value="CASH">নগদ ক্যাশ (Cash)</option>
                <option value="MFS">বিকাশ / নগদ (MFS)</option>
                <option value="BANK_TRANSFER">ব্যাংক ট্রান্সফার</option>
              </select>
            </div>

            {/* Date */}
            <div className="space-y-1.5">
              <label className="text-xs font-semibold text-slate-300 flex items-center gap-1.5">
                <Calendar className="w-3.5 h-3.5 text-slate-400" />
                আদায়ের তারিখ *
              </label>
              <input
                type="date"
                value={receiptDate}
                onChange={(e) => setReceiptDate(e.target.value)}
                required
                className="w-full px-3 py-2.5 rounded-xl bg-slate-950/90 border border-slate-700/80 text-white text-xs focus:outline-none focus:border-amber-500"
              />
            </div>
          </div>

          {/* Destination Account */}
          <div className="space-y-1.5">
            <label className="text-xs font-semibold text-slate-300 flex items-center gap-1.5">
              <Wallet className="w-3.5 h-3.5 text-indigo-400" />
              জমার অ্যাকাউন্ট *
            </label>
            <select
              value={destinationAccountId}
              onChange={(e) => setDestinationAccountId(e.target.value)}
              required
              className="w-full px-3 py-2.5 rounded-xl bg-slate-950/90 border border-slate-700/80 text-white text-xs focus:outline-none focus:border-amber-500"
            >
              {accounts.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.account_name}
                </option>
              ))}
            </select>
          </div>

          {/* Itemized Breakdown OR Single Amount */}
          {hasItems ? (
            <div className="p-3.5 rounded-2xl bg-slate-950/70 border border-slate-800 space-y-2.5">
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold text-slate-300">খাতভিত্তিক টাকার পরিমাণ</span>
                <span className="font-mono font-bold text-emerald-400">
                  মোট: ৳{itemsTotal.toLocaleString('en-IN')}
                </span>
              </div>
              {editableItems.map((it) => (
                <div key={it.localId} className="flex items-center gap-2">
                  <div className="flex-1 min-w-0">
                    <span className="text-[11px] font-semibold text-slate-300 block truncate">
                      {it.head_name}
                    </span>
                    <input
                      type="text"
                      value={it.description || ''}
                      onChange={(e) => handleUpdateItemDesc(it.localId, e.target.value)}
                      placeholder="বিবরণ"
                      className="w-full mt-1 px-2.5 py-1.5 rounded-lg bg-slate-900 border border-slate-800 text-[11px] text-slate-200 focus:outline-none focus:border-amber-500"
                    />
                  </div>
                  <div className="relative w-32 shrink-0">
                    <span className="absolute inset-y-0 left-0 pl-2.5 flex items-center text-slate-400 text-xs font-bold">
                      ৳
                    </span>
                    <input
                      type="text"
                      inputMode="decimal"
                      value={it.amountInput}
                      onChange={(e) => handleUpdateItemAmount(it.localId, e.target.value)}
                      aria-label={`আইটেম ${it.head_name}`}
                      className="w-full pl-6 pr-2.5 py-2 rounded-xl bg-slate-900 border border-slate-700 text-white font-mono text-xs font-bold focus:outline-none focus:border-amber-500"
                    />
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <div className="space-y-1.5">
              <label className="text-xs font-semibold text-slate-300">গৃহীত টাকার পরিমাণ (BDT) *</label>
              <div className="relative">
                <span className="absolute inset-y-0 left-0 pl-3 flex items-center text-slate-400 font-bold text-xs">
                  ৳
                </span>
                <input
                  type="text"
                  inputMode="decimal"
                  value={amountInput}
                  onChange={(e) => setAmountInput(sanitizeDecimalAmountInput(e.target.value))}
                  aria-label="সংশোধিত রিসিপ্টের পরিমাণ"
                  required
                  className="w-full pl-7 pr-3 py-2.5 rounded-xl bg-slate-950/90 border border-slate-700/80 text-white font-mono text-sm font-bold focus:outline-none focus:border-amber-500"
                />
              </div>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <label className="text-xs font-semibold text-slate-300">ট্রানজ্যাকশন রেফারেন্স</label>
              <input
                type="text"
                value={transactionReference}
                onChange={(e) => setTransactionReference(e.target.value)}
                placeholder="TrxID / রেফারেন্স"
                className="w-full px-3 py-2 rounded-xl bg-slate-950/90 border border-slate-700/80 text-white text-xs focus:outline-none focus:border-amber-500"
              />
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-semibold text-slate-300">মন্তব্য (Remarks)</label>
              <input
                type="text"
                value={remarks}
                onChange={(e) => setRemarks(e.target.value)}
                placeholder="অতিরিক্ত তথ্য"
                className="w-full px-3 py-2 rounded-xl bg-slate-950/90 border border-slate-700/80 text-white text-xs focus:outline-none focus:border-amber-500"
              />
            </div>
          </div>

          <div className="p-3 rounded-xl bg-amber-500/10 border border-amber-500/20 text-[11px] text-amber-200 flex items-start gap-2">
            <ShieldCheck className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
            <span>
              সংশোধনের সাথে সাথেই অ্যাকাউন্ট ব্যালেন্স, ক্যাশ ড্রয়ার সেশন এবং বর্ডারের বকেয়া/অগ্রিম হিসাব স্বয়ংক্রিয়ভাবে সমন্বিত হবে।
            </span>
          </div>

          <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-800">
            <button
              type="button"
              onClick={onClose}
              disabled={updateMutation.isPending}
              className="px-4 py-2 text-xs font-semibold text-slate-300 hover:text-white bg-slate-800 hover:bg-slate-700 rounded-xl transition-colors"
            >
              বাতিল
            </button>
            <button
              type="submit"
              disabled={updateMutation.isPending}
              className="px-5 py-2 text-xs font-bold text-slate-950 bg-amber-400 hover:bg-amber-300 rounded-xl shadow-lg shadow-amber-500/20 flex items-center gap-1.5 transition-all disabled:opacity-50 cursor-pointer"
            >
              <Save className="w-3.5 h-3.5" />
              <span>{updateMutation.isPending ? 'সংরক্ষণ হচ্ছে...' : 'সংশোধন সংরক্ষণ করুন'}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}

export default EditReceiptModal
