import React, { useEffect, useMemo, useState } from 'react'
import {
  X,
  Pencil,
  AlertCircle,
  ShieldCheck,
  Save,
  Calendar,
  Wallet,
  Building2,
  Store,
} from 'lucide-react'
import {
  useExpenseCategories,
  useExpenseAccounts,
  useExpenseFlats,
  useSuperAdminUpdateExpenseMutation,
  type ExtendedExpense,
} from '../api/useExpenses'
import { sanitizeDecimalAmountInput } from './AddExpenseModal'
import type { ExpenseScope } from '@/types/database'

interface EditExpenseModalProps {
  expense: ExtendedExpense | null
  isOpen: boolean
  onClose: () => void
}

export const EditExpenseModal: React.FC<EditExpenseModalProps> = ({
  expense,
  isOpen,
  onClose,
}) => {
  const { data: categories = [] } = useExpenseCategories()
  const { data: accounts = [] } = useExpenseAccounts()
  const { data: flats = [] } = useExpenseFlats()
  const updateMutation = useSuperAdminUpdateExpenseMutation()

  const [scope, setScope] = useState<ExpenseScope>('HOSTEL_MISC')
  const [categoryId, setCategoryId] = useState('')
  const [flatId, setFlatId] = useState('')
  const [expenseDate, setExpenseDate] = useState('')
  const [amount, setAmount] = useState('')
  const [sourceAccountId, setSourceAccountId] = useState('')
  const [vendorName, setVendorName] = useState('')
  const [description, setDescription] = useState('')
  const [errorMsg, setErrorMsg] = useState<string | null>(null)

  useEffect(() => {
    if (isOpen && expense) {
      const initialScope: ExpenseScope =
        expense.expense_scope === 'HOSTEL_MARKET' ||
        expense.expense_scope === 'HOSTEL_MISC' ||
        expense.expense_scope === 'FLAT_MISC'
          ? expense.expense_scope
          : expense.flat_id
          ? 'FLAT_MISC'
          : 'HOSTEL_MISC'
      setScope(initialScope)
      setCategoryId(expense.category_id || '')
      setFlatId(expense.flat_id || '')
      setExpenseDate((expense.expense_date || '').slice(0, 10))
      setAmount(String(expense.amount ?? ''))
      setSourceAccountId(expense.source_account_id || '')
      setVendorName(expense.vendor_name || '')
      setDescription(expense.description || '')
      setErrorMsg(null)
    }
  }, [isOpen, expense])

  const filteredCategories = useMemo(() => {
    const scoped = categories.filter((c) => c.category_scope === scope)
    return scoped.length > 0 ? scoped : categories
  }, [categories, scope])

  if (!isOpen || !expense) return null

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setErrorMsg(null)

    const parsedAmt = parseFloat(amount)
    if (!Number.isFinite(parsedAmt) || parsedAmt <= 0) {
      setErrorMsg('সঠিক টাকার পরিমাণ লিখুন।')
      return
    }

    const selectedFlat = flats.find((f: any) => f.id === flatId)

    try {
      await updateMutation.mutateAsync({
        expenseId: expense.id,
        amount: Math.round(parsedAmt * 100) / 100,
        categoryId,
        sourceAccountId,
        expenseScope: scope,
        flatId: scope === 'FLAT_MISC' ? flatId || null : null,
        buildingId: scope === 'FLAT_MISC' ? selectedFlat?.building_id || expense.building_id || null : null,
        expenseDate,
        vendorName: vendorName.trim() || null,
        description: description.trim(),
      })
      onClose()
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'ভাউচার সংশোধন করতে ব্যর্থ হয়েছে।'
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
              <h3 className="text-base font-bold text-white">খরচের ভাউচার সংশোধন</h3>
              <p className="text-xs text-amber-300 font-mono">{expense.expense_voucher_no}</p>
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

          {/* Scope */}
          <div className="grid grid-cols-3 gap-2">
            {(
              [
                { key: 'HOSTEL_MARKET', label: 'হোস্টেল বাজার' },
                { key: 'HOSTEL_MISC', label: 'বিবিধ খরচ' },
                { key: 'FLAT_MISC', label: 'ফ্ল্যাটওয়ারী' },
              ] as { key: ExpenseScope; label: string }[]
            ).map((opt) => (
              <button
                key={opt.key}
                type="button"
                onClick={() => setScope(opt.key)}
                className={`py-2 px-3 rounded-xl text-xs font-semibold border transition-all cursor-pointer ${
                  scope === opt.key
                    ? 'bg-amber-500/15 border-amber-500/60 text-amber-300'
                    : 'bg-slate-950/60 border-slate-800 text-slate-400 hover:text-white'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            {/* Category */}
            <div className="space-y-1.5">
              <label className="text-xs font-semibold text-slate-300">খরচের খাত *</label>
              <select
                value={categoryId}
                onChange={(e) => setCategoryId(e.target.value)}
                required
                className="w-full px-3 py-2.5 rounded-xl bg-slate-950/90 border border-slate-700/80 text-white text-xs focus:outline-none focus:border-amber-500"
              >
                {filteredCategories.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>

            {/* Date */}
            <div className="space-y-1.5">
              <label className="text-xs font-semibold text-slate-300 flex items-center gap-1.5">
                <Calendar className="w-3.5 h-3.5 text-slate-400" />
                খরচের তারিখ *
              </label>
              <input
                type="date"
                value={expenseDate}
                onChange={(e) => setExpenseDate(e.target.value)}
                required
                className="w-full px-3 py-2.5 rounded-xl bg-slate-950/90 border border-slate-700/80 text-white text-xs focus:outline-none focus:border-amber-500"
              />
            </div>
          </div>

          {scope === 'FLAT_MISC' && (
            <div className="space-y-1.5">
              <label className="text-xs font-semibold text-slate-300 flex items-center gap-1.5">
                <Building2 className="w-3.5 h-3.5 text-amber-400" />
                সংশ্লিষ্ট ফ্ল্যাট *
              </label>
              <select
                value={flatId}
                onChange={(e) => setFlatId(e.target.value)}
                required
                className="w-full px-3 py-2.5 rounded-xl bg-slate-950/90 border border-amber-500/40 text-white text-xs focus:outline-none focus:border-amber-500"
              >
                <option value="">ফ্ল্যাট নির্বাচন করুন</option>
                {flats.map((f: any) => (
                  <option key={f.id} value={f.id}>
                    {f.name} ({f.flat_code})
                  </option>
                ))}
              </select>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            {/* Amount */}
            <div className="space-y-1.5">
              <label className="text-xs font-semibold text-slate-300">টাকার পরিমাণ (BDT) *</label>
              <div className="relative">
                <span className="absolute inset-y-0 left-0 pl-3 flex items-center text-slate-400 font-bold text-xs">
                  ৳
                </span>
                <input
                  type="text"
                  inputMode="decimal"
                  value={amount}
                  onChange={(e) => setAmount(sanitizeDecimalAmountInput(e.target.value))}
                  aria-label="সংশোধিত খরচের পরিমাণ"
                  required
                  className="w-full pl-7 pr-3 py-2.5 rounded-xl bg-slate-950/90 border border-slate-700/80 text-white font-mono text-sm font-bold focus:outline-none focus:border-amber-500"
                />
              </div>
            </div>

            {/* Source Account */}
            <div className="space-y-1.5">
              <label className="text-xs font-semibold text-slate-300 flex items-center gap-1.5">
                <Wallet className="w-3.5 h-3.5 text-indigo-400" />
                পরিশোধের অ্যাকাউন্ট *
              </label>
              <select
                value={sourceAccountId}
                onChange={(e) => setSourceAccountId(e.target.value)}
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
          </div>

          <div className="space-y-1.5">
            <label className="text-xs font-semibold text-slate-300 flex items-center gap-1.5">
              <Store className="w-3.5 h-3.5 text-slate-400" />
              দোকান / ভেন্ডর (ঐচ্ছিক)
            </label>
            <input
              type="text"
              value={vendorName}
              onChange={(e) => setVendorName(e.target.value)}
              placeholder="দোকান বা সরবরাহকারীর নাম"
              className="w-full px-3 py-2 rounded-xl bg-slate-950/90 border border-slate-700/80 text-white text-xs focus:outline-none focus:border-amber-500"
            />
          </div>

          <div className="space-y-1.5">
            <label className="text-xs font-semibold text-slate-300">খরচের বিবরণ *</label>
            <textarea
              rows={3}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              required
              className="w-full px-3 py-2 rounded-xl bg-slate-950/90 border border-slate-700/80 text-white text-xs focus:outline-none focus:border-amber-500 resize-none"
            />
          </div>

          <div className="p-3 rounded-xl bg-amber-500/10 border border-amber-500/20 text-[11px] text-amber-200 flex items-start gap-2">
            <ShieldCheck className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
            <span>
              টাকার অংক বা অ্যাকাউন্ট পরিবর্তন করলে সংশ্লিষ্ট অ্যাকাউন্ট ব্যালেন্স ও ক্যাশ হিসাব স্বয়ংক্রিয়ভাবে সমন্বয় হবে এবং অডিট লগে রেকর্ড থাকবে।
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

export default EditExpenseModal
