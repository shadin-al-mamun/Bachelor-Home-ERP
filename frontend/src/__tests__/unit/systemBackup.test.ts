import { describe, it, expect } from 'vitest'
import { BACKUP_TABLE_NAMES } from '@/features/reports/api/useSystemBackup'

describe('systemBackup.test.ts - Full Database Backup Coverage', () => {
  it('includes meals, receipt items/allocations, incomes, settings, and governance tables', () => {
    const tables = new Set<string>(BACKUP_TABLE_NAMES)

    const expectedCriticalTables = [
      'profiles',
      'user_flat_assignments',
      'organization_settings',
      'hostel_notices',
      'boarders',
      'allocations',
      'allocation_history',
      'boarder_charges',
      'receipts',
      'receipt_items',
      'receipt_allocations',
      'financial_accounts',
      'account_transfers',
      'expenses',
      'incomes',
      'income_categories',
      'manager_cash_sessions',
      'cash_handovers',
      'owner_deposits',
      'meal_rates',
      'meal_settings',
      'meal_selections',
      'guest_meal_bookings',
      'staff_members',
      'staff_advances',
      'payroll_sheets',
      'payroll_items',
    ]

    expectedCriticalTables.forEach((tbl) => {
      expect(tables.has(tbl)).toBe(true)
    })

    // Ensure obsolete/non-existent table names were removed
    expect(tables.has('notices')).toBe(false)
    expect(tables.has('hostel_settings')).toBe(false)
    expect(tables.has('branding')).toBe(false)
  })
})
