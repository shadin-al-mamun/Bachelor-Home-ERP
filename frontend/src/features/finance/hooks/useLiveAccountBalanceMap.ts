import { useMemo, useCallback, useContext } from 'react'
import { useQuery, QueryClientContext } from '@tanstack/react-query'
import { queryClient as appQueryClient } from '@/lib/queryClient'
import { supabase, isSupabaseConfigured } from '@/lib/supabaseClient'
import { computeSingleAccountLiveBalance } from '../utils/accountBalance'
import { isPayrollExpenseAlreadyRecorded } from '@/features/hr/utils/payrollSync'
import type { FinancialAccount } from '@/types/database'

/**
 * Computes authoritative live balances for all provided financial accounts from
 * settled receipts, non-rent incomes, non-rejected expenses (APPROVED + PENDING),
 * unlinked staff advances/paid payrolls, settled transfers, and active withdrawals.
 *
 * Ensures every dropdown/modal (Expense, Transfer, Income, Receipt, Payroll, Advance)
 * displays the exact same live balance as the Accounts Ledger & Dashboard.
 */
export function useLiveAccountBalanceMap(
  accounts: FinancialAccount[],
  enabled = true
) {
  const ctxQueryClient = useContext(QueryClientContext)
  const { data: ledgerStreams } = useQuery(
    {
      queryKey: ['live-account-balance-map'],
      enabled: isSupabaseConfigured && enabled && accounts.length > 0,
      staleTime: 15_000,
      queryFn: async () => {
      const [
        receiptsRes,
        incomesRes,
        expensesRes,
        advancesRes,
        payrollRes,
        transfersRes,
        withdrawalsRes,
      ] = await Promise.all([
        supabase
          .from('receipts')
          .select('destination_account_id, amount, is_void, payment_method, remarks, transaction_reference, receipt_items(description)')
          .eq('is_void', false),
        supabase
          .from('incomes')
          .select('destination_account_id, amount'),
        supabase
          .from('expenses')
          .select('id, source_account_id, amount, approval_status, expense_voucher_no, description')
          .neq('approval_status', 'REJECTED'),
        supabase
          .from('staff_advances')
          .select('id, amount, disbursed_from_account_id, voucher_no, expense_id'),
        supabase
          .from('payroll_items')
          .select('id, paid_amount, payment_status, disbursed_from_account_id, expense_id, sheet:payroll_sheets(payroll_batch_no), staff:staff_members(full_name, staff_code)'),
        supabase
          .from('account_transfers')
          .select('from_account_id, to_account_id, amount, status'),
        supabase
          .from('account_withdrawals')
          .select('source_account_id, amount, is_void')
          .eq('is_void', false),
      ])

      const rawExpenses = [...((expensesRes.data || []) as any[])]
      const rawAdvances = (advancesRes.data || []) as any[]
      const rawPayroll = (payrollRes.data || []) as any[]

      rawAdvances.forEach((adv: any) => {
        if (!adv.disbursed_from_account_id) return
        const alreadyLinked = rawExpenses.some(
          (e: any) =>
            (adv.expense_id && e.id === adv.expense_id) ||
            e.expense_voucher_no === adv.voucher_no ||
            (e.description && e.description.includes(adv.voucher_no))
        )
        if (!alreadyLinked) {
          rawExpenses.push({
            id: `adv-${adv.id}`,
            source_account_id: adv.disbursed_from_account_id,
            amount: Number(adv.amount) || 0,
            approval_status: 'APPROVED',
          })
        }
      })

      rawPayroll.forEach((item: any) => {
        if (item.payment_status === 'PAID' && item.paid_amount > 0 && item.disbursed_from_account_id) {
          const sheetObj = Array.isArray(item.sheet) ? item.sheet[0] : item.sheet
          const staffObj = Array.isArray(item.staff) ? item.staff[0] : item.staff
          const alreadyLinked = isPayrollExpenseAlreadyRecorded(
            { ...item, staff: staffObj },
            sheetObj?.payroll_batch_no,
            rawExpenses
          )
          if (!alreadyLinked) {
            rawExpenses.push({
              id: `pay-${item.id}`,
              source_account_id: item.disbursed_from_account_id,
              amount: Number(item.paid_amount) || 0,
              approval_status: 'APPROVED',
            })
          }
        }
      })

      return {
        receipts: (receiptsRes.data || []) as any[],
        incomes: (incomesRes.data || []) as any[],
        expenses: rawExpenses,
        transfers: ((transfersRes.data || []) as any[]).filter(
          (t: any) => t.status !== 'PENDING' && t.status !== 'REJECTED'
        ),
        withdrawals: (withdrawalsRes?.error ? [] : withdrawalsRes?.data || []) as any[],
      }
    },
  }, ctxQueryClient || appQueryClient)

  const liveBalanceMap = useMemo(() => {
    const map = new Map<string, number>()
    if (!ledgerStreams || accounts.length === 0) return map

    accounts.forEach((acc) => {
      const live = computeSingleAccountLiveBalance({
        account: acc,
        receipts: ledgerStreams.receipts,
        incomes: ledgerStreams.incomes,
        expenses: ledgerStreams.expenses,
        transfers: ledgerStreams.transfers,
        withdrawals: ledgerStreams.withdrawals,
      })
      map.set(acc.id, live)
    })

    return map
  }, [accounts, ledgerStreams])

  const getAccountBalance = useCallback(
    (acc?: Pick<FinancialAccount, 'id' | 'current_balance'> | null): number => {
      if (!acc) return 0
      return liveBalanceMap.get(acc.id) ?? (Number(acc.current_balance) || 0)
    },
    [liveBalanceMap]
  )

  return { liveBalanceMap, getAccountBalance }
}
