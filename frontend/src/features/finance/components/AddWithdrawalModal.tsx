import React, { useState, useEffect, useMemo } from 'react'
import {
  X,
  ArrowUpFromLine,
  Calendar,
  Wallet,
  CheckCircle,
  AlertCircle,
  ShieldCheck,
  User,
} from 'lucide-react'
import {
  useRecordWithdrawalMutation,
  useAccountTransfers,
  type RecordWithdrawalInput,
} from '../api/useFinance'
import { useAuthStore } from '@/app/store/useAuthStore'
import type { FinancialAccount } from '@/types/database'

interface AddWithdrawalModalProps {
  isOpen: boolean
  onClose: () => void
  accounts: FinancialAccount[]
  liveBalanceMap?: Map<string, number>
  defaultSourceAccountId?: string
}

const REASON_PRESETS = [
  'মালিক কর্তৃক মুনাফা উত্তোলন',
  'ব্যক্তিগত প্রয়োজনে তহবিল উত্তোলন',
  'বিনিয়োগ / মূলধন ফেরত',
]

export const AddWithdrawalModal: React.FC<AddWithdrawalModalProps> = ({
  isOpen,
  onClose,
  accounts,
  liveBalanceMap,
  defaultSourceAccountId,
}) => {
  const { profile } = useAuthStore()
  const isAdmin = profile?.role === 'SUPER_ADMIN' || profile?.role === 'ADMIN'

  const { data: pendingTransfers = [] } = useAccountTransfers(
    { status: 'PENDING' },
    { enabled: isOpen }
  )
  const withdrawalMutation = useRecordWithdrawalMutation()

  const [sourceAccountId, setSourceAccountId] = useState<string>('')
  const [amount, setAmount] = useState<string>('')
  const [withdrawalDate, setWithdrawalDate] = useState<string>(() => {
    const now = new Date()
    const offset = now.getTimezoneOffset() * 60000
    return new Date(now.getTime() - offset).toISOString().slice(0, 16)
  })
  const [paymentMethod, setPaymentMethod] = useState<'CASH' | 'BANK_TRANSFER' | 'MFS'>('CASH')
  const [recipientName, setRecipientName] = useState<string>('')
  const [reference, setReference] = useState<string>('')
  const [reason, setReason] = useState<string>('মালিক কর্তৃক মুনাফা উত্তোলন')
  const [errorMsg, setErrorMsg] = useState<string | null>(null)
  const [successVoucherNo, setSuccessVoucherNo] = useState<string | null>(null)

  const activeAccounts = useMemo(
    () => accounts.filter((a) => a.is_active !== false),
    [accounts]
  )

  useEffect(() => {
    if (!isOpen) return
    setErrorMsg(null)
    setSuccessVoucherNo(null)

    if (defaultSourceAccountId && activeAccounts.some((a) => a.id === defaultSourceAccountId)) {
      setSourceAccountId(defaultSourceAccountId)
      return
    }

    const defaultMain =
      activeAccounts.find(
        (a) =>
          a.account_type === 'CASH_OWNER' ||
          a.id === '11111111-0000-0000-0000-000000000001' ||
          a.account_name.toLowerCase().includes('main')
      ) || activeAccounts[0]

    if (defaultMain) {
      setSourceAccountId(defaultMain.id)
    }
  }, [isOpen, defaultSourceAccountId, activeAccounts])

  const selectedAccount = activeAccounts.find((a) => a.id === sourceAccountId)

  const pendingOutgoing = useMemo(
    () =>
      pendingTransfers
        .filter((t) => t.from_account_id === sourceAccountId && t.status === 'PENDING')
        .reduce((sum, t) => sum + Number(t.amount || 0), 0),
    [pendingTransfers, sourceAccountId]
  )

  const currentBalance = selectedAccount
    ? liveBalanceMap?.get(selectedAccount.id) ?? Number(selectedAccount.current_balance || 0)
    : 0
  const availableBalance = Math.max(0, currentBalance - pendingOutgoing)
  const parsedAmount = parseFloat(amount) || 0
  const isInsufficient = selectedAccount ? parsedAmount > availableBalance : false

  if (!isOpen || !isAdmin) return null

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setErrorMsg(null)

    if (!sourceAccountId || !selectedAccount) {
      setErrorMsg('অনুগ্রহ করে একটি উৎস অ্যাকাউন্ট নির্বাচন করুন।')
      return
    }

    if (!amount || parsedAmount <= 0) {
      setErrorMsg('উত্তোলনের সঠিক পরিমাণ (টাকা) লিখুন।')
      return
    }

    if (isInsufficient) {
      setErrorMsg(
        pendingOutgoing > 0
          ? `অ্যাকাউন্টে পর্যাপ্ত উন্মুক্ত ব্যালেন্স নেই। বর্তমান ব্যালেন্স: ৳${currentBalance.toLocaleString('en-IN')}, অপেক্ষমাণ ট্রান্সফার: ৳${pendingOutgoing.toLocaleString('en-IN')}।`
          : `অ্যাকাউন্টে পর্যাপ্ত ব্যালেন্স নেই। বর্তমান ব্যালেন্স: ৳${currentBalance.toLocaleString('en-IN')}।`
      )
      return
    }

    if (!reason.trim()) {
      setErrorMsg('উত্তোলনের কারণ বা বিবরণ উল্লেখ করুন।')
      return
    }

    try {
      const payload: RecordWithdrawalInput = {
        sourceAccountId,
        amount: parsedAmount,
        withdrawalDate: new Date(withdrawalDate).toISOString(),
        paymentMethod,
        recipientName: recipientName.trim() || profile?.full_name || null,
        reference: reference.trim() || null,
        reason: reason.trim(),
      }

      const res = await withdrawalMutation.mutateAsync(payload)
      setSuccessVoucherNo(res?.withdrawal_number || 'WDR-DONE')

      setTimeout(() => {
        setSuccessVoucherNo(null)
        setAmount('')
        setReference('')
        setRecipientName('')
        onClose()
      }, 1500)
    } catch (err: any) {
      setErrorMsg(err?.message || 'টাকা উত্তোলন সংরক্ষণ করতে ব্যর্থ হয়েছে।')
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/80 backdrop-blur-md animate-fade-in">
      <div className="bg-slate-900 border border-slate-800 w-full max-w-xl rounded-3xl shadow-2xl overflow-hidden flex flex-col max-h-[92vh]">
        {/* Header */}
        <div className="px-6 py-4 bg-slate-950/70 border-b border-slate-800 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-amber-500/15 border border-amber-500/30 flex items-center justify-center text-amber-400">
              <ArrowUpFromLine className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-base font-bold text-white">হোস্টেল তহবিল উত্তোলন (Owner Withdrawal)</h2>
              <p className="text-xs text-slate-400">
                খরচ নয়—মালিকানাধীন মুনাফা বা তহবিল উত্তোলন হিসেবে অ্যাকাউন্ট থেকে কর্তন
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-xl text-slate-400 hover:text-white hover:bg-slate-800 transition-colors cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-6 overflow-y-auto space-y-4">
          {successVoucherNo && (
            <div className="p-4 rounded-2xl bg-emerald-500/15 border border-emerald-500/30 flex items-center gap-3 text-emerald-300">
              <CheckCircle className="w-5 h-5 text-emerald-400 shrink-0" />
              <div>
                <p className="text-xs font-bold">উত্তোলন সফলভাবে সম্পন্ন হয়েছে!</p>
                <p className="text-[11px] text-emerald-400/90 mt-0.5">
                  উত্তোলন ভাউচার নং: <span className="font-mono font-bold">{successVoucherNo}</span> — অ্যাকাউন্ট ব্যালেন্স ও লেজার আপডেট হয়েছে।
                </p>
              </div>
            </div>
          )}

          {errorMsg && (
            <div className="p-3.5 rounded-2xl bg-rose-500/10 border border-rose-500/30 flex items-start gap-2.5 text-rose-400 text-xs">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{errorMsg}</span>
            </div>
          )}

          {/* Accounting Rule Info Banner */}
          <div className="p-3 rounded-2xl bg-indigo-500/10 border border-indigo-500/25 flex items-start gap-2.5 text-indigo-200 text-[11px] leading-relaxed">
            <ShieldCheck className="w-4 h-4 text-indigo-400 shrink-0 mt-0.5" />
            <span>
              এখান থেকে টাকা উত্তোলন করলে নির্বাচিত অ্যাকাউন্ট ও <strong>মোট হোস্টেল তহবিল</strong> থেকে ব্যালেন্স কমবে এবং খতিয়ানে (Ledger) ডেবিট রেকর্ড থাকবে—তবে এটি <strong>মাসিক খরচ বা লাভ-ক্ষতি (P&amp;L) হিসাবে</strong> যোগ হবে না।
            </span>
          </div>

          {/* Source Account */}
          <div>
            <label className="block text-xs font-semibold text-slate-300 mb-1.5 flex items-center gap-1.5">
              <Wallet className="w-3.5 h-3.5 text-amber-400" />
              <span>কোন অ্যাকাউন্ট থেকে উত্তোলন করবেন *</span>
            </label>
            <select
              value={sourceAccountId}
              onChange={(e) => setSourceAccountId(e.target.value)}
              className="w-full px-3.5 py-2.5 rounded-xl bg-slate-950 border border-slate-700/80 text-white text-xs font-semibold focus:outline-none focus:border-amber-500"
              required
            >
              {activeAccounts.map((acc) => {
                const bal = liveBalanceMap?.get(acc.id) ?? Number(acc.current_balance || 0)
                return (
                  <option key={acc.id} value={acc.id}>
                    {acc.account_name} (স্থিতি: ৳{bal.toLocaleString('en-IN')})
                  </option>
                )
              })}
            </select>
            {selectedAccount && (
              <div className="flex items-center justify-between mt-1.5 px-1 text-[11px]">
                <span className="text-slate-400">
                  বর্তমান লাইভ স্থিতি:{' '}
                  <strong className="text-emerald-400 font-mono">
                    ৳{currentBalance.toLocaleString('en-IN')}
                  </strong>
                </span>
                {pendingOutgoing > 0 && (
                  <span className="text-amber-400 font-mono">
                    অপেক্ষমাণ ট্রান্সফার: ৳{pendingOutgoing.toLocaleString('en-IN')} • উত্তোলনযোগ্য: ৳{availableBalance.toLocaleString('en-IN')}
                  </span>
                )}
              </div>
            )}
          </div>

          {/* Amount & Date */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div>
              <label className="block text-xs font-semibold text-slate-300 mb-1.5">
                উত্তোলনের পরিমাণ (৳) *
              </label>
              <input
                type="number"
                step="0.01"
                min="1"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                placeholder="যেমন: 20000"
                className="w-full px-3.5 py-2.5 rounded-xl bg-slate-950 border border-slate-700/80 text-white font-mono font-bold text-sm focus:outline-none focus:border-amber-500"
                required
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-300 mb-1.5 flex items-center gap-1.5">
                <Calendar className="w-3.5 h-3.5 text-slate-400" />
                <span>তারিখ ও সময় *</span>
              </label>
              <input
                type="datetime-local"
                value={withdrawalDate}
                onChange={(e) => setWithdrawalDate(e.target.value)}
                className="w-full px-3.5 py-2.5 rounded-xl bg-slate-950 border border-slate-700/80 text-white font-mono text-xs focus:outline-none focus:border-amber-500"
                required
              />
            </div>
          </div>

          {/* Live Balance Simulation Preview */}
          {selectedAccount && parsedAmount > 0 && (
            <div
              className={`p-3 rounded-2xl border text-xs flex items-center justify-between ${
                isInsufficient
                  ? 'bg-rose-500/10 border-rose-500/30 text-rose-300'
                  : 'bg-slate-950/80 border-slate-800 text-slate-300'
              }`}
            >
              <span>উত্তোলন পরবর্তী অ্যাকাউন্ট স্থিতি:</span>
              <span className="font-mono font-black text-sm">
                ৳{currentBalance.toLocaleString('en-IN')} − ৳{parsedAmount.toLocaleString('en-IN')} ={' '}
                <span className={isInsufficient ? 'text-rose-400' : 'text-emerald-400'}>
                  ৳{Math.max(0, currentBalance - parsedAmount).toLocaleString('en-IN')}
                </span>
              </span>
            </div>
          )}

          {/* Method & Recipient */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div>
              <label className="block text-xs font-semibold text-slate-300 mb-1.5">
                উত্তোলনের মাধ্যম
              </label>
              <select
                value={paymentMethod}
                onChange={(e) => setPaymentMethod(e.target.value as any)}
                className="w-full px-3.5 py-2.5 rounded-xl bg-slate-950 border border-slate-700/80 text-white text-xs font-medium focus:outline-none focus:border-amber-500"
              >
                <option value="CASH">নগদ ক্যাশ (Cash)</option>
                <option value="BANK_TRANSFER">ব্যাংক ট্রান্সফার / চেক</option>
                <option value="MFS">বিকাশ / নগদ (MFS)</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-300 mb-1.5 flex items-center gap-1.5">
                <User className="w-3.5 h-3.5 text-slate-400" />
                <span>গ্রহণকারীর নাম (ঐচ্ছিক)</span>
              </label>
              <input
                type="text"
                value={recipientName}
                onChange={(e) => setRecipientName(e.target.value)}
                placeholder={profile?.full_name || 'মালিক / অ্যাডমিনের নাম'}
                className="w-full px-3.5 py-2.5 rounded-xl bg-slate-950 border border-slate-700/80 text-white text-xs focus:outline-none focus:border-amber-500"
              />
            </div>
          </div>

          {/* Reason */}
          <div>
            <label className="block text-xs font-semibold text-slate-300 mb-1.5">
              উত্তোলনের কারণ / বিবরণ *
            </label>
            <div className="flex flex-wrap gap-1.5 mb-2">
              {REASON_PRESETS.map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => setReason(preset)}
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-medium border transition-colors cursor-pointer ${
                    reason === preset
                      ? 'bg-amber-500/20 border-amber-500/50 text-amber-300'
                      : 'bg-slate-950 border-slate-800 text-slate-400 hover:text-white'
                  }`}
                >
                  {preset}
                </button>
              ))}
            </div>
            <input
              type="text"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="উদাঃ ডিসেম্বর মাসের মুনাফা উত্তোলন"
              className="w-full px-3.5 py-2.5 rounded-xl bg-slate-950 border border-slate-700/80 text-white text-xs focus:outline-none focus:border-amber-500"
              required
            />
          </div>

          {/* Reference */}
          <div>
            <label className="block text-xs font-semibold text-slate-300 mb-1.5">
              রেফারেন্স / চেক নং (ঐচ্ছিক)
            </label>
            <input
              type="text"
              value={reference}
              onChange={(e) => setReference(e.target.value)}
              placeholder="উদাঃ চেক নং / ব্যাংক রেফারেন্স / নোট"
              className="w-full px-3.5 py-2.5 rounded-xl bg-slate-950 border border-slate-700/80 text-white text-xs focus:outline-none focus:border-amber-500"
            />
          </div>

          {/* Footer Buttons */}
          <div className="flex items-center justify-end gap-2.5 pt-3 border-t border-slate-800">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-semibold transition-colors cursor-pointer"
            >
              বাতিল
            </button>
            <button
              type="submit"
              disabled={withdrawalMutation.isPending || isInsufficient || parsedAmount <= 0}
              className="px-5 py-2 rounded-xl bg-gradient-to-r from-amber-500 to-orange-600 hover:from-amber-400 hover:to-orange-500 text-slate-950 text-xs font-bold shadow-lg shadow-amber-500/20 transition-all flex items-center gap-1.5 cursor-pointer disabled:opacity-40"
            >
              <ArrowUpFromLine className="w-4 h-4" />
              <span>
                {withdrawalMutation.isPending ? 'সংরক্ষণ হচ্ছে...' : 'টাকা উত্তোলন নিশ্চিত করুন'}
              </span>
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}

export default AddWithdrawalModal
