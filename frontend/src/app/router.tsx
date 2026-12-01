import React from 'react'
import { createBrowserRouter, Navigate, Outlet, useLocation } from 'react-router-dom'
import { useAuthStore } from './store/useAuthStore'
import { useAccessControlStore } from './store/useAccessControlStore'
import type { UserRole } from '@/types/database'
import UnauthorizedView from '@/views/auth/UnauthorizedView'

import AppLayout from '@/components/layout/AppLayout'

// Helper to map route path to ERP Menu ID for dynamic access control enforcement
export function resolveMenuIdFromPath(pathname: string): string | null {
  const cleanPath = pathname.replace(/^\/+/, '').split('?')[0].split('#')[0]

  if (cleanPath.startsWith('accommodation')) return 'accommodations'
  if (cleanPath.startsWith('boarders')) return 'boarders'
  if (cleanPath === 'billing/receipts') return 'collections'
  if (cleanPath.startsWith('billing')) return 'billing'
  if (cleanPath.startsWith('expenses')) return 'expenses'
  if (cleanPath.startsWith('finance/income') || cleanPath === 'incomes') return 'incomes'
  if (cleanPath.startsWith('finance/transfers') || cleanPath === 'transfers') return 'transfers'
  if (cleanPath.startsWith('finance/accounts') || cleanPath === 'accounts') return 'accounts'
  if (cleanPath.startsWith('cash-custody')) return 'cashbook'
  if (cleanPath === 'meals/settings' || cleanPath === 'meals/audit') return 'meal_settings'
  if (cleanPath.startsWith('meals')) return 'meals'
  if (cleanPath.startsWith('hr')) return 'hr'
  if (cleanPath.startsWith('reports')) return 'reports'
  if (cleanPath === 'settings/users' || cleanPath === 'settings') return 'governance'
  if (cleanPath === 'settings/branding') return 'branding'
  if (cleanPath === 'settings/hostel' || cleanPath === 'settings/tenant-form') return 'hostel_settings'
  if (cleanPath === 'settings/notices' || cleanPath === 'notices') return 'notices'
  if (cleanPath === 'settings/audit-logs' || cleanPath === 'audit-logs') return 'audit_logs'

  return null
}

// Lazy-loaded or placeholder route component helper
export interface ProtectedRouteProps {
  allowedRoles?: UserRole[]
  menuId?: string
  children?: React.ReactNode
}

export const ProtectedRoute: React.FC<ProtectedRouteProps> = ({ allowedRoles, menuId, children }) => {
  const { isAuthenticated, profile, isLoading } = useAuthStore()
  const location = useLocation()
  const [timedOut, setTimedOut] = React.useState(false)

  // Failsafe timer: If auth loading takes > 3.5 seconds, force unblock to prevent infinite spinner
  React.useEffect(() => {
    let timer: any = null
    if (isLoading) {
      timer = setTimeout(() => {
        setTimedOut(true)
        useAuthStore.setState({ isLoading: false, isInitialized: true })
      }, 3500)
    } else {
      setTimedOut(false)
    }
    return () => {
      if (timer) clearTimeout(timer)
    }
  }, [isLoading])

  if (isLoading && !timedOut) {
    return (
      <div className="min-h-screen bg-slate-950 flex flex-col items-center justify-center gap-3">
        <div className="w-8 h-8 rounded-full border-2 border-primary-500 border-t-transparent animate-spin" />
        <p className="text-xs text-slate-400 font-medium">নিরাপত্তা স্তর যাচাই করা হচ্ছে...</p>
      </div>
    )
  }

  if (!isAuthenticated || !profile) {
    return <Navigate to="/login" state={{ from: location }} replace />
  }

  if (profile.is_active === false) {
    return <Navigate to="/unauthorized" replace />
  }

  // APPLICANT isolation: Applicants are strictly confined to their application view
  if (profile.role === 'APPLICANT' && !location.pathname.startsWith('/portal/my-application')) {
    return <Navigate to="/portal/my-application" replace />
  }

  // Role validation
  if (allowedRoles && !allowedRoles.includes(profile.role)) {
    if (profile.role === 'BOARDER') {
      return <Navigate to="/portal/dashboard" replace />
    }
    return <Navigate to="/unauthorized" replace />
  }

  // Dynamic Menu Permission Check (Access Control)
  if (profile && profile.role !== 'SUPER_ADMIN' && profile.role !== 'BOARDER' && profile.role !== 'APPLICANT') {
    const targetMenuId = menuId || resolveMenuIdFromPath(location.pathname)
    if (targetMenuId) {
      const hasAccess = useAccessControlStore.getState().hasMenuAccess(profile.role, targetMenuId, profile.id)
      if (!hasAccess) {
        return <Navigate to="/unauthorized" replace />
      }
    }
  }

  return children ? <>{children}</> : <Outlet />
}



