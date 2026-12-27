import { describe, it, expect } from 'vitest'
import {
  buildCollectibleBoardersList,
  computeRefundedAmountsFromExpenses,
} from '@/utils/depositSettlement'

describe('departedBoardersSettlement helpers', () => {
  describe('buildCollectibleBoardersList', () => {
    const sampleBoarders = [
      { id: 'b-active', full_name: 'সক্রিয় বর্ডার', boarder_code: 'BDR-101', status: 'ACTIVE' },
      { id: 'b-left-due', full_name: 'বকেয়াদার প্রস্থানকৃত', boarder_code: 'BDR-102', status: 'LEFT' },
      { id: 'b-left-clear', full_name: 'পরিশোধিত প্রস্থানকৃত', boarder_code: 'BDR-103', status: 'LEFT' },
      { id: 'b-pending', full_name: 'আবেদনকারী', boarder_code: 'BDR-104', status: 'PENDING' },
    ]

    it('includes ACTIVE boarders first and LEFT boarders with dues by default', () => {
      const result = buildCollectibleBoardersList({
        allBoarders: sampleBoarders,
        duesBoarderIdsWithDue: new Set(['b-left-due']),
      })

      expect(result.map((b) => b.id)).toEqual(['b-active', 'b-left-due'])
    })

    it('includes cleared LEFT boarder when searching or when preSelectedBoarderId matches', () => {
      const searched = buildCollectibleBoardersList({
        allBoarders: sampleBoarders,
        duesBoarderIdsWithDue: new Set(),
        searchQuery: 'BDR-103',
      })
      expect(searched.map((b) => b.id)).toContain('b-left-clear')

      const preselected = buildCollectibleBoardersList({
        allBoarders: sampleBoarders,
        duesBoarderIdsWithDue: new Set(),
        preSelectedBoarderId: 'b-left-clear',
      })
      expect(preselected.map((b) => b.id)).toContain('b-left-clear')
    })

    it('injects extraSelectedBoarder even if missing from manager-scoped list', () => {
      const result = buildCollectibleBoardersList({
        allBoarders: [sampleBoarders[0]],
        duesBoarderIdsWithDue: new Set(),
        preSelectedBoarderId: 'b-left-extra',
        extraSelectedBoarder: {
          id: 'b-left-extra',
          full_name: 'মোঃ সিরাজুল ইসলাম',
          boarder_code: 'BDR-2026-1487',
          status: 'LEFT',
        },
      })

      expect(result.map((b) => b.id)).toEqual(['b-active', 'b-left-extra'])
    })
  })

  describe('computeRefundedAmountsFromExpenses', () => {
    it('subtracts approved deposit refund vouchers while ignoring REJECTED or unrelated expenses', () => {
      const ded = computeRefundedAmountsFromExpenses(
        [
          {
            amount: 800,
            approval_status: 'APPROVED',
            description: 'বর্ডার সিরাজুল এর প্রস্থান পরবর্তী জামানত নিষ্পত্তি ও রিফান্ড [জামানত: ৳3000]',
          },
          {
            amount: 3000,
            approval_status: 'REJECTED',
            description: 'বর্ডার সিরাজুল এর জামানত রিফান্ড',
          },
          {
            amount: 1500,
            approval_status: 'APPROVED',
            description: 'দৈনিক বাজার খরচ (মাছ ও সবজি)',
          },
        ],
        3000
      )

      expect(ded.alreadyRefundedDeposit).toBe(800)
      expect(ded.alreadyRefundedAdvance).toBe(0)
    })

    it('caps refunded deposit at heldDepositCap and tracks advance refund vouchers separately', () => {
      const ded = computeRefundedAmountsFromExpenses(
        [
          {
            amount: 4000,
            approval_status: 'APPROVED',
            description: 'সিট ছাড়পত্র বাবদ জামানত রিফান্ড',
          },
          {
            amount: 500,
            approval_status: 'APPROVED',
            description: 'বর্ডার অগ্রিম জমা / অতিরিক্ত জমা রিফান্ড',
          },
        ],
        3000
      )

      expect(ded.alreadyRefundedDeposit).toBe(3000)
      expect(ded.alreadyRefundedAdvance).toBe(500)
    })
  })
})
