import React, { useState, useMemo } from 'react'
import {
  Wallet,
  Building2,
  ShieldCheck,
  Plus,
  ArrowRightLeft,
  RotateCw,
  Search,
  CreditCard,
  Edit3,
  AlertCircle,
  Sparkles,
  UserCheck,
  ArrowUpFromLine,
  Trash2,
} from 'lucide-react'
import {
  useFinancialAccounts,
  getVisibleFinancialAccounts,
  isNonCashAccountReceipt,
} from '@/features/billing/api/useReceipts'
import {
  useUpdateFinancialAccountMutation,
  useIncomes,
  useAccountTransfers,
  useAccountWithdrawals,
  useVoidWithdrawalMutation,
} from './api/useFinance'
import { useExpenses } from '@/features/expenses/api/useExpenses'
import { useReceipts } from '@/features/billing/api/useReceipts'
import { useAuthStore } from '@/app/store/useAuthStore'
import { useUsersList } from '@/features/governance/api/useUserManagement'
import { CreateFinancialAccountModal } from './components/CreateFinancialAccountModal'
import { AddWithdrawalModal } from './components/AddWithdrawalModal'
import { formatCurrencyBn, formatDateBn } from '@/utils/date'
import { computeSingleAccountLiveBalance } from './utils/accountBalance'
import type { FinancialAccount } from '@/types/database'
import { Link } from 'react-router-dom'
import { Modal } from '@/components/common/Modal'
import { Button } from '@/components/common/Button'
import { TablePagination, paginateItems } from '@/components/common/TablePagination'

export interface LedgerEntry {
  id: string
  date: string
  accountId: string
  accountName: string
  type: 'OPENING' | 'RECEIPT' | 'INCOME' | 'EXPENSE' | 'TRANSFER_IN' | 'TRANSFER_OUT' | 'WITHDRAWAL'
  typeLabel: string
  referenceNo: string
  description: string
  actorLabel?: string
  actorName?: string
  credit: number // Inflow
  debit: number  // Outflow
  runningBalance: number
}

export interface ComputeLedgerParams {
  rawEntries: LedgerEntry[]
  selectedAccountId: string
  dateFilter: 'ALL' | 'THIS_MONTH' | 'LAST_MONTH'
  searchQuery?: string
  currentMonthPrefix?: string
}

/**
 * Pure helper function to compute account-scoped running balances.
 * When a specific account is selected, running balances are strictly computed
 * from that account's own opening balance and inflows/outflows, guaranteeing
 * that the latest ledger running balance perfectly matches the account's live balance.
 */
export function computeAccountLedger({
  rawEntries,
  selectedAccountId,
  dateFilter,
  searchQuery = '',
  currentMonthPrefix = new Date().toISOString().slice(0, 7),
}: ComputeLedgerParams): LedgerEntry[] {
  // 1. Isolate account entries if a specific account is chosen
  let scopedList = rawEntries
  if (selectedAccountId !== 'ALL') {
    scopedList = scopedList.filter((item) => item.accountId === selectedAccountId)
  }

  // 2. Sort chronologically (oldest to newest) to accurately compute running balances
  scopedList = [...scopedList].sort(
    (a, b) => new Date(a.date).getTime() - new Date(b.date).getTime()
  )

  // 3. Compute running balance for this specific scope
  let running = 0
  const calculated = scopedList.map((entry) => {
    running += entry.credit - entry.debit
    return {
      ...entry,
      runningBalance: running,
    }
  })

  // 4. Reverse to show newest transactions first
  let result = [...calculated].reverse()

  // 5. Apply Date Range Filter (display range)
  if (dateFilter === 'THIS_MONTH') {
    result = result.filter((item) => item.date.startsWith(currentMonthPrefix))
  }

  // 6. Apply Search Query Filter
  if (searchQuery && searchQuery.trim()) {
    const q = searchQuery.toLowerCase().trim()
    result = result.filter(
      (item) =>
        item.referenceNo.toLowerCase().includes(q) ||
        item.description.toLowerCase().includes(q) ||
        item.accountName.toLowerCase().includes(q) ||
        (item.actorName || '').toLowerCase().includes(q)
    )
  }

  return result
}

