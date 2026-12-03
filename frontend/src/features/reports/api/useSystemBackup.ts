import { useState } from 'react'
import { supabase, isSupabaseConfigured } from '@/lib/supabaseClient'
import { useAuthStore } from '@/app/store/useAuthStore'
import { downloadSystemJsonBackup } from '@/lib/exportUtils'
import { getDhakaTodayStr } from '@/utils/date'

export const BACKUP_TABLE_NAMES = [
  // Core, Governance & Hostel Settings
  'profiles',
  'user_flat_assignments',
  'organization_settings',
  'hostel_notices',

  // Accommodation & Boarders
  'buildings',
  'flats',
  'rooms',
  'seats',
  'boarders',
  'allocations',
  'allocation_history',

  // Billing, Receipts & Finance
  'billing_heads',
  'boarder_charges',
  'receipts',
  'receipt_items',
  'receipt_allocations',
  'financial_accounts',
  'account_transfers',
  'expenses',
  'expense_categories',
  'flat_monthly_distributions',
  'incomes',
  'income_categories',
  'manager_cash_sessions',
  'cash_handovers',
  'owner_deposits',

  // Meals & Guest Meals
  'meal_rates',
  'meal_settings',
  'meal_selections',
  'guest_meal_bookings',

  // HR & Payroll
  'staff_members',
  'staff_advances',
  'payroll_sheets',
  'payroll_items',
] as const

const PAGE_SIZE = 1000

async function fetchAllTableRows(table: string): Promise<any[]> {
  const allRows: any[] = []
  let from = 0

  while (true) {
    const { data, error } = await supabase
      .from(table)
      .select('*')
      .range(from, from + PAGE_SIZE - 1)

    if (error) {
      throw error
    }

    const batch = data || []
    allRows.push(...batch)
    if (batch.length < PAGE_SIZE) {
      break
    }
    from += PAGE_SIZE
  }

  return allRows
}

export function useSystemBackup() {
  const [isExporting, setIsExporting] = useState(false)
  const { profile } = useAuthStore()

  const generateFullBackup = async () => {
    setIsExporting(true)
    try {
      const now = new Date()
      const timestamp = now.toISOString()
      const dhakaDate = getDhakaTodayStr()
      const backupData: Record<string, any> = {
        metadata: {
          app_name: 'Bachelor Home ERP',
          version: '2.0.0',
          exported_at: timestamp,
          exported_date_dhaka: dhakaDate,
          exported_by: profile?.full_name || 'System Admin',
          timezone: 'Asia/Dhaka',
          table_count: BACKUP_TABLE_NAMES.length,
        },
        tables: {},
      }

      if (isSupabaseConfigured) {
        // Fetch in small batches to stay fast without overwhelming Supabase connection pool
        const BATCH_SIZE = 5
        for (let i = 0; i < BACKUP_TABLE_NAMES.length; i += BATCH_SIZE) {
          const chunk = BACKUP_TABLE_NAMES.slice(i, i + BATCH_SIZE)
          const results = await Promise.all(
            chunk.map(async (table) => {
              try {
                const rows = await fetchAllTableRows(table)
                return { table, rows }
              } catch (e) {
                console.warn(`Could not export table ${table}:`, e)
                return { table, rows: [] }
              }
            })
          )
          results.forEach(({ table, rows }) => {
            backupData.tables[table] = rows
          })
        }
      } else {
        // Collect local storage fallback states
        const localKeys = [
          'bachelor_home_buildings_v1',
          'bachelor_home_flats_v1',
          'bachelor_home_seats_v1',
          'bachelor_home_boarders_v1',
          'bachelor_home_allocations_v1',
          'bachelor_home_receipts_v1',
          'bachelor_home_expenses_v1',
          'bachelor_home_financial_accounts_v1',
          'bachelor_home_staff_v1',
          'bachelor_home_payroll_v1',
          'bachelor_home_advances_v1',
          'bachelor_hostel_settings_v1',
          'bachelor_home_branding_v1',
        ]

        localKeys.forEach((key) => {
          try {
            const raw = localStorage.getItem(key)
            backupData.tables[key] = raw ? JSON.parse(raw) : null
          } catch {
            backupData.tables[key] = null
          }
        })
      }

      const dhakaClock = now.toLocaleTimeString('en-GB', {
        timeZone: 'Asia/Dhaka',
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
      }).replace(':', '')
      const filename = `Bachelor_Home_ERP_FullBackup_${dhakaDate}_${dhakaClock}.json`

      downloadSystemJsonBackup(backupData, filename)
      return { success: true, filename }
    } catch (err: any) {
      console.error('Failed to generate full backup:', err)
      alert('সিস্টেম ব্যাকআপ তৈরিতে সমস্যা হয়েছে: ' + (err.message || 'অজ্ঞাত ত্রুটি'))
      return { success: false }
    } finally {
      setIsExporting(false)
    }
  }

  return {
    generateFullBackup,
    isExporting,
  }
}
