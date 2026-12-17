import { describe, it, expect } from 'vitest'
import {
  isManagerToOwnerAccountTransfer,
  buildOwnerDepositReportRows,
  type ReportAccountTransferInput,
} from '../../features/reports/utils/reportCalculations'
import { getReportExportData } from '../../features/reports/reportExportData'

describe('Owner Deposit Report (Transfers + Legacy Owner Deposits)', () => {
  describe('isManagerToOwnerAccountTransfer', () => {
    it('includes Manager Cash Drawer -> Hostel Main / Owner / Bank / MFS transfers', () => {
      const mgrToMain: ReportAccountTransferInput = {
        id: 'tr-1',
        from_account_id: 'acc-mgr-1',
        to_account_id: 'acc-main-1',
        from_account: {
          id: 'acc-mgr-1',
          account_name: 'ম্যানেজার ক্যাশ ড্রয়ার (বিথীকা)',
          account_type: 'CASH_MANAGER',
        },
        to_account: {
          id: 'acc-main-1',
          account_name: 'Hostel Main Account (মেইন একাউন্ট)',
          account_type: 'CASH_OWNER',
        },
      }
      const mgrToBank: ReportAccountTransferInput = {
        id: 'tr-2',
        from_account_id: 'acc-mgr-2',
        to_account_id: 'acc-bank-1',
        from_account: {
          id: 'acc-mgr-2',
          account_name: 'Shift Drawer',
          account_number: 'MGR-CASH-01',
        },
        to_account: {
          id: 'acc-bank-1',
          account_name: 'DBBL Hostel Account',
          account_type: 'BANK',
        },
      }
      const mgrToMfs: ReportAccountTransferInput = {
        id: 'tr-3',
        from_account_id: 'acc-mgr-1',
        to_account_id: 'acc-mfs-1',
        from_account: {
          id: 'acc-mgr-1',
          account_name: 'Manager Cash Box',
          assigned_manager_id: 'mgr-1',
        },
        to_account: {
          id: 'acc-mfs-1',
          account_name: 'bKash Merchant',
          account_type: 'MFS',
        },
      }

      expect(isManagerToOwnerAccountTransfer(mgrToMain)).toBe(true)
      expect(isManagerToOwnerAccountTransfer(mgrToBank)).toBe(true)
      expect(isManagerToOwnerAccountTransfer(mgrToMfs)).toBe(true)
    })

    it('excludes Main -> Manager replenishments, Manager -> Manager handovers, and same-account transfers', () => {
      const mainToMgr: ReportAccountTransferInput = {
        id: 'tr-replenish',
        from_account_id: 'acc-main',
        to_account_id: 'acc-mgr',
        from_account: {
          id: 'acc-main',
          account_name: 'Hostel Main Account',
          account_type: 'CASH_OWNER',
        },
        to_account: {
          id: 'acc-mgr',
          account_name: 'Manager Cash Drawer',
          account_type: 'CASH_MANAGER',
        },
      }

      const mgrToMgr: ReportAccountTransferInput = {
        id: 'tr-handover',
        from_account_id: 'acc-mgr-1',
        to_account_id: 'acc-mgr-2',
        from_account: {
          id: 'acc-mgr-1',
          account_name: 'Manager Cash Drawer A',
          account_type: 'CASH_MANAGER',
        },
        to_account: {
          id: 'acc-mgr-2',
          account_name: 'Manager Cash Drawer B',
          account_type: 'CASH_MANAGER',
        },
      }

      const selfTransfer: ReportAccountTransferInput = {
        id: 'tr-self',
        from_account_id: 'acc-mgr-1',
        to_account_id: 'acc-mgr-1',
        from_account: {
          id: 'acc-mgr-1',
          account_name: 'Manager Cash Drawer A',
          account_type: 'CASH_MANAGER',
        },
        to_account: {
          id: 'acc-mgr-1',
          account_name: 'Manager Cash Drawer A',
          account_type: 'CASH_MANAGER',
        },
      }

      expect(isManagerToOwnerAccountTransfer(mainToMgr)).toBe(false)
      expect(isManagerToOwnerAccountTransfer(mgrToMgr)).toBe(false)
      expect(isManagerToOwnerAccountTransfer(selfTransfer)).toBe(false)
    })
  })

  describe('buildOwnerDepositReportRows', () => {
    const profileNameMap = new Map<string, string>([
      ['mgr-enamul', 'মোঃ এনামুল হক'],
      ['mgr-anis', 'এস এম আনিসুজ্জামান'],
      ['owner-imran', 'আল ইমরান'],
    ])

    const sampleTransfers: ReportAccountTransferInput[] = [
      {
        id: 'tr-approved',
        transfer_number: 'TRF-000101',
        from_account_id: 'acc-mgr-enamul',
        to_account_id: 'acc-main',
        amount: 25000,
        transfer_date: '2026-12-15',
        created_at: '2026-12-15T06:00:00Z',
        reference: 'Imran vai ke joma',
        status: 'APPROVED',
        created_by: 'mgr-enamul',
        reviewed_by: 'owner-imran',
        reviewed_at: '2026-12-15T10:00:00Z',
        from_account: {
          id: 'acc-mgr-enamul',
          account_name: 'ম্যানেজার ক্যাশ ড্রয়ার (বিথীকা)',
          account_type: 'CASH_MANAGER',
          assigned_manager_id: 'mgr-enamul',
        },
        to_account: {
          id: 'acc-main',
          account_name: 'Hostel Main Account (মেইন একাউন্ট)',
          account_type: 'CASH_OWNER',
        },
      },
      {
        id: 'tr-pending',
        transfer_number: 'TRF-000102',
        from_account_id: 'acc-mgr-anis',
        to_account_id: 'acc-main',
        amount: 10000,
        transfer_date: '2026-12-16',
        created_at: '2026-12-16T08:00:00Z',
        reference: 'Hand cash',
        status: 'PENDING',
        created_by: 'mgr-anis',
        from_account: {
          id: 'acc-mgr-anis',
          account_name: 'Manager Cash Box',
          account_type: 'CASH_MANAGER',
        },
        to_account: {
          id: 'acc-main',
          account_name: 'Hostel Main Account (মেইন একাউন্ট)',
          account_type: 'CASH_OWNER',
        },
        creator: { id: 'mgr-anis', full_name: 'এস এম আনিসুজ্জামান' },
      },
      {
        id: 'tr-rejected',
        transfer_number: 'TRF-000103',
        from_account_id: 'acc-mgr-anis',
        to_account_id: 'acc-main',
        amount: 5000,
        transfer_date: '2026-12-14',
        created_at: '2026-12-14T19:00:00Z', // 2026-12-15 in Asia/Dhaka, but transfer_date is 2026-12-14
        status: 'REJECTED',
        created_by: 'mgr-anis',
        reviewer: { id: 'owner-imran', full_name: 'আল ইমরান' },
        from_account: {
          id: 'acc-mgr-anis',
          account_name: 'Manager Cash Box',
          account_type: 'CASH_MANAGER',
        },
        to_account: {
          id: 'acc-main',
          account_name: 'Hostel Main Account (মেইন একাউন্ট)',
          account_type: 'CASH_OWNER',
        },
      },
      {
        id: 'tr-out-of-range',
        transfer_number: 'TRF-000099',
        from_account_id: 'acc-mgr-enamul',
        to_account_id: 'acc-main',
        amount: 9999,
        transfer_date: '2026-11-30',
        status: 'APPROVED',
        created_by: 'mgr-enamul',
        from_account: {
          id: 'acc-mgr-enamul',
          account_name: 'ম্যানেজার ক্যাশ ড্রয়ার (বিথীকা)',
          account_type: 'CASH_MANAGER',
        },
        to_account: {
          id: 'acc-main',
          account_name: 'Hostel Main Account (মেইন একাউন্ট)',
          account_type: 'CASH_OWNER',
        },
      },
      {
        id: 'tr-replenish',
        transfer_number: 'TRF-000104',
        from_account_id: 'acc-main',
        to_account_id: 'acc-mgr-enamul',
        amount: 3000,
        transfer_date: '2026-12-15',
        status: 'APPROVED',
        from_account: {
          id: 'acc-main',
          account_name: 'Hostel Main Account (মেইন একাউন্ট)',
          account_type: 'CASH_OWNER',
        },
        to_account: {
          id: 'acc-mgr-enamul',
          account_name: 'ম্যানেজার ক্যাশ ড্রয়ার (বিথীকা)',
          account_type: 'CASH_MANAGER',
        },
      },
    ]

    it('normalizes transfer statuses, resolves names via profileNameMap & joins, deduplicates by depositNumber, and honors date range', () => {
      const legacyDeposits = [
        {
          id: 'dep-1',
          deposit_number: 'TRF-000101', // Duplicate number should win from owner_deposits and skip transfer copy
          created_at: '2026-12-15T12:00:00Z',
          manager_id: 'mgr-enamul',
          from_account_id: 'acc-mgr-enamul',
          to_account_id: 'acc-main',
          amount: 25000,
          payment_method: 'CASH',
          transaction_reference: 'LEGACY-DUP',
          status: 'CONFIRMED',
          confirmed_by: 'owner-imran',
          confirmed_at: '2026-12-15T13:00:00Z',
        },
      ]

      const rows = buildOwnerDepositReportRows({
        rawOwnerDeposits: legacyDeposits,
        rawTransfers: sampleTransfers,
        profileNameMap,
        startDate: '2026-12-01',
        endDate: '2026-12-31',
      })

      expect(rows).toHaveLength(3)
      // Sorted descending by date
      expect(rows.map((r) => r.depositNumber)).toEqual(['TRF-000102', 'TRF-000101', 'TRF-000103'])

      // Duplicate entry came from legacyDeposits (only once)
      expect(rows[1].transactionRef).toBe('LEGACY-DUP')
      expect(rows[1].managerName).toBe('মোঃ এনামুল হক')
      expect(rows[1].confirmedBy).toBe('আল ইমরান')
      expect(rows[1].status).toBe('CONFIRMED')

      // PENDING transfer resolved creator via join
      expect(rows[0].status).toBe('PENDING')
      expect(rows[0].managerName).toBe('এস এম আনিসুজ্জামান')
      expect(rows[0].confirmedBy).toBe('অপেক্ষমাণ')
      expect(rows[0].confirmedAt).toBe('—')

      // REJECTED transfer resolved manager via profileNameMap and reviewer via join
      expect(rows[2].status).toBe('REJECTED')
      expect(rows[2].managerName).toBe('এস এম আনিসুজ্জামান')
      expect(rows[2].confirmedBy).toBe('আল ইমরান')
    })

    it('converts APPROVED transfers to CONFIRMED and filters by managerId and accountId', () => {
      const enamulRows = buildOwnerDepositReportRows({
        rawOwnerDeposits: [],
        rawTransfers: sampleTransfers,
        profileNameMap,
        startDate: '2026-12-01',
        endDate: '2026-12-31',
        managerId: 'mgr-enamul',
      })

      expect(enamulRows).toHaveLength(1)
      expect(enamulRows[0].depositNumber).toBe('TRF-000101')
      expect(enamulRows[0].status).toBe('CONFIRMED')
      expect(enamulRows[0].managerName).toBe('মোঃ এনামুল হক')
      expect(enamulRows[0].confirmedBy).toBe('আল ইমরান')

      const anisAccountRows = buildOwnerDepositReportRows({
        rawOwnerDeposits: [],
        rawTransfers: sampleTransfers,
        profileNameMap,
        startDate: '2026-12-01',
        endDate: '2026-12-31',
        accountId: 'acc-mgr-anis',
      })

      expect(anisAccountRows).toHaveLength(2)
      expect(anisAccountRows.map((r) => r.depositNumber)).toEqual(['TRF-000102', 'TRF-000103'])
    })

    it('uses Asia/Dhaka date boundary when transfer_date is omitted and created_at is UTC late evening', () => {
      const utcNightTransfer: ReportAccountTransferInput = {
        id: 'tr-dhaka',
        transfer_number: 'TRF-DHAKA-1',
        from_account_id: 'acc-mgr-enamul',
        to_account_id: 'acc-main',
        amount: 4000,
        created_at: '2026-11-30T19:00:00Z', // 2026-12-01 01:00 AM in Asia/Dhaka
        status: 'APPROVED',
        created_by: 'mgr-enamul',
        from_account: {
          id: 'acc-mgr-enamul',
          account_name: 'Manager Cash Drawer',
          account_type: 'CASH_MANAGER',
        },
        to_account: {
          id: 'acc-main',
          account_name: 'Hostel Main Account',
          account_type: 'CASH_OWNER',
        },
      }

      const rows = buildOwnerDepositReportRows({
        rawOwnerDeposits: [],
        rawTransfers: [utcNightTransfer],
        profileNameMap,
        startDate: '2026-12-01',
        endDate: '2026-12-31',
      })

      expect(rows).toHaveLength(1)
      expect(rows[0].date).toBe('2026-12-01')
    })
  })

  describe('getReportExportData OWNER_DEPOSITS summary', () => {
    it('sums only CONFIRMED and APPROVED rows in summaryRow and excludes PENDING and REJECTED', () => {
      const exportData = getReportExportData('OWNER_DEPOSITS', {
        ownerDeposits: [
          {
            depositNumber: 'TRF-101',
            date: '2026-12-15',
            managerName: 'মোঃ এনামুল হক',
            fromAccountName: 'ম্যানেজার ক্যাশ ড্রয়ার',
            toAccountName: 'Hostel Main Account',
            amount: 25000,
            paymentMethod: 'ফান্ড ট্রান্সফার',
            transactionRef: '—',
            status: 'CONFIRMED',
            confirmedBy: 'আল ইমরান',
            confirmedAt: '2026-12-15',
          },
          {
            depositNumber: 'TRF-102',
            date: '2026-12-16',
            managerName: 'এস এম আনিসুজ্জামান',
            fromAccountName: 'Manager Cash Box',
            toAccountName: 'Hostel Main Account',
            amount: 10000,
            paymentMethod: 'ফান্ড ট্রান্সফার',
            transactionRef: '—',
            status: 'PENDING',
            confirmedBy: 'অপেক্ষমাণ',
            confirmedAt: '—',
          },
          {
            depositNumber: 'TRF-103',
            date: '2026-12-14',
            managerName: 'এস এম আনিসুজ্জামান',
            fromAccountName: 'Manager Cash Box',
            toAccountName: 'Hostel Main Account',
            amount: 5000,
            paymentMethod: 'ফান্ড ট্রান্সফার',
            transactionRef: '—',
            status: 'REJECTED',
            confirmedBy: 'আল ইমরান',
            confirmedAt: '2026-12-14',
          },
          {
            depositNumber: 'TRF-104',
            date: '2026-12-17',
            managerName: 'মোঃ এনামুল হক',
            fromAccountName: 'ম্যানেজার ক্যাশ ড্রয়ার',
            toAccountName: 'DBBL Bank',
            amount: 1500,
            paymentMethod: 'BANK',
            transactionRef: 'TX-99',
            status: 'APPROVED',
            confirmedBy: 'আল ইমরান',
            confirmedAt: '2026-12-17',
          },
        ],
      })

      expect(exportData.rows).toHaveLength(4)
      expect(exportData.summaryRow?.amount).toBe(26500)
    })
  })
})
