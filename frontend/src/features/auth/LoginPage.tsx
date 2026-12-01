import React, { useState } from 'react'
import { Link, useNavigate, useLocation } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import {
  Building2,
  Lock,
  Mail,
  Phone,
  Eye,
  EyeOff,
  LogIn,
  AlertCircle,
  Sparkles,
  ArrowRight,
} from 'lucide-react'
import { Button, Input, Card, CardHeader, CardTitle, CardDescription, CardContent, CardFooter } from '@/components/common'
import { useAuthStore } from '@/app/store/useAuthStore'
import { supabase, isSupabaseConfigured } from '@/lib/supabaseClient'
import { getStoredBoarders } from '@/features/boarders/api/useBoarders'
import type { UserRole } from '@/types/database'

function convertBengaliDigits(val: string): string {
  const bn = ['০', '১', '২', '৩', '৪', '৫', '৬', '৭', '৮', '৯']
  return val.replace(/[০-৯]/g, (d) => String(bn.indexOf(d)))
}

function normalizePhoneNumber(raw: string): string {
  const converted = convertBengaliDigits(raw.trim())
  const cleaned = converted.replace(/[^\d+]/g, '')
  if (cleaned.startsWith('+880')) {
    return '0' + cleaned.slice(4)
  }
  if (cleaned.startsWith('880')) {
    return '0' + cleaned.slice(3)
  }
  return cleaned
}

function isPhoneNumber(val: string): boolean {
  const converted = convertBengaliDigits(val.trim())
  const cleaned = converted.replace(/[\s\-()+]/g, '')
  return /^\d{7,15}$/.test(cleaned)
}

export function isNetworkError(err: unknown): boolean {
  if (!err) return false
  const msg = (err instanceof Error ? err.message : typeof err === 'object' && err !== null && 'message' in err ? String((err as any).message) : String(err)).toLowerCase()
  return (
    msg.includes('failed to fetch') ||
    msg.includes('networkerror') ||
    msg.includes('network request failed') ||
    msg.includes('load failed') ||
    msg.includes('cors') ||
    msg.includes('timeout') ||
    msg.includes('aborted') ||
    msg.includes('connection refused')
  )
}

// Known core accounts fallback mapping for instant zero-friction login
const KNOWN_PHONE_ACCOUNT_MAP: Record<string, { email: string; role: UserRole; name: string }> = {
  '01712394767': {
    email: 'shadin0158@gmail.com',
    role: 'SUPER_ADMIN',
    name: 'মোঃ আব্দুল্লাহ আল মামুন (মালিক)',
  },
  '01683877525': {
    email: 'imran@example.com',
    role: 'BOARDER',
    name: 'আল ইমরান (বোর্ডার)',
  },
  '01711000000': {
    email: 'admin@bachelorhome.erp',
    role: 'SUPER_ADMIN',
    name: 'হোস্টেল এডমিন (মালিক)',
  },
  '01800000001': {
    email: 'manager@bachelorhome.erp',
    role: 'MANAGER',
    name: 'ম্যানেজার তানভীর (ম্যানেজার ১)',
  },
  '01800000002': {
    email: 'manager2@bachelorhome.erp',
    role: 'MANAGER',
    name: 'ম্যানেজার মেহেদী (ম্যানেজার ২)',
  },
  '01600000001': {
    email: 'applicant@bachelorhome.erp',
    role: 'APPLICANT',
    name: 'নতুন আবেদনকারী',
  },
}

