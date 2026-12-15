import { describe, it, expect } from 'vitest'
import {
  isUuid,
  mergePayrollSheetsWithRemote,
  partitionPayrollItemsForRegeneration,
  isPayrollExpenseAlreadyRecorded,
} from '@/features/hr/utils/payrollSync'
import { computeSingleAccountLiveBalance } from '@/features/finance/utils/accountBalance'
import type { PayrollSheet } from '@/types/hr'

describe('HR Payroll UUID Sync, Disbursement Integrity & Account Reconciliation', () => {
  it('distinguishes real Postgres UUIDs from legacy client-generated item/staff IDs', () => {
    expect(isUuid('a1111111-1111-4111-8111-111111111105')).toBe(true)
    expect(isUuid('item-stf-2026-790-1797300000000')).toBe(false)
    expect(isUuid('stf-2026-790')).toBe(false)
    expect(isUuid(null)).toBe(false)
  })

  it('keeps authoritative remote UUIDs and UNPAID status instead of letting fake non-UUID local PAID overwrite DB state', () => {
    const realSheetId = '11111111-1111-4111-8111-111111111111'
    const realItemId = '22222222-2222-4222-8222-222222222222'
    const realStaffId = '33333333-3333-4333-8333-333333333333'

    const remoteSheets: PayrollSheet[] = [
      {
        id: realSheetId,
        payroll_month: '2026-12',
        payroll_batch_no: 'PAY-2026-12',
        total_basic_salary: 6500,
        total_bonuses: 0,
        total_deductions: 4500,
        total_net_payable: 2000,
        total_paid_amount: 0,
        status: 'DRAFT',
        created_at: '2026-12-01T00:00:00Z',
        items: [
          {
            id: realItemId,
            payroll_sheet_id: realSheetId,
            staff_id: realStaffId,
            staff: {
              id: realStaffId,
              staff_code: 'STF-2026-790',
              full_name: 'মোঃ এনামুল হক',
              phone_number: '01755995974',
              designation: 'ম্যানেজার',
              department: 'MANAGEMENT',
              joining_date: '2026-11-01',
              monthly_salary: 2000,
              is_active: true,
              created_at: '2026-11-10T00:00:00Z',
            },
            basic_salary: 2000,
            allowances: [],
            allowances_total: 0,
            deductions: [],
            deductions_total: 0,
            bonus_overtime: 0,
            advance_deduction: 0,
            absence_deduction: 0,
            other_deduction: 4500,
            net_payable: 2000,
            paid_amount: 0,
            payment_status: 'UNPAID',
            created_at: '2026-12-01T00:00:00Z',
          },
        ],
      },
    ]

    const localSheets: PayrollSheet[] = [
      {
        id: 'pay-2026-12-999',
        payroll_month: '2026-12',
        payroll_batch_no: 'PAY-2026-12',
        total_basic_salary: 6500,
        total_bonuses: 0,
        total_deductions: 4500,
        total_net_payable: 2000,
        total_paid_amount: 2000,
        status: 'DISBURSED',
        created_at: '2026-12-15T00:00:00Z',
        items: [
          {
            id: 'item-stf-2026-790-1797300000000',
            payroll_sheet_id: 'pay-2026-12',
            staff_id: 'stf-2026-790',
            staff: {
              id: 'stf-2026-790',
              staff_code: 'STF-2026-790',
              full_name: 'মোঃ এনামুল হক',
              phone_number: '01755995974',
              designation: 'ম্যানেজার',
              department: 'MANAGEMENT',
              joining_date: '2026-11-01',
              monthly_salary: 2000,
              is_active: true,
              created_at: '2026-11-10T00:00:00Z',
            },
            basic_salary: 2000,
            allowances: [
              { id: 'a1', title: 'বাড়ি ভাড়া', amount: 2500 },
              { id: 'a2', title: 'যাতায়াত', amount: 2000 },
            ],
            allowances_total: 4500,
            deductions: [
              { id: 'd1', title: 'কর্তন ১', amount: 2500 },
              { id: 'd2', title: 'কর্তন ২', amount: 2000 },
            ],
            deductions_total: 4500,
            bonus_overtime: 0,
            advance_deduction: 0,
            absence_deduction: 0,
            other_deduction: 4500,
            net_payable: 2000,
            paid_amount: 2000,
            payment_status: 'PAID',
            created_at: '2026-12-15T00:00:00Z',
          },
        ],
      },
    ]

    const merged = mergePayrollSheetsWithRemote({
      remoteSheets,
      localSheets,
      isSupabaseConfigured: true,
    })

    expect(merged).toHaveLength(1)
    const item = merged[0].items![0]
    // Must preserve authoritative DB UUID and UNPAID status (so user can properly disburse & debit Main Account)
    expect(item.id).toBe(realItemId)
    expect(item.payment_status).toBe('UNPAID')
    expect(item.paid_amount).toBe(0)
    // Enriches missing allowances/deductions from local cache without breaking UUIDs
    expect(item.allowances_total).toBe(4500)
    expect(item.deductions_total).toBe(4500)
  })

  it('strips unverified local non-UUID PAID status when remote DB sheet has 0 paid_amount and empty items', () => {
    const merged = mergePayrollSheetsWithRemote({
      remoteSheets: [
        {
          id: '11111111-1111-4111-8111-111111111111',
          payroll_month: '2026-12',
          payroll_batch_no: 'PAY-2026-12',
          total_basic_salary: 2000,
          total_bonuses: 0,
          total_deductions: 0,
          total_net_payable: 2000,
          total_paid_amount: 0,
          status: 'DRAFT',
          created_at: '2026-12-01T00:00:00Z',
          items: [],
        },
      ],
      localSheets: [
        {
          id: 'pay-2026-12-999',
          payroll_month: '2026-12',
          payroll_batch_no: 'PAY-2026-12',
          total_basic_salary: 2000,
          total_bonuses: 0,
          total_deductions: 0,
          total_net_payable: 2000,
          total_paid_amount: 2000,
          status: 'DISBURSED',
          created_at: '2026-12-15T00:00:00Z',
          items: [
            {
              id: 'item-stf-2026-790-1797300000000',
              payroll_sheet_id: 'pay-2026-12',
              staff_id: 'stf-2026-790',
              basic_salary: 2000,
              bonus_overtime: 0,
              advance_deduction: 0,
              absence_deduction: 0,
              other_deduction: 0,
              net_payable: 2000,
              paid_amount: 2000,
              payment_status: 'PAID',
              disbursed_from_account_id: 'acc-main',
              created_at: '2026-12-15T00:00:00Z',
            },
          ],
        },
      ],
      isSupabaseConfigured: true,
    })

    expect(merged[0].items![0].payment_status).toBe('UNPAID')
    expect(merged[0].items![0].paid_amount).toBe(0)
  })

  it('preserves already PAID employees when regenerating the monthly payroll sheet', () => {
    const { preservedPaidItems, itemsToUpsert } = partitionPayrollItemsForRegeneration({
      existingRemoteItems: [
        {
          id: 'paid-uuid-1',
          staff_id: 'staff-uuid-enamul',
          payment_status: 'PAID',
          paid_amount: 2000,
        },
      ],
      freshItems: [
        {
          id: 'temp-1',
          payroll_sheet_id: 'sheet-1',
          staff_id: 'staff-uuid-enamul',
          basic_salary: 2000,
          bonus_overtime: 0,
          advance_deduction: 0,
          absence_deduction: 0,
          other_deduction: 4500,
          net_payable: 2000,
          paid_amount: 0,
          payment_status: 'UNPAID',
          created_at: '2026-12-15T00:00:00Z',
        },
        {
          id: 'temp-2',
          payroll_sheet_id: 'sheet-1',
          staff_id: 'staff-uuid-anis',
          basic_salary: 10000,
          bonus_overtime: 0,
          advance_deduction: 0,
          absence_deduction: 0,
          other_deduction: 10000,
          net_payable: 20000,
          paid_amount: 0,
          payment_status: 'UNPAID',
          created_at: '2026-12-15T00:00:00Z',
        },
      ],
    })

    expect(preservedPaidItems).toHaveLength(1)
    expect(preservedPaidItems[0].id).toBe('paid-uuid-1')
    expect(itemsToUpsert).toHaveLength(1)
    expect(itemsToUpsert[0].staff_id).toBe('staff-uuid-anis')
  })

  it('deduplicates RPC-created salary expense vouchers and deducts strictly net_payable from Main Account', () => {
    const mainAccountId = '11111111-0000-0000-0000-000000000001'
    const expenseId = '44444444-4444-4444-8444-444444444444'

    const expenses = [
      {
        id: expenseId,
        expense_voucher_no: 'EXP-PAY-2026-12-2026-790',
        source_account_id: mainAccountId,
        amount: 2000,
        approval_status: 'APPROVED',
        description: '2026-12 মাসের বেতন পরিশোধ: মোঃ এনামুল হক (ম্যানেজার)',
      },
    ]

    const alreadyRecorded = isPayrollExpenseAlreadyRecorded(
      {
        id: '22222222-2222-4222-8222-222222222222',
        expense_id: expenseId,
        paid_amount: 2000,
        staff: { full_name: 'মোঃ এনামুল হক', staff_code: 'STF-2026-790' },
      },
      'PAY-2026-12',
      expenses
    )
    expect(alreadyRecorded).toBe(true)

    const liveBalance = computeSingleAccountLiveBalance({
      account: { id: mainAccountId, opening_balance: 0, current_balance: 258915 },
      receipts: [],
      incomes: [],
      expenses,
      transfers: [
        { from_account_id: 'mgr-1', to_account_id: mainAccountId, amount: 260915, status: 'APPROVED' },
      ],
    })

    // Strictly net_payable (2000) deducted from 260915 -> 258915 (no double-deduction, no gross deduction)
    expect(liveBalance).toBe(258915)
  })
})
