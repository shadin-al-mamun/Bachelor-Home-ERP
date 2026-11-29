import { describe, it, expect } from 'vitest'
import { resolveMenuIdFromPath } from '@/app/router'
import { useAccessControlStore } from '@/app/store/useAccessControlStore'

describe('Route Access Control Guard & Dynamic Menu Resolution', () => {
  it('correctly maps URL paths to their respective ERP menu IDs', () => {
    expect(resolveMenuIdFromPath('/expenses')).toBe('expenses')
    expect(resolveMenuIdFromPath('/expenses/123')).toBe('expenses')
    expect(resolveMenuIdFromPath('/finance/accounts')).toBe('accounts')
    expect(resolveMenuIdFromPath('/accounts')).toBe('accounts')
    expect(resolveMenuIdFromPath('/cash-custody')).toBe('cashbook')
    expect(resolveMenuIdFromPath('/billing/receipts')).toBe('collections')
    expect(resolveMenuIdFromPath('/billing/generate')).toBe('billing')
    expect(resolveMenuIdFromPath('/billing/dues')).toBe('billing')
    expect(resolveMenuIdFromPath('/meals/settings')).toBe('meal_settings')
    expect(resolveMenuIdFromPath('/meals')).toBe('meals')
    expect(resolveMenuIdFromPath('/hr/staff')).toBe('hr')
    expect(resolveMenuIdFromPath('/hr/payroll')).toBe('hr')
    expect(resolveMenuIdFromPath('/settings/users')).toBe('governance')
    expect(resolveMenuIdFromPath('/settings/notices')).toBe('notices')
    expect(resolveMenuIdFromPath('/settings/audit-logs')).toBe('audit_logs')
    expect(resolveMenuIdFromPath('/accommodation')).toBe('accommodations')
    expect(resolveMenuIdFromPath('/boarders')).toBe('boarders')
    expect(resolveMenuIdFromPath('/dashboard')).toBe(null)
  })

  it('correctly enforces manager custom access for restricted routes', () => {
    const store = useAccessControlStore.getState()
    const managerId = 'mgr-test-route-1'

    // Super Admin always has access to all menus
    expect(store.hasMenuAccess('SUPER_ADMIN', 'expenses', 'any-id')).toBe(true)

    // Manager has default access to expenses
    expect(store.hasMenuAccess('MANAGER', 'expenses', managerId)).toBe(true)

    // Turn off expenses for this manager specifically
    store.toggleMenuForUser(managerId, 'expenses', 'MANAGER', false)
    expect(store.hasMenuAccess('MANAGER', 'expenses', managerId)).toBe(false)

    // Other manager still has access
    expect(store.hasMenuAccess('MANAGER', 'expenses', 'mgr-test-other')).toBe(true)
  })

  it('guarantees manager, admin, and meal operator have access to kitchen & meals routes', () => {
    const store = useAccessControlStore.getState()
    const mealsMenuId = resolveMenuIdFromPath('/meals')
    expect(mealsMenuId).toBe('meals')

    // Manager must have access to /meals
    expect(store.hasMenuAccess('MANAGER', mealsMenuId!)).toBe(true)
    // Backward-compat alias also works
    expect(store.hasMenuAccess('MANAGER', 'kitchen')).toBe(true)

    // Admin & Meal Operator must also have access to /meals
    expect(store.hasMenuAccess('ADMIN', mealsMenuId!)).toBe(true)
    expect(store.hasMenuAccess('MEAL_OPERATOR', mealsMenuId!)).toBe(true)

    // Meal settings access
    const settingsMenuId = resolveMenuIdFromPath('/meals/settings')
    expect(settingsMenuId).toBe('meal_settings')
    expect(store.hasMenuAccess('MANAGER', settingsMenuId!)).toBe(true)
    expect(store.hasMenuAccess('ADMIN', settingsMenuId!)).toBe(true)
    expect(store.hasMenuAccess('MEAL_OPERATOR', settingsMenuId!)).toBe(true)
  })
})
