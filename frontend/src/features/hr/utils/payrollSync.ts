import type { PayrollItem, PayrollSheet } from '@/types/hr'

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export function isUuid(value?: string | null): boolean {
  return Boolean(value && UUID_REGEX.test(String(value).trim()))
}

function getItemMatchKey(item: Partial<PayrollItem>): string {
  return item.staff?.staff_code || item.staff_id || item.id || ''
}

/**
 * Merges remote Supabase payroll sheets with localStorage cache safely:
 * - Remote Supabase sheets & items are authoritative for real UUID IDs, payment_status,
 *   paid_amount, disbursed_from_account_id, and expense_id.
 * - Never allows a non-UUID local/cloud-sync item to overwrite a real Supabase sheet's
 *   payment status or item IDs.
 * - Enriches missing allowances/deductions arrays from matching local items only when
 *   remote columns are empty.
 * - When Supabase is configured and a remote sheet reports total_paid_amount = 0 with no
 *   items yet, strips any unverified non-UUID local-only 'PAID' flag so failed DB
 *   disbursements do not stay falsely marked as paid.
 */
export function mergePayrollSheetsWithRemote(params: {
  remoteSheets: PayrollSheet[]
  localSheets: PayrollSheet[]
  isSupabaseConfigured: boolean
}): PayrollSheet[] {
  const { remoteSheets, localSheets, isSupabaseConfigured } = params

  if (!isSupabaseConfigured) {
    return localSheets
  }

  const merged: PayrollSheet[] = remoteSheets.map((rs) => {
    const localMatch = localSheets.find(
      (ls) => ls.payroll_month === rs.payroll_month || ls.payroll_batch_no === rs.payroll_batch_no
    )
    if (!localMatch) {
      return rs
    }

    const remoteItems = rs.items || []
    const localItems = localMatch.items || []

    if (remoteItems.length === 0 && localItems.length > 0) {
      const sheetHasPaidInDb = Number(rs.total_paid_amount) > 0 || rs.status === 'DISBURSED'
      const sanitizedLocalItems = localItems.map((li) => {
        if (!sheetHasPaidInDb && li.payment_status === 'PAID' && !isUuid(li.id) && !li.expense_id) {
          return {
            ...li,
            payment_status: 'UNPAID' as const,
            paid_amount: 0,
            disbursed_from_account_id: undefined,
            disbursed_by: undefined,
            disbursement_date: undefined,
          }
        }
        return li
      })
      return {
        ...rs,
        items: sanitizedLocalItems,
      }
    }

    const mergedItems = remoteItems.map((ri) => {
      const rCode = ri.staff?.staff_code
      const matchingLocal = localItems.find(
        (li) =>
          (rCode && li.staff?.staff_code === rCode) ||
          li.staff_id === ri.staff_id ||
          li.id === ri.id
      )
      if (!matchingLocal) return ri

      const remoteHasAlw = Array.isArray(ri.allowances) && ri.allowances.length > 0
      const remoteHasDed = Array.isArray(ri.deductions) && ri.deductions.length > 0

      return {
        ...ri,
        allowances: remoteHasAlw ? ri.allowances : matchingLocal.allowances || [],
        allowances_total:
          ri.allowances_total && Number(ri.allowances_total) > 0
            ? ri.allowances_total
            : matchingLocal.allowances_total ?? 0,
        deductions: remoteHasDed ? ri.deductions : matchingLocal.deductions || [],
        deductions_total:
          ri.deductions_total && Number(ri.deductions_total) > 0
            ? ri.deductions_total
            : matchingLocal.deductions_total ?? 0,
      }
    })

    return {
      ...rs,
      items: mergedItems,
    }
  })

  // Only append purely offline/local months that have no remote sheet row yet;
  // sanitize any unverified non-UUID PAID status when online DB has no sheet for it.
  for (const ls of localSheets) {
    const existsInRemote = merged.some(
      (ms) => ms.payroll_month === ls.payroll_month || ms.payroll_batch_no === ls.payroll_batch_no
    )
    if (!existsInRemote) {
      const sanitizedItems = (ls.items || []).map((li) => {
        if (li.payment_status === 'PAID' && !isUuid(li.id) && !li.expense_id) {
          return {
            ...li,
            payment_status: 'UNPAID' as const,
            paid_amount: 0,
            disbursed_from_account_id: undefined,
            disbursed_by: undefined,
            disbursement_date: undefined,
          }
        }
        return li
      })
      const recomputedPaid = sanitizedItems.reduce((s, i) => s + (Number(i.paid_amount) || 0), 0)
      merged.push({
        ...ls,
        items: sanitizedItems,
        total_paid_amount: recomputedPaid,
        status: recomputedPaid > 0 && sanitizedItems.every((i) => i.payment_status === 'PAID') ? 'DISBURSED' : 'DRAFT',
      })
    }
  }

  return merged
}

