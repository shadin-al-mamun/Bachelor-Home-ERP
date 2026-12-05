import React, { useState } from 'react'
import { X, AlertTriangle, XCircle, ShieldCheck } from 'lucide-react'
import type { ExtendedAccountTransfer } from '../api/useFinance'

interface TransferRejectModalProps {
  transfer: ExtendedAccountTransfer | null
  isOpen: boolean
  onClose: () => void
  onConfirmReject: (transferId: string, reason: string) => Promise<void>
  isLoading?: boolean
}

export const TransferRejectModal: React.FC<TransferRejectModalProps> = ({
  transfer,
  isOpen,
  onClose,
  onConfirmReject,
  isLoading = false,
}) => {
  const [reason, setReason] = useState('')
  const [error, setError] = useState<string | null>(null)

  if (!isOpen || !transfer) return null

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!reason.trim()) {
      setError('ট্রান্সফার প্রত্যাখ্যানের জন্য সুনির্দিষ্ট কারণ উল্লেখ করা বাধ্যতামূলক।')
      return
    }

    try {
      setError(null)
      await onConfirmReject(transfer.id, reason.trim())
      setReason('')
      onClose()
    } catch (err: any) {
      setError(err.message || 'ট্রান্সফার প্রত্যাখ্যান করতে ব্যর্থ হয়েছে।')
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 overflow-y-auto bg-slate-950/80 backdrop-blur-md animate-fade-in">
      <div className="relative w-full max-w-lg bg-slate-900 border border-rose-500/30 rounded-3xl shadow-2xl overflow-hidden flex flex-col">
        {/* Header */}
        <div className="px-6 py-4 border-b border-slate-800 bg-rose-950/20 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-2xl bg-rose-500/10 border border-rose-500/30 flex items-center justify-center text-rose-400">
              <XCircle className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-base font-bold text-white tracking-tight">
                ফান্ড ট্রান্সফার প্রত্যাখ্যান (Reject Transfer)
              </h3>
              <p className="text-xs text-rose-300 font-mono">
                {transfer.transfer_number} — ৳{Number(transfer.amount || 0).toLocaleString('en-IN')}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-xl text-slate-400 hover:text-white hover:bg-slate-800 transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Form Content */}
        <form onSubmit={handleSubmit} className="p-6 space-y-4">
          <div className="p-4 rounded-2xl bg-slate-950/80 border border-emerald-500/30 flex items-start gap-3">
            <ShieldCheck className="w-5 h-5 text-emerald-400 shrink-0 mt-0.5" />
            <div className="text-xs text-slate-300 space-y-1">
              <p className="font-semibold text-emerald-300">
                নিরাপদ ব্যালেন্স নীতি:
              </p>
              <p className="text-slate-400 leading-relaxed">
                এই ট্রান্সফার অনুরোধটি প্রত্যাখ্যান করলে{' '}
                <span className="text-white font-medium">{transfer.from_account_name}</span> বা{' '}
                <span className="text-white font-medium">{transfer.to_account_name}</span> — কোনো একাউন্টের ব্যালেন্স পরিবর্তন হবে না; উভয় ব্যালেন্স আগের অবস্থায় অপরিবর্তিত থাকবে।
              </p>
            </div>
          </div>

          <div className="p-3.5 rounded-xl bg-slate-950/50 border border-slate-800 text-xs space-y-1.5 text-slate-300">
            <div className="flex justify-between gap-2">
              <span className="text-slate-400">রুট:</span>
              <span className="font-medium text-white text-right">
                {transfer.from_account_name} ➔ {transfer.to_account_name}
              </span>
            </div>
            <div className="flex justify-between gap-2">
              <span className="text-slate-400">অনুরোধকারী:</span>
              <span className="font-medium text-white">{transfer.creator_name}</span>
            </div>
            {transfer.reference && (
              <div className="flex justify-between gap-2">
                <span className="text-slate-400">রেফারেন্স:</span>
                <span className="font-mono text-slate-200">{transfer.reference}</span>
              </div>
            )}
          </div>

          {error && (
            <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-300 text-xs flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          <div className="space-y-1.5">
            <label className="text-xs font-semibold text-slate-300">
              প্রত্যাখ্যানের কারণ (Rejection Reason) <span className="text-rose-400">*</span>
            </label>
            <textarea
              rows={3}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="উদাঃ বাস্তবে টাকা এখনও হাতে বা ব্যাংকে জমা হয়নি / ভুল ট্রানজেকশন রেফারেন্স..."
              required
              className="w-full px-3.5 py-2.5 rounded-xl bg-slate-950/90 border border-slate-700/80 text-white placeholder-slate-500 text-xs focus:outline-none focus:ring-2 focus:ring-rose-500/50 focus:border-rose-500 transition-all resize-none"
            />
          </div>

          <div className="pt-2 flex items-center justify-end gap-3">
            <button
              type="button"
              onClick={onClose}
              disabled={isLoading}
              className="px-4 py-2 rounded-xl text-xs font-semibold bg-slate-800 hover:bg-slate-700 text-slate-300 transition-colors"
            >
              ফিরে যান
            </button>
            <button
              type="submit"
              disabled={isLoading || !reason.trim()}
              className="px-5 py-2 rounded-xl text-xs font-semibold bg-gradient-to-r from-rose-600 to-red-600 hover:from-rose-500 hover:to-red-500 text-white shadow-lg shadow-rose-600/30 disabled:opacity-50 transition-all"
            >
              {isLoading ? 'প্রক্রিয়াকরণ হচ্ছে...' : 'প্রত্যাখ্যান নিশ্চিত করুন'}
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}

export default TransferRejectModal