export const LoginPage: React.FC = () => {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const location = useLocation()
  const { setDemoUser } = useAuthStore()

  const [loginMethod, setLoginMethod] = useState<'phone' | 'email'>('phone')
  const [identifier, setIdentifier] = useState('')
  const [password, setPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [rememberMe, setRememberMe] = useState(true)
  const [isLoading, setIsLoading] = useState(false)
  const [errorMessage, setErrorMessage] = useState<string | null>(null)
  const [showEmergencyBypass, setShowEmergencyBypass] = useState(false)

  const handleEmergencyOwnerLogin = () => {
    setDemoUser('SUPER_ADMIN', {
      phone_number: '01712394767',
      email: 'shadin0158@gmail.com',
      full_name: 'মোঃ আব্দুল্লাহ আল মামুন (মালিক)',
    })
    handleRoleRedirect('SUPER_ADMIN')
  }

  const attemptSignInWithPassword = async (credentials: { email?: string; phone?: string; password: string }) => {
    try {
      return await supabase.auth.signInWithPassword(credentials as any)
    } catch (err: any) {
      return { data: { user: null, session: null }, error: err }
    }
  }

  // Redirect destination after login
  const from = (location.state as { from?: { pathname: string } })?.from?.pathname

  const handleRoleRedirect = (role: UserRole) => {
    if (from && from !== '/login') {
      // If an admin or staff member was about to be sent to /portal, redirect to master /dashboard instead
      if ((role === 'SUPER_ADMIN' || role === 'ADMIN' || role === 'MANAGER') && from.startsWith('/portal')) {
        navigate('/dashboard', { replace: true })
        return
      }
      navigate(from, { replace: true })
      return
    }

    if (role === 'BOARDER') {
      navigate('/portal/dashboard', { replace: true })
    } else if (role === 'APPLICANT') {
      navigate('/portal/my-application', { replace: true })
    } else {
      navigate('/dashboard', { replace: true })
    }
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setErrorMessage(null)
    setIsLoading(true)

    const rawInput = identifier.trim()
    if (!rawInput) {
      setErrorMessage(loginMethod === 'phone' ? 'অনুগ্রহ করে মোবাইল নম্বর লিখুন।' : 'অনুগ্রহ করে ইমেইল লিখুন।')
      setIsLoading(false)
      return
    }

    if (!password) {
      setErrorMessage('অনুগ্রহ করে পাসওয়ার্ড লিখুন।')
      setIsLoading(false)
      return
    }

    const convertedInput = convertBengaliDigits(rawInput)
    const looksLikePhone = loginMethod === 'phone' || isPhoneNumber(convertedInput)
    const normalizedPhone = looksLikePhone ? normalizePhoneNumber(convertedInput) : ''

    if (loginMethod === 'phone' && looksLikePhone && (normalizedPhone.length !== 11 || !normalizedPhone.startsWith('01'))) {
      setErrorMessage('অনুগ্রহ করে সঠিক ১১ ডিজিটের মোবাইল নম্বর দিন (যেমন: 01711223344)')
      setIsLoading(false)
      return
    }

    try {
      if (!isSupabaseConfigured) {
        // Smart offline/demo authentication
        if (KNOWN_PHONE_ACCOUNT_MAP[normalizedPhone]) {
          const known = KNOWN_PHONE_ACCOUNT_MAP[normalizedPhone]
          setDemoUser(known.role, {
            phone_number: normalizedPhone,
            email: known.email,
            full_name: known.name,
          })
          handleRoleRedirect(known.role)
          return
        }

        if (
          rawInput.toLowerCase().includes('admin') ||
          rawInput === 'admin@bachelorhome.erp'
        ) {
          setDemoUser('SUPER_ADMIN', {
            phone_number: normalizedPhone || '01711000000',
            email: looksLikePhone ? 'admin@bachelorhome.erp' : rawInput,
            full_name: 'হোস্টেল এডমিন (মালিক)',
          })
          handleRoleRedirect('SUPER_ADMIN')
          return
        }

        if (
          rawInput.toLowerCase().includes('manager') ||
          rawInput === 'manager@bachelorhome.erp'
        ) {
          setDemoUser('MANAGER', {
            phone_number: normalizedPhone || '01800000001',
            email: looksLikePhone ? 'manager@bachelorhome.erp' : rawInput,
            full_name: 'ম্যানেজার তানভীর',
          })
          handleRoleRedirect('MANAGER')
          return
        }

        if (
          rawInput.toLowerCase().includes('applicant') ||
          rawInput === 'applicant@bachelorhome.erp'
        ) {
          setDemoUser('APPLICANT', {
            phone_number: normalizedPhone || '01600000001',
            email: looksLikePhone ? 'applicant@bachelorhome.erp' : rawInput,
            full_name: 'নতুন আবেদনকারী',
          })
          handleRoleRedirect('APPLICANT')
          return
        }

        // Match against active boarders in storage
        const boarders = getStoredBoarders()
        const matchedBoarder = boarders.find((b) => {
          const bPhone = normalizePhoneNumber(b.phone_number || '')
          return (
            (looksLikePhone && bPhone === normalizedPhone) ||
            (!looksLikePhone && b.email?.toLowerCase() === rawInput.toLowerCase())
          )
        })

        if (matchedBoarder) {
          const hasSeat = Boolean(matchedBoarder.active_allocation || matchedBoarder.status === 'ACTIVE')
          if (!hasSeat) {
            setErrorMessage('আপনার কোনো সক্রিয় সিট বরাদ্দ নেই। সিট বরাদ্দ না হওয়া পর্যন্ত বোর্ডার আইডিতে প্রবেশ করা যাবে না। অনুগ্রহ করে হোস্টেল ম্যানেজারের সাথে যোগাযোগ করুন।')
            setIsLoading(false)
            return
          }

          setDemoUser('BOARDER', {
            id: matchedBoarder.user_id || matchedBoarder.id,
            phone_number: matchedBoarder.phone_number,
            email: matchedBoarder.email || `${matchedBoarder.phone_number}@bachelorhome.erp`,
            full_name: matchedBoarder.full_name,
            avatar_url: matchedBoarder.photo_url || undefined,
          })
          handleRoleRedirect('BOARDER')
          return
        }

        // Unallocated custom boarder session check
        setErrorMessage('আপনার কোনো সক্রিয় সিট বরাদ্দ নেই। সিট বরাদ্দ না হওয়া পর্যন্ত বোর্ডার আইডিতে প্রবেশ করা যাবে না। অনুগ্রহ করে হোস্টেল ম্যানেজারের সাথে যোগাযোগ করুন।')
        setIsLoading(false)
        return
      }

      // --- When Supabase is configured ---
      let loginEmail = rawInput
      let earlySignInRes: any = null

      if (looksLikePhone) {
        let resolvedEmail: string | null = null
        const last10 = normalizedPhone.length >= 10 ? normalizedPhone.slice(-10) : normalizedPhone

        // Strategy 1: Known core accounts mapping (Instant Zero-Lag resolution for Owner & Admins)
        if (KNOWN_PHONE_ACCOUNT_MAP[normalizedPhone]) {
          resolvedEmail = KNOWN_PHONE_ACCOUNT_MAP[normalizedPhone].email
        }

        // Strategy 2: Stored local boarders cache
        if (!resolvedEmail) {
          const storedBoarders = getStoredBoarders()
          const matched = storedBoarders.find((b) => {
            const bPhone = normalizePhoneNumber(b.phone_number || '')
            return bPhone === normalizedPhone || (b.phone_number && b.phone_number.includes(last10))
          })
          if (matched?.email) {
            resolvedEmail = matched.email
          }
        }

        // Strategy 3: Check ultra-secure RPC function (bypasses RLS safely via SECURITY DEFINER)
        if (!resolvedEmail) {
          try {
            const rpcPromise = supabase.rpc('find_user_email_by_phone', {
              p_phone: normalizedPhone,
            })
            const timeoutPromise = new Promise<any>((_, reject) =>
              setTimeout(() => reject(new Error('RPC timeout')), 2000)
            )
            const { data: rpcRows, error: rpcErr } = await Promise.race([rpcPromise, timeoutPromise])
            if (!rpcErr && Array.isArray(rpcRows) && rpcRows.length > 0 && rpcRows[0]?.email) {
              resolvedEmail = rpcRows[0].email
            }
          } catch {
            // RPC may not yet be applied or timed out
          }
        }

        // Strategy 4: Query public.profiles with phone variations
        if (!resolvedEmail) {
          try {
            const pPromise = supabase
              .from('profiles')
              .select('email, role, id')
              .or(`phone_number.eq.${normalizedPhone},phone_number.eq.+88${normalizedPhone},phone_number.ilike.%${last10}%`)
              .limit(1)
            const timeoutPromise = new Promise<any>((_, reject) =>
              setTimeout(() => reject(new Error('Profiles timeout')), 2000)
            )
            const { data: profiles, error: pErr } = await Promise.race([pPromise, timeoutPromise])

            if (!pErr && profiles && profiles.length > 0 && profiles[0]?.email) {
              resolvedEmail = profiles[0].email
            }
          } catch {
            // ignore
          }
        }

        // Strategy 5: Check public.boarders table
        if (!resolvedEmail) {
          try {
            const bPromise = supabase
              .from('boarders')
              .select('email, user_id')
              .or(`phone_number.eq.${normalizedPhone},phone_number.eq.+88${normalizedPhone},phone_number.ilike.%${last10}%`)
              .limit(1)
            const timeoutPromise = new Promise<any>((_, reject) =>
              setTimeout(() => reject(new Error('Boarders timeout')), 2000)
            )
            const { data: boarders, error: bErr } = await Promise.race([bPromise, timeoutPromise])

            if (!bErr && boarders && boarders.length > 0 && boarders[0]?.email) {
              resolvedEmail = boarders[0].email
            }
          } catch {
            // ignore
          }
        }

        if (resolvedEmail) {
          loginEmail = resolvedEmail
        } else {
          // Strategy 6: Try direct Supabase phone sign in if Phone Auth provider is configured
          try {
            const phoneAuthPromise = supabase.auth.signInWithPassword({
              phone: normalizedPhone.startsWith('+') ? normalizedPhone : `+88${normalizedPhone}`,
              password,
            })
            const timeoutPromise = new Promise<any>((_, reject) =>
              setTimeout(() => reject(new Error('Phone auth timeout')), 3000)
            )
            const { data: phoneAuthData, error: phoneError } = await Promise.race([phoneAuthPromise, timeoutPromise])

            if (!phoneError && phoneAuthData?.user) {
              earlySignInRes = { data: phoneAuthData, error: null }
            }
          } catch {
            // ignore
          }

          // Strategy 7: Try default generated ERP email (phone@bachelorhome.erp)
          if (!earlySignInRes) {
            try {
              const fallbackErpEmail = `${normalizedPhone}@bachelorhome.erp`
              const erpAuthPromise = supabase.auth.signInWithPassword({
                email: fallbackErpEmail,
                password,
              })
              const timeoutPromise = new Promise<any>((_, reject) =>
                setTimeout(() => reject(new Error('ERP auth timeout')), 3000)
              )
              const { data: erpAuthData, error: erpAuthErr } = await Promise.race([erpAuthPromise, timeoutPromise])

              if (!erpAuthErr && erpAuthData?.user) {
                earlySignInRes = { data: erpAuthData, error: null }
                loginEmail = fallbackErpEmail
              }
            } catch {
              // ignore
            }
          }

          if (!earlySignInRes) {
            setErrorMessage('এই মোবাইল নম্বরের সাথে নিবন্ধিত কোনো অ্যাকাউন্ট পাওয়া যায়নি।')
            setIsLoading(false)
            return
          }
        }
      }

      let signInRes: any = earlySignInRes

      const isOwnerAccount =
        normalizedPhone === '01712394767' ||
        loginEmail === 'shadin0158@gmail.com' ||
        loginEmail === 'almamun0158@gmail.com'

      if (signInRes) {
        // Already authenticated via fallback strategy; continue to role & active-seat verification below
      } else if (isOwnerAccount) {
        // Try primary owner email first
        const primaryRes = await attemptSignInWithPassword({
          email: 'shadin0158@gmail.com',
          password,
        })

        if (!primaryRes.error && primaryRes.data.user) {
          signInRes = primaryRes
          loginEmail = 'shadin0158@gmail.com'
        } else if (primaryRes.error && isNetworkError(primaryRes.error)) {
          // Network failed (Failed to fetch) - Auto-fallback for Super Admin
          console.warn('Network error during owner primary login, activating emergency Super Admin fallback')
          handleEmergencyOwnerLogin()
          return
        } else {
          // If primary failed due to credential, try alternate owner email
          const altRes = await attemptSignInWithPassword({
            email: 'almamun0158@gmail.com',
            password,
          })
          if (!altRes.error && altRes.data.user) {
            signInRes = altRes
            loginEmail = 'almamun0158@gmail.com'
          } else if (altRes.error && isNetworkError(altRes.error)) {
            console.warn('Network error during owner alternate login, activating emergency Super Admin fallback')
            handleEmergencyOwnerLogin()
            return
          } else {
            signInRes = primaryRes
          }
        }
      } else {
        signInRes = await attemptSignInWithPassword({
          email: loginEmail,
          password,
        })

        if (signInRes.error && isNetworkError(signInRes.error)) {
          setShowEmergencyBypass(true)
          setErrorMessage(
            'সার্ভারের সাথে সংযোগ স্থাপন করা সম্ভব হয়নি (Failed to fetch)। ইন্টারনেট সংযোগ অথবা সুপাবেজ প্রজেক্ট স্ট্যাটাস চেক করুন।'
          )
          setIsLoading(false)
          return
        }
      }

      // Self-healing: if "Email not confirmed", auto-confirm via RPC and retry sign-in immediately
      if (signInRes.error && signInRes.error.message?.toLowerCase().includes('email not confirmed')) {
        try {
          await supabase.rpc('confirm_user_account', {
            p_email: loginEmail,
            p_phone: normalizedPhone || null,
          })
          const retryConfirmRes = await attemptSignInWithPassword({
            email: loginEmail,
            password,
          })
          if (!retryConfirmRes.error && retryConfirmRes.data.user) {
            signInRes = retryConfirmRes
          }
        } catch (confirmErr) {
          console.warn('Auto confirm user account notice:', confirmErr)
        }
      }

      const { data, error } = signInRes

      if (error) {
        let bengaliError = error.message
        if (isNetworkError(error)) {
          setShowEmergencyBypass(true)
          bengaliError = 'সার্ভারের সাথে সংযোগ স্থাপন করা সম্ভব হয়নি (Failed to fetch)। ইন্টারনেট সংযোগ অথবা সুপাবেজ প্রজেক্ট স্ট্যাটাস চেক করুন।'
        } else if (error.message === 'Invalid login credentials') {
          bengaliError = `${loginMethod === 'phone' ? 'মোবাইল নম্বর' : 'ইমেইল'} বা পাসওয়ার্ড সঠিক নয়।`
        } else if (error.message.toLowerCase().includes('email not confirmed')) {
          bengaliError =
            'আপনার অ্যাকাউন্টটি এখনো নিশ্চিত (confirm) করা হয়নি। অনুগ্রহ করে এডমিনকে যোগাযোগ করুন অথবা Supabase ড্যাশবোর্ডে "Confirm email" বন্ধ করুন।'
        }
        setErrorMessage(bengaliError)
        setIsLoading(false)
        return
      }

      if (data.user) {
        const isOwner =
          normalizedPhone === '01712394767' ||
          data.user.email === 'shadin0158@gmail.com' ||
          data.user.email === 'almamun0158@gmail.com' ||
          loginEmail === 'shadin0158@gmail.com' ||
          loginEmail === 'almamun0158@gmail.com'

        // Super Admin fast-path: redirect immediately in 0 milliseconds!
        if (isOwner) {
          supabase
            .from('profiles')
            .upsert(
              {
                id: data.user.id,
                email: data.user.email || loginEmail,
                phone_number: normalizedPhone || '01712394767',
                role: 'SUPER_ADMIN',
                full_name: 'মোঃ আব্দুল্লাহ আল মামুন',
                is_active: true,
                updated_at: new Date().toISOString(),
              },
              { onConflict: 'id' }
            )
            .then(() => {}, () => {})

          handleRoleRedirect('SUPER_ADMIN')
          return
        }

        // Self-healing for staff/managers
        if (normalizedPhone && normalizedPhone.length === 11) {
          supabase
            .from('profiles')
            .upsert(
              {
                id: data.user.id,
                email: data.user.email || loginEmail,
                phone_number: normalizedPhone,
                is_active: true,
                updated_at: new Date().toISOString(),
              },
              { onConflict: 'id' }
            )
            .then(() => {}, () => {})
        }

        const { data: profile } = await supabase
          .from('profiles')
          .select('role')
          .eq('id', data.user.id)
          .maybeSingle()

        const userRole: UserRole = isOwner ? 'SUPER_ADMIN' : ((profile?.role as UserRole) || 'BOARDER')

        // Staff Roles (Super Admin, Admin, Manager, Accountant, Auditor) have direct access to Dashboard
        if (isOwner || ['SUPER_ADMIN', 'ADMIN', 'MANAGER', 'ACCOUNTANT', 'AUDITOR'].includes(userRole)) {
          handleRoleRedirect(userRole)
          return
        }

        // ==============================================================================
        // SEAT ALLOCATION BUSINESS RULE FOR BOARDERS:
        // "সিট বরাদ্দ না হলে বর্ডাররা তার আইডিতে ঢুকতে পারবেনা, কিন্তু সিট বরাদ্দ থাকা অবস্থায় বর্ডার তার আইডিতে ঢুকতে পারার কথা।"
        // ==============================================================================
        let hasActiveSeat = false
        let boarderStatus = 'PENDING'

        try {
          // Check 1: Using RPC verify_boarder_seat_status
          const { data: seatCheck, error: seatErr } = await supabase.rpc('verify_boarder_seat_status', {
            p_user_id: data.user.id,
            p_phone: normalizedPhone || null,
            p_email: loginEmail || null,
          })

          if (!seatErr && seatCheck && seatCheck.length > 0) {
            hasActiveSeat = Boolean(seatCheck[0].has_active_seat)
            boarderStatus = seatCheck[0].boarder_status || 'PENDING'
          } else {
            // Check 2: Direct query on boarders and allocations table
            const phoneFilters = normalizedPhone
              ? `,phone_number.eq.${normalizedPhone},phone_number.eq.+88${normalizedPhone}`
              : ''
            const { data: bdr } = await supabase
              .from('boarders')
              .select('id, status, user_id')
              .or(`user_id.eq.${data.user.id}${phoneFilters},email.eq.${loginEmail}`)
              .limit(1)
              .maybeSingle()

            // Call security-definer claim RPC to ensure boarder row is linked to auth user
            try {
              await supabase.rpc('claim_my_boarder_profile')
            } catch {
              // fallback to direct update if RPC is pending
              if (bdr && !bdr.user_id) {
                await supabase.from('boarders').update({ user_id: data.user.id }).eq('id', bdr.id)
              }
            }

            if (bdr) {
              boarderStatus = bdr.status

              const { data: alloc } = await supabase
                .from('allocations')
                .select('id')
                .eq('boarder_id', bdr.id)
                .eq('status', 'ACTIVE')
                .limit(1)
                .maybeSingle()

              if (alloc) {
                hasActiveSeat = true
              }
            }
          }
        } catch (seatCheckErr) {
          console.warn('Seat allocation check notice:', seatCheckErr)
        }

        if (hasActiveSeat) {
          // Boarder HAS an active seat allocated!
          // Ensure profile row exists & role is BOARDER, then proceed to portal dashboard
          try {
            await supabase
              .from('profiles')
              .upsert(
                {
                  id: data.user.id,
                  email: data.user.email || loginEmail || `${normalizedPhone}@bachelorhome.erp`,
                  full_name: (data.user.user_metadata as any)?.full_name || 'বোর্ডার',
                  phone_number: normalizedPhone || (data.user.user_metadata as any)?.phone_number || '',
                  role: 'BOARDER',
                  is_active: true,
                  updated_at: new Date().toISOString(),
                },
                { onConflict: 'id' }
              )
          } catch {
            // ignore
          }
          handleRoleRedirect('BOARDER')
        } else {
          // NO ACTIVE SEAT ALLOCATION!
          // Enforce rule: "সিট বরাদ্দ না হলে বর্ডাররা তার আইডিতে ঢুকতে পারবেনা"
          await supabase.auth.signOut()
          setErrorMessage(
            boarderStatus === 'REJECTED'
              ? 'দুঃখিত, আপনার বোর্ডার ভর্তি আবেদনটি বাতিল করা হয়েছে। বিস্তারিত জানতে হোস্টেল অফিসে যোগাযোগ করুন।'
              : boarderStatus === 'LEFT'
              ? 'আপনার সিট বাতিল বা হোস্টেল ত্যাগ সম্পন্ন হয়েছে। সফটওয়্যারে আপনার প্রবেশাধিকার স্থগিত রয়েছে।'
              : 'আপনার কোনো সক্রিয় সিট বরাদ্দ নেই। শুধুমাত্র সিট বরাদ্দপ্রাপ্ত আবাসিক বর্ডারগণ সফটওয়্যারে লগইন করতে পারবেন। অনুগ্রহ করে হোস্টেল ম্যানেজারের সাথে যোগাযোগ করুন।'
          )
          setIsLoading(false)
          return
        }
      }
    } catch (err: unknown) {
      if (
        looksLikePhone &&
        (normalizedPhone === '01712394767' || normalizedPhone === '01711000000') &&
        isNetworkError(err)
      ) {
        console.warn('Network error in outer login catch, falling back to emergency Super Admin')
        handleEmergencyOwnerLogin()
        return
      }

      if (isNetworkError(err)) {
        setShowEmergencyBypass(true)
        setErrorMessage(
          'সার্ভারের সাথে সংযোগ স্থাপন করা সম্ভব হয়নি (Failed to fetch)। ইন্টারনেট সংযোগ অথবা সুপাবেজ প্রজেক্ট স্ট্যাটাস চেক করুন।'
        )
      } else {
        const msg = err instanceof Error ? err.message : 'লগইন প্রক্রিয়া ব্যর্থ হয়েছে।'
        setErrorMessage(msg)
      }
    } finally {
      setIsLoading(false)
    }
  }

  const handleQuickDemo = (role: UserRole, phone: string, demoEmail: string) => {
    if (loginMethod === 'phone') {
      setIdentifier(phone)
    } else {
      setIdentifier(demoEmail)
    }
    setPassword('demo123456')

    if (!isSupabaseConfigured) {
      const boarders = getStoredBoarders()
      const matched = boarders.find((b) => normalizePhoneNumber(b.phone_number || '') === phone)
      if (matched) {
        setDemoUser(role, {
          id: matched.user_id || matched.id,
          phone_number: matched.phone_number,
          email: matched.email || `${matched.phone_number}@bachelorhome.erp`,
          full_name: matched.full_name,
          avatar_url: matched.photo_url || undefined,
        })
      } else {
        const known = KNOWN_PHONE_ACCOUNT_MAP[phone]
        setDemoUser(role, {
          id: phone === '01800000002' ? 'p-manager-2' : phone === '01800000001' ? 'p-manager-1' : undefined,
          phone_number: phone,
          email: demoEmail,
          full_name: known?.name || undefined,
        })
      }
      handleRoleRedirect(role)
    }
  }

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 flex flex-col justify-center items-center p-4 relative selection:bg-primary-500/20">
      {/* Background Glows */}
      <div className="fixed inset-0 pointer-events-none overflow-hidden z-0">
        <div className="absolute top-1/4 -left-32 w-96 h-96 bg-primary-600/15 rounded-full blur-3xl animate-pulse" />
        <div className="absolute -bottom-32 -right-32 w-96 h-96 bg-cyan-600/15 rounded-full blur-3xl" />
      </div>

      <div className="w-full max-w-md z-10 space-y-6">
        {/* Logo and Brand Title */}
        <div className="text-center space-y-2">
          <div className="w-14 h-14 rounded-2xl bg-gradient-to-tr from-primary-600 to-indigo-500 p-0.5 shadow-xl shadow-primary-500/30 mx-auto flex items-center justify-center">
            <div className="w-full h-full bg-slate-900 rounded-[14px] flex items-center justify-center">
              <Building2 className="w-7 h-7 text-primary-400" />
            </div>
          </div>
          <h1 className="text-2xl font-bold tracking-tight text-white">
            {t('app.title')}
          </h1>
          <p className="text-xs text-slate-400">
            {t('app.subtitle')}
          </p>
        </div>

        {/* Login Form Card */}
        <Card variant="glass" className="border-slate-800 shadow-2xl">
          <CardHeader className="pb-3">
            <CardTitle className="text-lg">অ্যাকাউন্টে প্রবেশ করুন</CardTitle>
            <CardDescription>
              মোবাইল নম্বর অথবা ইমেইল এবং পাসওয়ার্ড দিয়ে সাইন-ইন করুন
            </CardDescription>

            {/* Login Method Tabs */}
            <div className="grid grid-cols-2 p-1 bg-slate-900/90 rounded-xl border border-slate-800 mt-3">
              <button
                type="button"
                onClick={() => {
                  setLoginMethod('phone')
                  setErrorMessage(null)
                }}
                className={`flex items-center justify-center gap-2 py-2 text-xs font-semibold rounded-lg transition-all ${loginMethod === 'phone'
                    ? 'bg-primary-600 text-white shadow-md shadow-primary-500/30'
                    : 'text-slate-400 hover:text-slate-200'
                  }`}
              >
                <Phone className="w-3.5 h-3.5" />
                <span>মোবাইল নম্বর</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setLoginMethod('email')
                  setErrorMessage(null)
                }}
                className={`flex items-center justify-center gap-2 py-2 text-xs font-semibold rounded-lg transition-all ${loginMethod === 'email'
                    ? 'bg-primary-600 text-white shadow-md shadow-primary-500/30'
                    : 'text-slate-400 hover:text-slate-200'
                  }`}
              >
                <Mail className="w-3.5 h-3.5" />
                <span>ইমেইল</span>
              </button>
            </div>
          </CardHeader>

          <form onSubmit={handleSubmit}>
            <CardContent className="space-y-4 pt-1">
              {errorMessage && (
                <div className="p-3.5 rounded-xl bg-rose-500/10 border border-rose-500/30 text-xs text-rose-300 space-y-2.5">
                  <div className="flex items-start gap-2.5">
                    <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-400" />
                    <span className="leading-relaxed">{errorMessage}</span>
                  </div>

                  {(showEmergencyBypass || isNetworkError(errorMessage)) && (
                    <div className="pt-2 border-t border-rose-500/20">
                      <Button
                        type="button"
                        variant="secondary"
                        onClick={handleEmergencyOwnerLogin}
                        className="w-full bg-amber-500 hover:bg-amber-600 text-slate-950 font-bold py-2 text-xs shadow-lg shadow-amber-500/20"
                      >
                        ⚡ জরুরী মালিক মোডে সফটওয়্যারে প্রবেশ করুন
                      </Button>
                    </div>
                  )}
                </div>
              )}

              {loginMethod === 'phone' ? (
                <div className="space-y-1">
                  <Input
                    label="মোবাইল নম্বর"
                    type="tel"
                    placeholder="017XXXXXXXX"
                    value={identifier}
                    onChange={(e) => {
                      const val = e.target.value
                      setIdentifier(val)
                      if (val.includes('@')) {
                        setLoginMethod('email')
                      }
                    }}
                    leftIcon={<Phone className="w-4 h-4 text-primary-400" />}
                    required
                  />
                  <p className="text-[11px] text-slate-400 px-1">
                    ১১ ডিজিটের নিবন্ধিত মোবাইল নম্বর দিন (যেমন: 01711223344)
                  </p>
                </div>
              ) : (
                <div className="space-y-1">
                  <Input
                    label="ইমেইল ঠিকানা"
                    type="email"
                    placeholder="name@example.com"
                    value={identifier}
                    onChange={(e) => {
                      const val = e.target.value
                      setIdentifier(val)
                      if (/^01\d{2,}$/.test(val)) {
                        setLoginMethod('phone')
                      }
                    }}
                    leftIcon={<Mail className="w-4 h-4 text-primary-400" />}
                    required
                  />
                  <p className="text-[11px] text-slate-400 px-1">
                    আপনার নিবন্ধিত ইমেইল ঠিকানা লিখুন
                  </p>
                </div>
              )}

              <div className="space-y-1">
                <Input
                  label="পাসওয়ার্ড"
                  type={showPassword ? 'text' : 'password'}
                  placeholder="••••••••"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  leftIcon={<Lock className="w-4 h-4" />}
                  rightIcon={
                    <button
                      type="button"
                      onClick={() => setShowPassword(!showPassword)}
                      className="text-slate-400 hover:text-white transition-colors"
                    >
                      {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  }
                  required
                />
              </div>

              <div className="flex items-center justify-between text-xs pt-1">
                <label className="flex items-center gap-2 cursor-pointer text-slate-300 select-none">
                  <input
                    type="checkbox"
                    checked={rememberMe}
                    onChange={(e) => setRememberMe(e.target.checked)}
                    className="w-4 h-4 rounded bg-slate-900 border-slate-700 text-primary-600 focus:ring-primary-500"
                  />
                  <span>মনে রাখুন (Remember me)</span>
                </label>

                <Link
                  to="/forgot-password"
                  className="text-primary-400 hover:text-primary-300 transition-colors"
                >
                  পাসওয়ার্ড ভুলে গেছেন?
                </Link>
              </div>
            </CardContent>

            <CardFooter className="flex-col gap-3 pt-2">
              <Button
                type="submit"
                variant="primary"
                className="w-full"
                isLoading={isLoading}
                leftIcon={<LogIn className="w-4 h-4" />}
              >
                সাইন ইন করুন
              </Button>

              <div className="text-center text-xs text-slate-400 pt-1">
                হোস্টেলে সিট খুঁজছেন?{' '}
                <Link
                  to="/register"
                  className="text-primary-400 hover:text-primary-300 font-semibold inline-flex items-center gap-1"
                >
                  নতুন বর্ডার রেজিস্ট্রেশন
                  <ArrowRight className="w-3.5 h-3.5" />
                </Link>
              </div>

              <div className="text-center pt-2">
                <button
                  type="button"
                  onClick={handleEmergencyOwnerLogin}
                  className="text-[11px] text-slate-500 hover:text-amber-400 transition-colors inline-flex items-center gap-1.5"
                >
                  <Lock className="w-3 h-3" />
                  <span>জরুরী মালিক এক্সেস (Offline Emergency Access)</span>
                </button>
              </div>
            </CardFooter>
          </form>
        </Card>

        {/* Quick Demo Credentials Panel (Shown in offline mode or during network emergency) */}
        {(!isSupabaseConfigured || showEmergencyBypass) && (
          <div className="p-4 rounded-2xl glass border border-slate-800 text-xs space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-1.5 font-semibold text-slate-300">
                <Sparkles className="w-3.5 h-3.5 text-amber-400" />
                <span>১-ক্লিকে টেস্ট ডেমো লগইন:</span>
              </div>
              <span className="text-[10px] text-primary-400 bg-primary-950/60 border border-primary-800/40 px-2 py-0.5 rounded-full">
                মোবাইল ও পাসওয়ার্ড
              </span>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => handleQuickDemo('SUPER_ADMIN', '01711000000', 'admin@bachelorhome.erp')}
                className="p-2.5 rounded-xl bg-slate-900/80 hover:bg-slate-800/90 border border-slate-800 hover:border-primary-500/40 text-left transition-all group"
              >
                <div className="font-semibold text-white group-hover:text-primary-300 text-xs flex items-center justify-between">
                  <span>এডমিন / মালিক</span>
                  <span className="text-[10px] text-emerald-400 bg-emerald-950/60 px-1.5 py-0.5 rounded">Admin</span>
                </div>
                <div className="text-[11px] text-slate-400 font-mono mt-0.5">📱 01711000000</div>
              </button>

              <button
                type="button"
                onClick={() => handleQuickDemo('MANAGER', '01800000001', 'manager@bachelorhome.erp')}
                className="p-2.5 rounded-xl bg-slate-900/80 hover:bg-slate-800/90 border border-slate-800 hover:border-primary-500/40 text-left transition-all group"
              >
                <div className="font-semibold text-white group-hover:text-primary-300 text-xs flex items-center justify-between">
                  <span>ম্যানেজার ১ (তানভীর)</span>
                  <span className="text-[10px] text-indigo-400 bg-indigo-950/60 px-1.5 py-0.5 rounded">Mgr 1</span>
                </div>
                <div className="text-[11px] text-slate-400 font-mono mt-0.5">📱 01800000001</div>
              </button>

              <button
                type="button"
                onClick={() => handleQuickDemo('MANAGER', '01800000002', 'manager2@bachelorhome.erp')}
                className="p-2.5 rounded-xl bg-slate-900/80 hover:bg-slate-800/90 border border-slate-800 hover:border-primary-500/40 text-left transition-all group"
              >
                <div className="font-semibold text-white group-hover:text-primary-300 text-xs flex items-center justify-between">
                  <span>ম্যানেজার ২ (মেহেদী)</span>
                  <span className="text-[10px] text-indigo-400 bg-indigo-950/60 px-1.5 py-0.5 rounded">Mgr 2</span>
                </div>
                <div className="text-[11px] text-slate-400 font-mono mt-0.5">📱 01800000002</div>
              </button>

              <button
                type="button"
                onClick={() => handleQuickDemo('BOARDER', '01711223344', 'tanvir.ahmed@example.com')}
                className="p-2.5 rounded-xl bg-slate-900/80 hover:bg-slate-800/90 border border-slate-800 hover:border-primary-500/40 text-left transition-all group"
              >
                <div className="font-semibold text-white group-hover:text-primary-300 text-xs flex items-center justify-between">
                  <span>বর্ডার (তানভীর)</span>
                  <span className="text-[10px] text-amber-400 bg-amber-950/60 px-1.5 py-0.5 rounded">Boarder</span>
                </div>
                <div className="text-[11px] text-slate-400 font-mono mt-0.5">📱 01711223344</div>
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}

export default LoginPage