/**
 * Separates already-PAID payroll items from UNPAID items during sheet regeneration
 * so recalculating a month's sheet never deletes or resets paid employees.
 */
export function partitionPayrollItemsForRegeneration<T extends Partial<PayrollItem>>(params: {
  existingRemoteItems: T[]
  freshItems: PayrollItem[]
}) {
  const { existingRemoteItems, freshItems } = params

  const paidByStaffKey = new Map<string, T>()
  for (const existing of existingRemoteItems) {
    if (existing.payment_status === 'PAID') {
      if (existing.staff_id) paidByStaffKey.set(existing.staff_id, existing)
      if (existing.staff?.staff_code) paidByStaffKey.set(existing.staff.staff_code, existing)
    }
  }

  const preservedPaidItems: T[] = []
  const itemsToUpsert: PayrollItem[] = []

  for (const fresh of freshItems) {
    const existingPaid =
      paidByStaffKey.get(fresh.staff_id) ||
      (fresh.staff?.staff_code ? paidByStaffKey.get(fresh.staff.staff_code) : undefined)

    if (existingPaid) {
      preservedPaidItems.push(existingPaid)
    } else {
      itemsToUpsert.push(fresh)
    }
  }

  return { preservedPaidItems, itemsToUpsert }
}

/**
 * Checks if a paid payroll item is already backed by a real voucher in `expenses`
 * to prevent double-counting in Expenses List, Financial Accounts Ledger, or Dashboard.
 */
export function isPayrollExpenseAlreadyRecorded(
  item: {
    id?: string | null
    expense_id?: string | null
    paid_amount?: number | string | null
    staff?: { full_name?: string | null; staff_code?: string | null } | null
  },
  sheetBatchNo: string | null | undefined,
  existingExpenses: Array<{
    id?: string | null
    expense_voucher_no?: string | null
    amount?: number | string | null
    description?: string | null
  }>
): boolean {
  if (item.expense_id && existingExpenses.some((e) => e.id === item.expense_id)) {
    return true
  }

  const batch = sheetBatchNo || ''
  const itemTail = item.id ? item.id.slice(-4) : ''
  const staffCodeSuffix = item.staff?.staff_code ? item.staff.staff_code.slice(4) : ''
  const paidAmt = Number(item.paid_amount) || 0
  const staffName = item.staff?.full_name || ''

  return existingExpenses.some((e) => {
    const vNo = e.expense_voucher_no || ''
    if (batch && itemTail && (vNo === `EXP-${batch}-${itemTail}` || vNo === `PAY-${batch}-${itemTail}`)) {
      return true
    }
    if (batch && staffCodeSuffix && vNo === `EXP-${batch}-${staffCodeSuffix}`) {
      return true
    }
    if (item.id && e.description && e.description.includes(item.id)) {
      return true
    }
    if (
      batch &&
      staffName &&
      paidAmt > 0 &&
      Number(e.amount) === paidAmt &&
      vNo.includes(batch) &&
      e.description?.includes(staffName)
    ) {
      return true
    }
    return false
  })
}

export { getItemMatchKey }
