import { describe, it, expect } from 'vitest'
import { canUserReviewExpense } from '@/features/expenses/ExpenseListPage'

describe('expenseApprovalGuard.test.ts - Expense Review & Maker-Checker Guard', () => {
  it('allows SUPER_ADMIN to review any pending expense', () => {
    expect(
      canUserReviewExpense({
        role: 'SUPER_ADMIN',
        userId: 'usr-super',
        paidBy: 'usr-mgr',
        hasApproveOption: false,
      })
    ).toBe(true)

    expect(
      canUserReviewExpense({
        role: 'SUPER_ADMIN',
        userId: 'usr-super',
        paidBy: 'usr-super',
        hasApproveOption: true,
      })
    ).toBe(true)
  })

  it('blocks MANAGER, ACCOUNTANT, AUDITOR, and BOARDER even if approve_expense override is true', () => {
    for (const role of ['MANAGER', 'ACCOUNTANT', 'AUDITOR', 'MEAL_OPERATOR', 'BOARDER', null]) {
      expect(
        canUserReviewExpense({
          role,
          userId: 'usr-1',
          paidBy: 'usr-2',
          hasApproveOption: true,
        })
      ).toBe(false)
    }
  })

  it('allows ADMIN to review another user’s expense only when approve_expense option is enabled', () => {
    expect(
      canUserReviewExpense({
        role: 'ADMIN',
        userId: 'usr-admin',
        paidBy: 'usr-mgr',
        hasApproveOption: true,
      })
    ).toBe(true)

    expect(
      canUserReviewExpense({
        role: 'ADMIN',
        userId: 'usr-admin',
        paidBy: 'usr-mgr',
        hasApproveOption: false,
      })
    ).toBe(false)
  })

  it('prevents non-SUPER_ADMIN (e.g., ADMIN) from approving their own entered expense (Maker-Checker)', () => {
    expect(
      canUserReviewExpense({
        role: 'ADMIN',
        userId: 'usr-admin',
        paidBy: 'usr-admin',
        hasApproveOption: true,
      })
    ).toBe(false)
  })
})