import OwnerDashboardPage from '@/features/dashboard/OwnerDashboardPage'
import BoarderDashboardPage from '@/features/dashboard/BoarderDashboardPage'
import LoginPage from '@/features/auth/LoginPage'
import RegisterPortal from '@/features/auth/RegisterPortal'
import ForgotPasswordPage from '@/features/auth/ForgotPasswordPage'
import ApplicationStatusPage from '@/features/auth/ApplicationStatusPage'

import AccommodationPage from '@/features/accommodation/AccommodationPage'
import BoarderListPage from '@/features/boarders/BoarderListPage'
import BoarderDetailPage from '@/features/boarders/BoarderDetailPage'
import BoarderDuesPage from '@/features/billing/BoarderDuesPage'
import ReceiptListPage from '@/features/billing/ReceiptListPage'
import MonthlyBillGenerationPage from '@/features/billing/MonthlyBillGenerationPage'
import ExpenseListPage from '@/features/expenses/ExpenseListPage'
import IncomeListPage from '@/features/finance/IncomeListPage'
import AccountTransfersPage from '@/features/finance/AccountTransfersPage'
import FinancialAccountsPage from '@/features/finance/FinancialAccountsPage'
import ManagerCashDashboard from '@/features/cash-custody/ManagerCashDashboard'
import BoarderMealPortal from '@/features/meals/BoarderMealPortal'
import KitchenMealSummaryPage from '@/features/meals/KitchenMealSummaryPage'
import MealSettingsPage from '@/features/meals/MealSettingsPage'
import ReportsHubPage from '@/features/reports/ReportsHubPage'
import AuditLogPage from '@/features/governance/AuditLogPage'
import UserManagementPage from '@/features/governance/UserManagementPage'
import HostelSettingsPage from '@/features/settings/HostelSettingsPage'
import AccessControlPage from '@/features/governance/AccessControlPage'
import NoticesPage from '@/features/notices/NoticesPage'
import BoarderPortalDuesPage from '@/features/portal/BoarderDuesPage'
import TenantRegistrationFormPage from '@/features/settings/TenantRegistrationFormPage'
import StaffDirectoryPage from '@/features/hr/StaffDirectoryPage'
import StaffAdvancePage from '@/features/hr/StaffAdvancePage'
import PayrollPage from '@/features/hr/PayrollPage'