export const FinancialAccountsPage: React.FC = () => {
  const { profile: currentUser } = useAuthStore()
  const isAdmin = currentUser?.role === 'SUPER_ADMIN' || currentUser?.role === 'ADMIN'
  const isManager = currentUser?.role === 'MANAGER'

  const { data: accounts = [], refetch: refetchAccounts } = useFinancialAccounts()
  // Filter accounts visible to the current user (Managers ONLY see their assigned account)
  const visibleAccounts = useMemo(() => {
    return getVisibleFinancialAccounts(accounts, currentUser)
  }, [accounts, currentUser])

  const visibleAccountIds = useMemo(() => {
    return new Set(visibleAccounts.map((a) => a.id))
  }, [visibleAccounts])

  const visibleAccountIdList = useMemo(() => {
    return visibleAccounts.map((a) => a.id)
  }, [visibleAccounts])

  const { data: receipts = [] } = useReceipts({
    status: 'VALID',
    assignedAccountIds: isManager ? visibleAccountIdList : undefined,
  })
  const { data: expenses = [] } = useExpenses({
    status: 'ALL',
    assignedAccountIds: isManager ? visibleAccountIdList : undefined,
  })
  const { data: incomes = [] } = useIncomes()
  const { data: transfers = [] } = useAccountTransfers()
  const { data: withdrawals = [] } = useAccountWithdrawals()
  const voidWithdrawalMutation = useVoidWithdrawalMutation()
  const { data: usersList = [] } = useUsersList()

  const managerUsers = useMemo(() => {
    return usersList.filter((u) => u.role === 'MANAGER' || u.role === 'ADMIN')
  }, [usersList])

  const userNameMap = useMemo(() => {
    const map = new Map<string, string>()
    usersList.forEach((u) => {
      if (u.id && u.full_name) map.set(u.id, u.full_name)
    })
    if (currentUser?.id && currentUser?.full_name) {
      map.set(currentUser.id, currentUser.full_name)
    }
    return map
  }, [usersList, currentUser])

  const updateAccountMutation = useUpdateFinancialAccountMutation()

  // Selected Account for Ledger Filter
  const [selectedAccountId, setSelectedAccountId] = useState<string>('ALL')
  const [dateFilter, setDateFilter] = useState<'ALL' | 'THIS_MONTH' | 'LAST_MONTH'>('ALL')
  const [searchQuery, setSearchQuery] = useState('')
  const [currentPage, setCurrentPage] = useState(1)
  const [pageSize, setPageSize] = useState(10)

  const selectedAccount = useMemo(() => {
    return visibleAccounts.find((a) => a.id === selectedAccountId) || null
  }, [visibleAccounts, selectedAccountId])

  // Modals
  const [isCreateAccountOpen, setIsCreateAccountOpen] = useState(false)
  const [isWithdrawModalOpen, setIsWithdrawModalOpen] = useState(false)
  const [editingAccount, setEditingAccount] = useState<FinancialAccount | null>(null)
  const [openingBalanceAccount, setOpeningBalanceAccount] = useState<FinancialAccount | null>(null)
  const [newOpeningBalance, setNewOpeningBalance] = useState<string>('')
  const [openingDate, setOpeningDate] = useState<string>(new Date().toISOString().slice(0, 10))
  const [openingSource, setOpeningSource] = useState<string>('')
  const [modalError, setModalError] = useState<string | null>(null)

  // Assign or reassign designated manager for an account
  const handleAssignManager = async (accountId: string, newManagerId: string) => {
    try {
      await updateAccountMutation.mutateAsync({
        id: accountId,
        assigned_manager_id: newManagerId ? newManagerId : null,
      })
    } catch (err: any) {
      alert(err.message || 'ম্যানেজার নির্ধারণ করতে ব্যর্থ হয়েছে।')
    }
  }

  const handleOpenEditAccount = (acc: FinancialAccount) => {
    setEditingAccount(acc)
    setIsCreateAccountOpen(true)
  }

  // Open Opening Balance Modal
  const handleOpenOpeningBalance = (acc: FinancialAccount) => {
    setOpeningBalanceAccount(acc)
    setNewOpeningBalance(String(acc.opening_balance || acc.current_balance || 0))
    setOpeningDate(acc.opening_balance_date || new Date().toISOString().slice(0, 10))
    setOpeningSource(acc.opening_balance_source || '')
    setModalError(null)
  }

  // Save Opening Balance
  const handleSaveOpeningBalance = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!openingBalanceAccount) return
    setModalError(null)

    const parsed = parseFloat(newOpeningBalance) || 0
    if (parsed < 0) {
      setModalError('প্রারম্ভিক ব্যালেন্স ঋণাত্মক হতে পারবে না।')
      return
    }

    const oldOpening = Number(openingBalanceAccount.opening_balance) || 0
    const oldCurrent = Number(openingBalanceAccount.current_balance) || 0
    const diff = parsed - oldOpening
    const newCurrent = oldCurrent === 0 && oldOpening === 0 ? parsed : Math.max(0, oldCurrent + diff)

    try {
      await updateAccountMutation.mutateAsync({
        id: openingBalanceAccount.id,
        opening_balance: parsed,
        current_balance: newCurrent,
        opening_balance_date: openingDate,
        opening_balance_source: openingSource.trim() || undefined,
      })
      setOpeningBalanceAccount(null)
    } catch (err: any) {
      setModalError(err.message || 'ব্যালেন্স আপডেট করতে ব্যর্থ হয়েছে।')
    }
  }

  // Build Comprehensive Running Ledger Entries (Scoped to visible accounts)
  const rawLedgerEntries = useMemo(() => {
    const list: LedgerEntry[] = []
    const resolveActor = (userId?: string | null, hydratedName?: string | null, defaultFallback = 'ম্যানেজার') => {
      if (userId && userNameMap.has(userId)) return userNameMap.get(userId)!
      if (hydratedName && hydratedName.trim() !== '' && hydratedName !== 'ম্যানেজার') return hydratedName
      return hydratedName || defaultFallback
    }

    // 0. Opening Balance entries for visible accounts
    visibleAccounts.forEach((acc) => {
      const openBal = Number(acc.opening_balance) || 0
      if (openBal <= 0) return
      list.push({
        id: `open-${acc.id}`,
        date: acc.opening_balance_date || '2026-10-01',
        accountId: acc.id,
        accountName: acc.account_name,
        type: 'OPENING',
        typeLabel: 'প্রারম্ভিক ব্যালেন্স (Opening)',
        referenceNo: acc.account_number || 'OPENING',
        description: `প্রারম্ভিক ব্যালেন্স নির্ধারণ ${acc.opening_balance_source ? `(${acc.opening_balance_source})` : ''}`,
        actorLabel: 'সেটকৃত',
        actorName: acc.opening_balance_source || 'অ্যাডমিন',
        credit: openBal,
        debit: 0,
        runningBalance: 0,
      })
    })

    // 1. Receipts (Bill Collection Credit — exclude non-cash offline opening deposits & deposit adjustments)
    receipts.forEach((r) => {
      if (r.is_void) return
      if (isNonCashAccountReceipt(r)) return
      if (!visibleAccountIds.has(r.destination_account_id)) return
      list.push({
        id: `rc-${r.id}`,
        date: r.receipt_date,
        accountId: r.destination_account_id,
        accountName: r.account_name || 'ক্যাশ হিসাব',
        type: 'RECEIPT',
        typeLabel: 'বিল আদায় (রিসিপ্ট)',
        referenceNo: r.receipt_number,
        description: `বর্ডার ${r.boarder_name} থেকে সংগ্রহ (${r.payment_method})`,
        actorLabel: 'রিসিভ বাই (Received by)',
        actorName: resolveActor(r.received_by, r.collector_name),
        credit: Number(r.amount) || 0,
        debit: 0,
        runningBalance: 0,
      })
    })

    // 2. Non-rent Incomes (Manager Sales)
    incomes.forEach((inc) => {
      if (!visibleAccountIds.has(inc.destination_account_id)) return
      list.push({
        id: `inc-${inc.id}`,
        date: inc.income_date,
        accountId: inc.destination_account_id,
        accountName: inc.destination_account_name || 'ক্যাশ হিসাব',
        type: 'INCOME',
        typeLabel: 'বিক্রয়/অন্যান্য আয়',
        referenceNo: inc.income_voucher_no,
        description: `${inc.category_name}: ${inc.description}`,
        actorLabel: 'রিসিভ বাই (Received by)',
        actorName: resolveActor(inc.received_by, inc.receiver_name),
        credit: Number(inc.amount) || 0,
        debit: 0,
        runningBalance: 0,
      })
    })

    // 3. Approved & Pending Expenses (Debit — exclude only REJECTED so live cash stays exact)
    expenses.forEach((exp) => {
      if (exp.approval_status === 'REJECTED') return
      if (!visibleAccountIds.has(exp.source_account_id)) return
      const isPending = exp.approval_status === 'PENDING'
      list.push({
        id: `exp-${exp.id}`,
        date: exp.expense_date,
        accountId: exp.source_account_id,
        accountName: exp.source_account_name || 'খরচ হিসাব',
        type: 'EXPENSE',
        typeLabel: exp.expense_voucher_no?.startsWith('ADV-')
          ? 'অগ্রিম বেতন (Debit)'
          : exp.expense_voucher_no?.startsWith('PAY-')
          ? 'বেতন পরিশোধ (Debit)'
          : isPending
          ? 'হোস্টেল খরচ (অনুমোদনের অপেক্ষায়)'
          : 'হোস্টেল খরচ (ব্যয়)',
        referenceNo: exp.expense_voucher_no,
        description: `${exp.category_name}: ${exp.description}`,
        actorLabel: 'পেইড বাই (Paid by)',
        actorName: resolveActor(exp.paid_by, exp.payer_name),
        credit: 0,
        debit: Number(exp.amount) || 0,
        runningBalance: 0,
      })
    })

    // 4. Internal Transfers (Only Approved transfers affect ledger & balances)
    transfers.forEach((trf) => {
      if (trf.status === 'PENDING' || trf.status === 'REJECTED') return
      const transferActor = resolveActor(trf.created_by, trf.creator_name)
      const transferReviewer = trf.reviewer_name || (trf.reviewed_by ? userNameMap.get(trf.reviewed_by) : null)
      const actorDisplay = transferReviewer
        ? `${transferActor} (রিসিভ: ${transferReviewer})`
        : transferActor

      // Outflow for from_account
      if (visibleAccountIds.has(trf.from_account_id)) {
        list.push({
          id: `trf-out-${trf.id}`,
          date: trf.transfer_date,
          accountId: trf.from_account_id,
          accountName: trf.from_account_name,
          type: 'TRANSFER_OUT',
          typeLabel: 'স্থানান্তর প্রদান (Debit)',
          referenceNo: trf.transfer_number,
          description: `${trf.to_account_name} এ ট্রান্সফার ${trf.remarks ? `(${trf.remarks})` : ''}`,
          actorLabel: 'ট্রান্সফারকারী',
          actorName: actorDisplay,
          credit: 0,
          debit: Number(trf.amount) || 0,
          runningBalance: 0,
        })
      }

      // Inflow for to_account
      if (visibleAccountIds.has(trf.to_account_id)) {
        list.push({
          id: `trf-in-${trf.id}`,
          date: trf.transfer_date,
          accountId: trf.to_account_id,
          accountName: trf.to_account_name,
          type: 'TRANSFER_IN',
          typeLabel: 'স্থানান্তর গ্রহণ (Credit)',
          referenceNo: trf.transfer_number,
          description: `${trf.from_account_name} থেকে প্রাপ্তি ${trf.remarks ? `(${trf.remarks})` : ''}`,
          actorLabel: 'ট্রান্সফারকারী',
          actorName: actorDisplay,
          credit: Number(trf.amount) || 0,
          debit: 0,
          runningBalance: 0,
        })
      }
    })

    // 5. Owner / Fund Withdrawals (Debit — non-expense fund reduction)
    withdrawals.forEach((w) => {
      if (w.is_void) return
      if (!visibleAccountIds.has(w.source_account_id)) return
      list.push({
        id: `wdr-${w.id}`,
        date: w.withdrawal_date,
        accountId: w.source_account_id,
        accountName: w.source_account_name || 'অ্যাকাউন্ট',
        type: 'WITHDRAWAL',
        typeLabel: 'তহবিল উত্তোলন (উত্তোলন / Debit)',
        referenceNo: w.withdrawal_number,
        description: `${w.reason}${w.reference ? ` (${w.reference})` : ''}`,
        actorLabel: 'উত্তোলনকারী / গ্রহণকারী',
        actorName: w.recipient_name || resolveActor(w.withdrawn_by, w.actor_name, 'অ্যাডমিন'),
        credit: 0,
        debit: Number(w.amount) || 0,
        runningBalance: 0,
      })
    })

    // Sort Chronologically (oldest to newest)
    return list.sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime())
  }, [visibleAccounts, visibleAccountIds, receipts, incomes, expenses, transfers, withdrawals, userNameMap])

  // Helper to compute live effective balance for an account from shared ledger rules
  const getAccountEffectiveBalance = useMemo(() => {
    return (acc: FinancialAccount) => {
      return computeSingleAccountLiveBalance({
        account: acc,
        receipts,
        incomes,
        expenses,
        transfers,
        withdrawals,
      })
    }
  }, [receipts, incomes, expenses, transfers, withdrawals])

  const liveBalanceMap = useMemo(() => {
    const map = new Map<string, number>()
    visibleAccounts.forEach((acc) => {
      map.set(acc.id, getAccountEffectiveBalance(acc))
    })
    return map
  }, [visibleAccounts, getAccountEffectiveBalance])

  const handleVoidWithdrawal = async (withdrawalId: string, withdrawalNo: string) => {
    if (!window.confirm(`আপনি কি নিশ্চিতভাবে উত্তোলন ভাউচার (${withdrawalNo}) বাতিল করতে চান? এতে অ্যাকাউন্টের টাকা ফেরত যুক্ত হবে।`)) {
      return
    }
    try {
      await voidWithdrawalMutation.mutateAsync({ withdrawalId })
    } catch (err: any) {
      alert(err?.message || 'উত্তোলন বাতিল করতে ব্যর্থ হয়েছে।')
    }
  }

  // Total Balance across visible accounts
  const totalHostelFunds = useMemo(() => {
    return visibleAccounts.reduce((sum, a) => {
      return sum + getAccountEffectiveBalance(a)
    }, 0)
  }, [visibleAccounts, getAccountEffectiveBalance])

  // Filtered Ledger with account-scoped running balance (calculated on full ledger BEFORE pagination)
  const filteredLedger = useMemo(() => {
    return computeAccountLedger({
      rawEntries: rawLedgerEntries,
      selectedAccountId,
      dateFilter,
      searchQuery,
    })
  }, [rawLedgerEntries, selectedAccountId, dateFilter, searchQuery])

  const { paginatedItems: paginatedLedger, safePage } = useMemo(
    () => paginateItems(filteredLedger, currentPage, pageSize),
    [filteredLedger, currentPage, pageSize]
  )

  return (
    <div className="space-y-6 animate-fade-in">
      {/* Top Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-2 border-b border-slate-800">
        <div className="flex items-center gap-3">
          <div className="w-11 h-11 rounded-2xl bg-gradient-to-tr from-emerald-600 to-indigo-600 flex items-center justify-center text-white shadow-lg shadow-emerald-600/20">
            <Wallet className="w-6 h-6" />
          </div>
          <div>
            <h1 className="text-xl sm:text-2xl font-black text-white tracking-tight">
              আর্থিক অ্যাকাউন্ট ও খতিয়ান (Accounts & Ledger)
            </h1>
            <p className="text-xs text-slate-400">
              মেইন অ্যাকাউন্ট, ম্যানেজার ক্যাশ ও অ্যাডমিন অ্যাকাউন্টের প্রারম্ভিক ব্যালেন্স, লাইভ স্থিতি ও রানিং লেজার
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2.5">
          <button
            onClick={() => refetchAccounts()}
            className="p-2.5 rounded-xl bg-slate-900 border border-slate-800 text-slate-400 hover:text-white hover:bg-slate-800 transition-colors"
            title="রিফ্রেশ করুন"
          >
            <RotateCw className="w-4 h-4" />
          </button>

          <Link
            to="/finance/transfers"
            className="px-3.5 py-2.5 rounded-xl bg-slate-900 border border-indigo-500/30 hover:bg-slate-800 text-indigo-300 font-bold text-xs flex items-center gap-2 transition-all shadow-sm"
          >
            <ArrowRightLeft className="w-4 h-4 text-indigo-400" />
            <span>টাকা ট্রান্সফার</span>
          </Link>

          {isAdmin && (
            <button
              type="button"
              onClick={() => setIsWithdrawModalOpen(true)}
              className="px-3.5 py-2.5 rounded-xl bg-amber-500/15 border border-amber-500/40 hover:bg-amber-500/25 text-amber-300 font-bold text-xs flex items-center gap-2 transition-all shadow-sm cursor-pointer"
              title="খরচ ছাড়াই মালিকানাধীন বা তহবিল উত্তোলন হিসেবে অ্যাকাউন্ট থেকে টাকা উত্তোলন করুন"
            >
              <ArrowUpFromLine className="w-4 h-4 text-amber-400" />
              <span>টাকা উত্তোলন</span>
            </button>
          )}

          {isAdmin && (
            <button
              onClick={() => {
                setEditingAccount(null)
                setIsCreateAccountOpen(true)
              }}
              className="px-4 py-2.5 rounded-xl bg-gradient-to-r from-emerald-600 to-emerald-500 hover:from-emerald-500 hover:to-emerald-400 text-white font-bold text-xs shadow-lg shadow-emerald-600/30 flex items-center gap-2 transition-all"
            >
              <Plus className="w-4 h-4 stroke-[2.5]" />
              <span>নতুন অ্যাকাউন্ট তৈরি</span>
            </button>
          )}
        </div>
      </div>

      {/* Total Hostel Funds Banner */}
      <div className="p-5 rounded-3xl bg-gradient-to-r from-slate-900 via-slate-900/90 to-slate-950 border border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-4 shadow-xl relative overflow-hidden">
        <div className="flex items-center gap-4">
          <div className="w-12 h-12 rounded-2xl bg-emerald-500/10 border border-emerald-500/30 flex items-center justify-center text-emerald-400">
            <Sparkles className="w-6 h-6" />
          </div>
          <div>
            <span className="text-xs font-semibold text-slate-400 uppercase tracking-wider block">
              {isManager
                ? 'আমার ম্যানেজার ক্যাশ স্থিতি (Assigned Cash Drawer Balance)'
                : 'মোট সমন্বিত হোস্টেল তহবিল (Total Active Funds)'}
            </span>
            <div
              className={`text-2xl sm:text-3xl font-black font-mono mt-0.5 ${
                totalHostelFunds < 0 ? 'text-rose-400' : 'text-emerald-400'
              }`}
            >
              {formatCurrencyBn(totalHostelFunds)}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2 text-xs text-slate-400">
          <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
          <span>
            {isManager
              ? 'আপনার দায়িত্বপ্রাপ্ত ক্যাশ অ্যাকাউন্টের ব্যালেন্স ও খতিয়ান'
              : 'সকল অ্যাকাউন্টের লাইভ ব্যালেন্স সমন্বিত রয়েছে'}
          </span>
        </div>
      </div>

      {/* Account Cards Grid */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        {visibleAccounts.map((acc, index) => {
          const isSelected = selectedAccountId === acc.id
          const assignedManager = managerUsers.find((u) => u.id === acc.assigned_manager_id)

          const isMgrCash =
            acc.account_type === 'CASH_MANAGER' ||
            acc.account_name.toLowerCase().includes('manager') ||
            acc.account_name.includes('ম্যানেজার')

          let badgeLabel = `${index + 1}. অ্যাকাউন্ট`
          let IconComponent = Wallet

          if (acc.id === '11111111-0000-0000-0000-000000000001' || acc.account_name.toLowerCase().includes('main') || acc.account_name.includes('মেইন')) {
            badgeLabel = '১. মেইন অ্যাকাউন্ট (Hostel Main)'
            IconComponent = Building2
          } else if (isMgrCash) {
            badgeLabel = assignedManager ? `২. ম্যানেজার ক্যাশ • ${assignedManager.full_name}` : '২. ম্যানেজার অ্যাকাউন্ট (Cash Box)'
            IconComponent = Wallet
          } else if (acc.id === '11111111-0000-0000-0000-000000000003' || acc.account_name.toLowerCase().includes('admin') || acc.account_name.toLowerCase().includes('owner') || acc.account_name.includes('এডমিন')) {
            badgeLabel = '৩. ওনার/অ্যাডমিন অ্যাকাউন্ট (Admin)'
            IconComponent = ShieldCheck
          }

          return (
            <div
              key={acc.id}
              onClick={() => setSelectedAccountId(isSelected ? 'ALL' : acc.id)}
              className={`p-5 rounded-3xl border transition-all relative flex flex-col justify-between cursor-pointer select-none ${isSelected
                ? 'border-emerald-500 bg-slate-900 shadow-xl shadow-emerald-500/10 ring-2 ring-emerald-500/30'
                : 'border-slate-800 bg-slate-900/70 hover:border-slate-700 hover:bg-slate-900/90'
                }`}
            >
              <div>
                {/* Account Category Badge */}
                <div className="flex items-center justify-between gap-2 mb-3">
                  <span className="px-2.5 py-1 rounded-lg text-[10px] font-bold bg-slate-800 text-slate-300 border border-slate-700 truncate max-w-[200px]">
                    {badgeLabel}
                  </span>
                  <div className="flex items-center gap-1.5">
                    {isAdmin && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation()
                          handleOpenEditAccount(acc)
                        }}
                        className="text-[11px] font-semibold text-slate-400 hover:text-white flex items-center gap-1 transition-colors px-1.5 py-0.5 rounded hover:bg-slate-800"
                        title="অ্যাকাউন্ট বিবরণী ও ম্যানেজার এডিট করুন"
                      >
                        <Edit3 className="w-3 h-3 text-slate-400" />
                        <span>এডিট</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation()
                        handleOpenOpeningBalance(acc)
                      }}
                      className="text-[11px] font-semibold text-indigo-400 hover:text-indigo-300 flex items-center gap-1 transition-colors px-1.5 py-0.5 rounded hover:bg-slate-800"
                      title="প্রারম্ভিক ব্যালেন্স সেট বা আপডেট করুন"
                    >
                      <Edit3 className="w-3 h-3" />
                      <span>প্রারম্ভিক সেট</span>
                    </button>
                  </div>
                </div>

                {/* Account Name & Info */}
                <div className="flex items-start gap-3">
                  <div className="w-10 h-10 rounded-2xl bg-slate-800 flex items-center justify-center text-slate-200 shrink-0">
                    <IconComponent className="w-5 h-5 text-emerald-400" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <h3 className="font-bold text-white text-sm truncate">
                      {acc.account_name}
                    </h3>
                    <p className="text-[11px] text-slate-400">
                      {acc.bank_name || 'ক্যাশ হিসাব'} {acc.account_number ? `• ${acc.account_number}` : ''}
                    </p>
                  </div>
                </div>

                {/* Designated Manager (Cash Custody) */}
                <div className="mt-3.5 pt-2.5 border-t border-slate-800/80 space-y-1.5">
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-slate-400 flex items-center gap-1.5 text-[11px]">
                      <UserCheck className="w-3.5 h-3.5 text-indigo-400 shrink-0" />
                      <span>দায়িত্বপ্রাপ্ত ম্যানেজার:</span>
                    </span>
                    <span
                      className={`font-semibold text-xs px-2 py-0.5 rounded-lg border truncate max-w-[170px] ${
                        assignedManager
                          ? 'bg-indigo-950/60 text-indigo-300 border-indigo-800/60'
                          : 'bg-slate-800/60 text-slate-400 border-slate-700/60'
                      }`}
                    >
                      {assignedManager ? assignedManager.full_name : 'কোনো নির্দিষ্ট ম্যানেজার নেই'}
                    </span>
                  </div>

                  {isAdmin && (
                    <div className="flex items-center justify-between gap-1.5 pt-1">
                      <span className="text-[10px] text-slate-400">ম্যানেজার অ্যাসাইন:</span>
                      <select
                        value={acc.assigned_manager_id || ''}
                        onClick={(e) => e.stopPropagation()}
                        onChange={(e) => handleAssignManager(acc.id, e.target.value)}
                        disabled={updateAccountMutation.isPending}
                        className="px-2 py-1 text-[11px] font-semibold bg-slate-950 border border-slate-700 hover:border-indigo-500 rounded-lg text-indigo-300 focus:outline-none focus:ring-1 focus:ring-indigo-500 max-w-[160px] truncate"
                        title="এই অ্যাকাউন্টের দায়িত্বপ্রাপ্ত ম্যানেজার নির্বাচন করুন"
                      >
                        <option value="">(নির্দিষ্ট নেই)</option>
                        {managerUsers.map((m) => (
                          <option key={m.id} value={m.id}>
                            {m.full_name} ({m.phone_number})
                          </option>
                        ))}
                      </select>
                    </div>
                  )}
                </div>

                {/* Balance Metrics */}
                <div className="mt-3 pt-3 border-t border-slate-800/80 grid grid-cols-2 gap-2 text-xs">
                  <div>
                    <span className="text-[10px] text-slate-400 block">প্রারম্ভিক ব্যালেন্স:</span>
                    <span className="font-mono font-bold text-slate-300 text-xs">
                      {formatCurrencyBn(acc.opening_balance || 0)}
                    </span>
                  </div>
                  <div>
                    <span className="text-[10px] text-slate-400 block">বর্তমান লাইভ স্থিতি:</span>
                    {(() => {
                      const liveBal = getAccountEffectiveBalance(acc)
                      return (
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span
                            className={`font-mono font-black text-sm ${
                              liveBal < 0 ? 'text-rose-400' : 'text-emerald-400'
                            }`}
                          >
                            {formatCurrencyBn(liveBal)}
                          </span>
                          {liveBal < 0 && (
                            <span className="px-1.5 py-0.5 rounded bg-rose-500/15 border border-rose-500/30 text-rose-300 text-[9px] font-bold">
                              ঘাটতি / অতিরিক্ত ব্যয়
                            </span>
                          )}
                        </div>
                      )
                    })()}
                  </div>
                </div>
              </div>

              {/* Action Button to Filter Ledger */}
              <div className="mt-4 pt-3 border-t border-slate-800 flex items-center justify-between">
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation()
                    setSelectedAccountId(isSelected ? 'ALL' : acc.id)
                  }}
                  className={`text-xs font-bold py-1.5 px-3 rounded-xl transition-all ${isSelected
                    ? 'bg-emerald-600 text-white shadow-md shadow-emerald-600/30'
                    : 'bg-slate-800 text-slate-300 hover:bg-slate-700 hover:text-white'
                    }`}
                >
                  {isSelected ? '✓ খতিয়ান ফিল্টার সক্রিয়' : 'এই অ্যাকাউন্টের খতিয়ান দেখুন'}
                </button>
              </div>
            </div>
          )
        })}
      </div>

      {/* Running Ledger Section */}
      <div className="p-6 rounded-3xl bg-slate-900/80 border border-slate-800 space-y-4">
        {/* Active Account Filter Notification Banner */}
        {selectedAccount && (
          <div className="p-3.5 px-4 rounded-2xl bg-emerald-500/10 border border-emerald-500/25 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs animate-fade-in">
            <div className="flex flex-wrap items-center gap-2">
              <span className="w-2.5 h-2.5 rounded-full bg-emerald-400 animate-pulse" />
              <span className="text-slate-300">
                একক খতিয়ান সক্রিয়:{' '}
                <strong className="text-white font-bold">{selectedAccount.account_name}</strong>
              </span>
              <span className="text-slate-400 font-mono">
                (প্রারম্ভিক: {formatCurrencyBn(selectedAccount.opening_balance || 0)} • লাইভ স্থিতি: {formatCurrencyBn(getAccountEffectiveBalance(selectedAccount))})
              </span>
            </div>
            <button
              type="button"
              onClick={() => setSelectedAccountId('ALL')}
              className="text-xs text-indigo-400 hover:text-indigo-300 font-semibold underline flex items-center gap-1 self-start sm:self-auto cursor-pointer"
            >
              সকল অ্যাকাউন্টের খতিয়ান দেখুন
            </button>
          </div>
        )}

        {/* Ledger Header & Filters */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-3 border-b border-slate-800">
          <div>
            <h2 className="text-base sm:text-lg font-bold text-white flex items-center gap-2">
              <CreditCard className="w-5 h-5 text-indigo-400" />
              <span>
                {selectedAccount
                  ? `${selectedAccount.account_name} — রানিং বিবরণী`
                  : 'অ্যাকাউন্ট রানিং বিবরণী (Running Ledger)'}
              </span>
            </h2>
            <p className="text-xs text-slate-400">
              {selectedAccount
                ? `নির্বাচিত অ্যাকাউন্টের তারিখ অনুযায়ী প্রতিটি ক্রেডিট ও ডেবিট লেনদেন এবং লাইভ ব্যালেন্স`
                : `তারিখ অনুযায়ী প্রতিটি ক্রেডিট (আদায়/জমা) ও ডেবিট (ব্যয়) ট্রানজ্যাকশন এবং ক্রমপুঞ্জিত ব্যালেন্স`}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            {/* Search Box */}
            <div className="relative">
              <Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-500" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => {
                  setSearchQuery(e.target.value)
                  setCurrentPage(1)
                }}
                placeholder="ভাউচার বা বিবরণ খুঁজুন..."
                className="pl-8 pr-3 py-1.5 rounded-xl bg-slate-950 border border-slate-700 text-white text-xs focus:outline-none focus:border-indigo-500"
              />
            </div>

            {/* Account Selector */}
            <select
              value={selectedAccountId}
              onChange={(e) => {
                setSelectedAccountId(e.target.value)
                setCurrentPage(1)
              }}
              className="px-3 py-1.5 rounded-xl bg-slate-950 border border-slate-700 text-white text-xs font-medium focus:outline-none focus:border-indigo-500"
            >
              <option value="ALL">
                {isManager ? 'আমার অ্যাকাউন্ট' : 'সকল অ্যাকাউন্ট একসাথে'}
              </option>
              {visibleAccounts.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.account_name}
                </option>
              ))}
            </select>

            {/* Date Filter */}
            <select
              value={dateFilter}
              onChange={(e) => {
                setDateFilter(e.target.value as any)
                setCurrentPage(1)
              }}
              className="px-3 py-1.5 rounded-xl bg-slate-950 border border-slate-700 text-white text-xs font-medium focus:outline-none focus:border-indigo-500"
            >
              <option value="ALL">সর্বকালের খতিয়ান</option>
              <option value="THIS_MONTH">চলতি মাস</option>
            </select>
          </div>
        </div>

        {/* Ledger Table */}
        <div className="rounded-2xl border border-slate-800 overflow-hidden bg-slate-950/60">
          <div className="overflow-x-auto touch-pan-x">
            <table className="w-full min-w-[900px] text-left text-xs">
              <thead className="bg-slate-950/80 text-slate-400 font-semibold border-b border-slate-800">
                <tr>
                  <th className="py-3 px-3 whitespace-nowrap">তারিখ</th>
                  <th className="py-3 px-3 whitespace-nowrap">ভাউচার / রেফারেন্স নং</th>
                  <th className="py-3 px-3 whitespace-nowrap">অ্যাকাউন্ট</th>
                  <th className="py-3 px-3">বিবরণ / খাত</th>
                  <th className="py-3 px-3 whitespace-nowrap">রিসিভ / পেইড বাই</th>
                  <th className="py-3 px-3 text-right whitespace-nowrap">ক্রেডিট / জমা (৳)</th>
                  <th className="py-3 px-3 text-right whitespace-nowrap">ডেবিট / খরচ (৳)</th>
                  <th className="py-3 px-3 text-right whitespace-nowrap">রানিং ব্যালেন্স (৳)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/60">
                {filteredLedger.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="py-8 text-center text-slate-500">
                      কোনো লেনদেন রেকর্ড পাওয়া যায়নি। নতুন আদায় বা খরচ এন্ট্রি করলে স্বয়ংক্রিয়ভাবে খতিয়ানে যুক্ত হবে।
                    </td>
                  </tr>
                ) : (
                  paginatedLedger.map((row) => (
                    <tr key={row.id} className="hover:bg-slate-800/30">
                      <td className="py-2.5 px-3 font-mono text-slate-300 whitespace-nowrap">
                        {formatDateBn(row.date)}
                      </td>
                      <td className="py-2.5 px-3 font-mono font-bold text-white whitespace-nowrap">
                        {row.referenceNo}
                      </td>
                      <td className="py-2.5 px-3 text-slate-300 font-medium whitespace-nowrap">
                        {row.accountName}
                      </td>
                      <td className="py-2.5 px-3 min-w-[180px]">
                        <span className="text-white font-medium block">
                          {row.description}
                        </span>
                        <span className="text-[10px] text-slate-500">
                          {row.typeLabel}
                        </span>
                      </td>
                      <td className="py-2.5 px-3 whitespace-nowrap">
                        {row.actorName ? (
                          <div>
                            <span className="text-slate-200 font-medium block">
                              {row.actorName}
                            </span>
                            {row.actorLabel && (
                              <span className="text-[10px] text-slate-500 block">
                                {row.actorLabel}
                              </span>
                            )}
                          </div>
                        ) : (
                          <span className="text-slate-600">—</span>
                        )}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono font-bold text-emerald-400 whitespace-nowrap">
                        {row.credit > 0 ? `+${formatCurrencyBn(row.credit)}` : '—'}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono font-bold text-rose-400 whitespace-nowrap">
                        {row.debit > 0 ? `-${formatCurrencyBn(row.debit)}` : '—'}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono font-black text-cyan-300 whitespace-nowrap">
                        {formatCurrencyBn(row.runningBalance)}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
          <TablePagination
            totalItems={filteredLedger.length}
            currentPage={safePage}
            pageSize={pageSize}
            onPageChange={setCurrentPage}
            onPageSizeChange={setPageSize}
            itemLabel="টি লেনদেন"
          />
        </div>
      </div>

      {/* Owner / Fund Withdrawals History Section (Visible for Admin/SuperAdmin when withdrawals exist) */}
      {isAdmin && withdrawals.length > 0 && (
        <div className="p-6 rounded-3xl bg-slate-900/80 border border-amber-500/25 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-slate-800">
            <div>
              <h2 className="text-base font-bold text-white flex items-center gap-2">
                <ArrowUpFromLine className="w-4 h-4 text-amber-400" />
                <span>তহবিল উত্তোলনের ইতিহাস (Owner Withdrawals — খরচ বহির্ভূত)</span>
              </h2>
              <p className="text-xs text-slate-400 mt-0.5">
                এসব লেনদেন অ্যাকাউন্ট ব্যালেন্স ও মোট তহবিল থেকে বাদ গেছে, কিন্তু মাসিক খরচ বা লাভ-ক্ষতি (P&amp;L) হিসাবে গণ্য হয়নি।
              </p>
            </div>
            <div className="px-3.5 py-2 rounded-2xl bg-amber-500/10 border border-amber-500/25 text-xs">
              <span className="text-slate-400">মোট উত্তোলন: </span>
              <strong className="font-mono text-amber-300 text-sm">
                {formatCurrencyBn(
                  withdrawals
                    .filter((w) => !w.is_void)
                    .reduce((s, w) => s + (Number(w.amount) || 0), 0)
                )}
              </strong>
            </div>
          </div>

          <div className="overflow-x-auto rounded-2xl border border-slate-800 bg-slate-950/60">
            <table className="w-full min-w-[780px] text-left text-xs">
              <thead className="bg-slate-950/80 text-slate-400 font-semibold border-b border-slate-800">
                <tr>
                  <th className="py-2.5 px-3">তারিখ</th>
                  <th className="py-2.5 px-3">ভাউচার নং</th>
                  <th className="py-2.5 px-3">উৎস অ্যাকাউন্ট</th>
                  <th className="py-2.5 px-3">কারণ ও রেফারেন্স</th>
                  <th className="py-2.5 px-3">গ্রহণকারী</th>
                  <th className="py-2.5 px-3 text-right">পরিমাণ (৳)</th>
                  <th className="py-2.5 px-3 text-center">অ্যাকশন</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/60">
                {withdrawals.slice(0, 20).map((w) => (
                  <tr key={w.id} className="hover:bg-slate-800/30">
                    <td className="py-2.5 px-3 font-mono text-slate-300 whitespace-nowrap">
                      {formatDateBn(w.withdrawal_date)}
                    </td>
                    <td className="py-2.5 px-3 font-mono font-bold text-amber-300 whitespace-nowrap">
                      {w.withdrawal_number}
                    </td>
                    <td className="py-2.5 px-3 text-slate-200 font-medium whitespace-nowrap">
                      {w.source_account_name}
                    </td>
                    <td className="py-2.5 px-3 text-slate-300">
                      <span className="block">{w.reason}</span>
                      {(w.reference || w.payment_method) && (
                        <span className="text-[10px] text-slate-500">
                          {w.payment_method}{w.reference ? ` • ${w.reference}` : ''}
                        </span>
                      )}
                    </td>
                    <td className="py-2.5 px-3 text-slate-300 whitespace-nowrap">
                      {w.recipient_name || w.actor_name}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono font-bold text-amber-400 whitespace-nowrap">
                      -{formatCurrencyBn(w.amount)}
                    </td>
                    <td className="py-2.5 px-3 text-center whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => handleVoidWithdrawal(w.id, w.withdrawal_number)}
                        disabled={voidWithdrawalMutation.isPending}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-rose-500/10 hover:bg-rose-500/20 text-rose-400 border border-rose-500/30 text-[11px] font-semibold transition-colors cursor-pointer disabled:opacity-40"
                        title="ভুল এন্ট্রি হলে উত্তোলন বাতিল করে অ্যাকাউন্টে টাকা ফেরত দিন"
                      >
                        <Trash2 className="w-3 h-3" />
                        <span>বাতিল</span>
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Opening Balance Modal */}
      {openingBalanceAccount && (
        <Modal
          isOpen={!!openingBalanceAccount}
          onClose={() => setOpeningBalanceAccount(null)}
          title={`প্রারম্ভিক ব্যালেন্স সেট করুন — ${openingBalanceAccount.account_name}`}
          maxWidth="md"
        >
          <form onSubmit={handleSaveOpeningBalance} className="space-y-4">
            {modalError && (
              <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-400 text-xs flex items-center gap-2">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>{modalError}</span>
              </div>
            )}

            <div className="space-y-1.5">
              <label className="text-xs font-semibold text-slate-300">
                প্রারম্ভিক ব্যালেন্সের পরিমাণ (৳) <span className="text-rose-400">*</span>
              </label>
              <input
                type="number"
                step="0.01"
                min="0"
                value={newOpeningBalance}
                onChange={(e) => setNewOpeningBalance(e.target.value)}
                placeholder="যেমন: ৫০০০০"
                required
                className="w-full px-3 py-2 bg-slate-950 border border-slate-700 rounded-xl text-white font-mono font-bold text-sm focus:outline-none focus:border-emerald-500"
              />
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-semibold text-slate-300">
                প্রারম্ভিক ব্যালেন্স শুরুর তারিখ <span className="text-rose-400">*</span>
              </label>
              <input
                type="date"
                value={openingDate}
                onChange={(e) => setOpeningDate(e.target.value)}
                required
                className="w-full px-3 py-2 bg-slate-950 border border-slate-700 rounded-xl text-white font-mono text-xs focus:outline-none focus:border-indigo-500"
              />
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-semibold text-slate-300">
                উৎস বা নোট (ঐচ্ছিক)
              </label>
              <input
                type="text"
                value={openingSource}
                onChange={(e) => setOpeningSource(e.target.value)}
                placeholder="যেমন: পূর্ববর্তী মাসের উদ্বৃত্ত ক্যাশ ব্যালেন্স"
                className="w-full px-3 py-2 bg-slate-950 border border-slate-700 rounded-xl text-white text-xs focus:outline-none focus:border-indigo-500"
              />
            </div>

            <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-800">
              <Button
                variant="ghost"
                size="sm"
                type="button"
                onClick={() => setOpeningBalanceAccount(null)}
              >
                বাতিল
              </Button>
              <Button
                variant="primary"
                size="sm"
                type="submit"
                isLoading={updateAccountMutation.isPending}
                className="bg-emerald-600 hover:bg-emerald-500 text-white font-bold"
              >
                ব্যালেন্স নিশ্চিত ও সেভ করুন
              </Button>
            </div>
          </form>
        </Modal>
      )}

      {/* Create / Edit Account Modal */}
      <CreateFinancialAccountModal
        isOpen={isCreateAccountOpen}
        onClose={() => setIsCreateAccountOpen(false)}
        accountToEdit={editingAccount}
      />

      {/* Owner / Fund Withdrawal Modal */}
      <AddWithdrawalModal
        isOpen={isWithdrawModalOpen}
        onClose={() => setIsWithdrawModalOpen(false)}
        accounts={visibleAccounts}
        liveBalanceMap={liveBalanceMap}
        defaultSourceAccountId={selectedAccountId !== 'ALL' ? selectedAccountId : undefined}
      />
    </div>
  )
}
export default FinancialAccountsPage
