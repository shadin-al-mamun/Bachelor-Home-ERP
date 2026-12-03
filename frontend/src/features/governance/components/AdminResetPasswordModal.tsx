import React, { useEffect, useState } from 'react'
import {
  X,
  KeyRound,
  Eye,
  EyeOff,
  Sparkles,
  CheckCircle2,
  Copy,
  Check,
  AlertCircle,
  ShieldCheck,
  Phone,
  Mail,
} from 'lucide-react'
import { useAdminResetUserPassword } from '../api/useUserManagement'

export interface ResetPasswordTarget {
  userId?: string | null
  fullName: string
  email?: string | null
  phoneNumber?: string | null
  subtitle?: string | null
}

interface AdminResetPasswordModalProps {
  isOpen: boolean
  onClose: () => void
  target: ResetPasswordTarget | null
}

export function generateReadablePassword(): string {
  const chars = 'abcdefghjkmnpqrstuvwxyz23456789'
  let rand = ''
  for (let i = 0; i < 4; i++) {
    rand += chars.charAt(Math.floor(Math.random() * chars.length))
  }
  return `Bhr@${rand}26`
}

export const AdminResetPasswordModal: React.FC<AdminResetPasswordModalProps> = ({
  isOpen,
  onClose,
  target,
}) => {
  const resetMutation = useAdminResetUserPassword()

  const [newPassword, setNewPassword] = useState('')
  const [showPassword, setShowPassword] = useState(true)
  const [errorMessage, setErrorMessage] = useState<string | null>(null)
  const [resetResult, setResetResult] = useState<{
    fullName: string
    loginPhone: string | null
    loginEmail: string | null
    password: string
  } | null>(null)
  const [copied, setCopied] = useState(false)

  useEffect(() => {
    if (isOpen) {
      setNewPassword(generateReadablePassword())
      setShowPassword(true)
      setErrorMessage(null)
      setResetResult(null)
      setCopied(false)
    }
  }, [isOpen, target?.userId, target?.email, target?.phoneNumber])

  if (!isOpen || !target) return null

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setErrorMessage(null)

    const cleanPassword = newPassword.trim()
    if (cleanPassword.length < 6) {
      setErrorMessage('নতুন পাসওয়ার্ড কমপক্ষে ৬ অক্ষরের হতে হবে।')
      return
    }

    try {
      const res = await resetMutation.mutateAsync({
        userId: target.userId,
        email: target.email,
        phoneNumber: target.phoneNumber,
        newPassword: cleanPassword,
      })

      setResetResult({
        fullName: target.fullName,
        loginPhone: target.phoneNumber || null,
        loginEmail: res.email || target.email || null,
        password: cleanPassword,
      })
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'পাসওয়ার্ড পরিবর্তন করা যায়নি।'
      setErrorMessage(msg)
    }
  }

  const handleCopyCredentials = async () => {
    if (!resetResult) return
    const lines = [
      `হ্যালো ${resetResult.fullName},`,
      `আপনার Bachelor Home ERP লগইন পাসওয়ার্ড রিসেট করা হয়েছে:`,
      `ওয়েবসাইট: https://bachelorhomebd.com/login`,
      resetResult.loginPhone ? `মোবাইল: ${resetResult.loginPhone}` : null,
      resetResult.loginEmail ? `ইমেইল: ${resetResult.loginEmail}` : null,
      `নতুন পাসওয়ার্ড: ${resetResult.password}`,
      `লগইন করার পর চাইলে প্রোফাইল থেকে পাসওয়ার্ড পরিবর্তন করতে পারবেন।`,
    ]
      .filter(Boolean)
      .join('\n')

    try {
      await navigator.clipboard.writeText(lines)
      setCopied(true)
      setTimeout(() => setCopied(false), 3000)
    } catch {
      // Clipboard may be blocked in non-HTTPS environments
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/70 backdrop-blur-sm animate-in fade-in duration-200">
      <div className="w-full max-w-md bg-slate-950 border border-slate-800 rounded-2xl shadow-2xl overflow-hidden animate-in zoom-in-95 duration-200">
        {/* Header */}
        <div className="flex items-center justify-between p-4 border-b border-slate-800 bg-slate-900/60">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-amber-500/15 border border-amber-500/30 flex items-center justify-center">
              <KeyRound className="w-4 h-4 text-amber-400" />
            </div>
            <div>
              <h3 className="text-sm font-bold text-white">সুপার অ্যাডমিন পাসওয়ার্ড রিসেট</h3>
              <p className="text-[11px] text-slate-400">নতুন পাসওয়ার্ড সেট করে সদস্যকে জানিয়ে দিন</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-4">
          {/* Target Info Box */}
          <div className="p-3 rounded-xl bg-slate-900/80 border border-slate-800 space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-sm font-bold text-white">{target.fullName}</span>
              {target.subtitle && (
                <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-indigo-500/15 text-indigo-300 border border-indigo-500/30">
                  {target.subtitle}
                </span>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-400">
              {target.phoneNumber && (
                <span className="inline-flex items-center gap-1 font-mono">
                  <Phone className="w-3 h-3 text-slate-500" />
                  {target.phoneNumber}
                </span>
              )}
              {target.email && (
                <span className="inline-flex items-center gap-1">
                  <Mail className="w-3 h-3 text-slate-500" />
                  {target.email}
                </span>
              )}
            </div>
          </div>

          {resetResult ? (
            /* Success View */
            <div className="space-y-4">
              <div className="p-4 rounded-xl bg-emerald-500/10 border border-emerald-500/30 space-y-3">
                <div className="flex items-center gap-2 text-emerald-300 font-bold text-sm">
                  <CheckCircle2 className="w-5 h-5 text-emerald-400 shrink-0" />
                  <span>নতুন পাসওয়ার্ড সফলভাবে সেট হয়েছে!</span>
                </div>
                <div className="p-3 rounded-lg bg-slate-950/80 border border-slate-800 space-y-1.5 text-xs">
                  {resetResult.loginPhone && (
                    <div className="flex justify-between gap-2">
                      <span className="text-slate-400">লগইন মোবাইল:</span>
                      <span className="font-mono text-white font-semibold">{resetResult.loginPhone}</span>
                    </div>
                  )}
                  {resetResult.loginEmail && (
                    <div className="flex justify-between gap-2">
                      <span className="text-slate-400">লগইন ইমেইল:</span>
                      <span className="font-mono text-slate-200 truncate">{resetResult.loginEmail}</span>
                    </div>
                  )}
                  <div className="flex justify-between gap-2 pt-1 border-t border-slate-800">
                    <span className="text-slate-400">নতুন পাসওয়ার্ড:</span>
                    <span className="font-mono text-amber-300 font-bold text-sm select-all">
                      {resetResult.password}
                    </span>
                  </div>
                </div>
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={handleCopyCredentials}
                  className="flex-1 px-4 py-2.5 rounded-xl text-xs font-bold bg-emerald-600 hover:bg-emerald-500 text-white shadow-lg shadow-emerald-600/20 flex items-center justify-center gap-2 transition-colors cursor-pointer"
                >
                  {copied ? (
                    <>
                      <Check className="w-4 h-4" />
                      <span>কপি হয়েছে!</span>
                    </>
                  ) : (
                    <>
                      <Copy className="w-4 h-4" />
                      <span>WhatsApp-এর জন্য কপি করুন</span>
                    </>
                  )}
                </button>
                <button
                  type="button"
                  onClick={onClose}
                  className="px-4 py-2.5 rounded-xl text-xs font-semibold bg-slate-800 hover:bg-slate-700 text-slate-200 transition-colors cursor-pointer"
                >
                  বন্ধ করুন
                </button>
              </div>
            </div>
          ) : (
            /* Form View */
            <form onSubmit={handleSubmit} className="space-y-4">
              {errorMessage && (
                <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-xs text-rose-300 flex items-start gap-2">
                  <AlertCircle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
                  <span>{errorMessage}</span>
                </div>
              )}

              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <label className="text-xs font-semibold text-slate-300">
                    নতুন পাসওয়ার্ড (কমপক্ষে ৬ অক্ষর) *
                  </label>
                  <button
                    type="button"
                    onClick={() => setNewPassword(generateReadablePassword())}
                    className="text-[11px] font-semibold text-amber-400 hover:text-amber-300 inline-flex items-center gap-1 cursor-pointer"
                  >
                    <Sparkles className="w-3 h-3" />
                    <span>অটো তৈরি করুন</span>
                  </button>
                </div>
                <div className="relative">
                  <input
                    type={showPassword ? 'text' : 'password'}
                    required
                    minLength={6}
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    placeholder="নতুন পাসওয়ার্ড লিখুন..."
                    className="w-full px-3 py-2.5 pr-10 bg-slate-900 border border-slate-700 rounded-xl text-white text-sm font-mono focus:outline-none focus:border-amber-500"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((prev) => !prev)}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-white"
                    title={showPassword ? 'পাসওয়ার্ড লুকান' : 'পাসওয়ার্ড দেখুন'}
                  >
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              <div className="p-3 rounded-xl bg-indigo-500/10 border border-indigo-500/20 text-[11px] text-slate-300 flex items-start gap-2">
                <ShieldCheck className="w-4 h-4 text-indigo-400 shrink-0 mt-0.5" />
                <span>
                  নিরাপত্তার কারণে পুরনো পাসওয়ার্ড দেখা যায় না। এখানে সেট করা নতুন পাসওয়ার্ড দিয়ে বর্ডার/সদস্য সাথে সাথে লগইন করতে পারবেন।
                </span>
              </div>

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-800">
                <button
                  type="button"
                  onClick={onClose}
                  disabled={resetMutation.isPending}
                  className="px-4 py-2 text-xs font-semibold text-slate-300 hover:text-white bg-slate-800 hover:bg-slate-700 rounded-xl transition-colors cursor-pointer"
                >
                  বাতিল
                </button>
                <button
                  type="submit"
                  disabled={resetMutation.isPending}
                  className="px-5 py-2 text-xs font-bold text-slate-950 bg-amber-400 hover:bg-amber-300 rounded-xl shadow-lg shadow-amber-500/20 flex items-center gap-1.5 transition-all disabled:opacity-50 cursor-pointer"
                >
                  {resetMutation.isPending ? (
                    <>
                      <div className="w-3.5 h-3.5 border-2 border-slate-900/30 border-t-slate-950 rounded-full animate-spin" />
                      <span>সেট হচ্ছে...</span>
                    </>
                  ) : (
                    <>
                      <KeyRound className="w-3.5 h-3.5" />
                      <span>পাসওয়ার্ড সেট করুন</span>
                    </>
                  )}
                </button>
              </div>
            </form>
          )}
        </div>
      </div>
    </div>
  )
}

export default AdminResetPasswordModal