export const router = createBrowserRouter([
  // Public Routes
  {
    path: '/login',
    element: <LoginPage />,
  },
  {
    path: '/register',
    element: <RegisterPortal />,
  },
  {
    path: '/forgot-password',
    element: <ForgotPasswordPage />,
  },
  {
    path: '/unauthorized',
    element: <UnauthorizedView />,
  },

  // Boarder Self-Service Portal
  {
    path: '/portal',
    element: (
      <ProtectedRoute allowedRoles={['BOARDER', 'APPLICANT', 'SUPER_ADMIN', 'ADMIN']}>
        <AppLayout />
      </ProtectedRoute>
    ),
    children: [
      {
        index: true,
        element: <Navigate to="/portal/dashboard" replace />,
      },
      {
        path: 'dashboard',
        element: <BoarderDashboardPage />,
      },
      {
        path: 'my-meals',
        element: <BoarderMealPortal />,
      },
      {
        path: 'my-dues',
        element: <BoarderPortalDuesPage />,
      },
      {
        path: 'my-application',
        element: <ApplicationStatusPage />,
      },
    ],
  },

  // Staff / Admin Master ERP
  {
    path: '/',
    element: (
      <ProtectedRoute allowedRoles={['SUPER_ADMIN', 'ADMIN', 'MANAGER', 'ACCOUNTANT', 'MEAL_OPERATOR', 'AUDITOR']}>
        <AppLayout />
      </ProtectedRoute>
    ),
    children: [
      {
        index: true,
        element: <Navigate to="/dashboard" replace />,
      },
      {
        path: 'dashboard',
        element: <OwnerDashboardPage />,
      },
      {
        path: 'accommodation/*',
        element: <AccommodationPage />,
      },
      {
        path: 'boarders',
        element: <BoarderListPage />,
      },
      {
        path: 'boarders/:id',
        element: <BoarderDetailPage />,
      },
      {
        path: 'notices',
        element: <NoticesPage />,
      },
      {
        path: 'billing',
        element: <BoarderDuesPage />,
      },
      {
        path: 'billing/dues',
        element: <BoarderDuesPage />,
      },
      {
        path: 'billing/receipts',
        element: <ReceiptListPage />,
      },
      {
        path: 'billing/generate',
        element: <MonthlyBillGenerationPage />,
      },
      {
        path: 'billing/*',
        element: <BoarderDuesPage />,
      },
      {
        path: 'expenses',
        element: <ExpenseListPage />,
      },
      {
        path: 'expenses/*',
        element: <ExpenseListPage />,
      },
      {
        path: 'finance/accounts',
        element: <FinancialAccountsPage />,
      },
      {
        path: 'accounts',
        element: <FinancialAccountsPage />,
      },
      {
        path: 'finance/transfers',
        element: <AccountTransfersPage />,
      },
      {
        path: 'finance/income',
        element: <IncomeListPage />,
      },
      {
        path: 'finance/*',
        element: <FinancialAccountsPage />,
      },
      {
        path: 'incomes',
        element: <IncomeListPage />,
      },
      {
        path: 'transfers',
        element: <AccountTransfersPage />,
      },
      {
        path: 'cash-custody',
        element: <ManagerCashDashboard />,
      },
      {
        path: 'cash-custody/*',
        element: <ManagerCashDashboard />,
      },
      {
        path: 'hr',
        element: <StaffDirectoryPage />,
      },
      {
        path: 'hr/staff',
        element: <StaffDirectoryPage />,
      },
      {
        path: 'hr/advances',
        element: <StaffAdvancePage />,
      },
      {
        path: 'hr/payroll',
        element: <PayrollPage />,
      },
      {
        path: 'meals',
        element: <KitchenMealSummaryPage />,
      },
      {
        path: 'meals/my-meals',
        element: <BoarderMealPortal />,
      },
      {
        path: 'meals/settings',
        element: <MealSettingsPage />,
      },
      {
        path: 'meals/billing',
        element: <Navigate to="/billing/generate?tab=meals" replace />,
      },
      {
        path: 'meals/audit',
        element: <MealSettingsPage />,
      },
      {
        path: 'meals/*',
        element: <KitchenMealSummaryPage />,
      },
      {
        path: 'reports',
        element: <ReportsHubPage />,
      },
      {
        path: 'reports/*',
        element: <ReportsHubPage />,
      },
      {
        path: 'settings',
        element: <Navigate to="/settings/users" replace />,
      },
      {
        path: 'settings/users',
        element: <UserManagementPage />,
      },
      {
        path: 'settings/hostel',
        element: <HostelSettingsPage />,
      },
      {
        path: 'settings/branding',
        element: <HostelSettingsPage />,
      },
      {
        path: 'settings/notices',
        element: <NoticesPage />,
      },
      {
        path: 'settings/tenant-form',
        element: <TenantRegistrationFormPage />,
      },
      {
        path: 'settings/access-control',
        element: (
          <ProtectedRoute allowedRoles={['SUPER_ADMIN']}>
            <AccessControlPage />
          </ProtectedRoute>
        ),
      },
      {
        path: 'settings/audit-logs',
        element: <AuditLogPage />,
      },
      {
        path: 'settings/*',
        element: <UserManagementPage />,
      },
      {
        path: 'audit-logs',
        element: <AuditLogPage />,
      },
    ],
  },

  // Fallback Catch-all
  {
    path: '*',
    element: <Navigate to="/dashboard" replace />,
  },
])
