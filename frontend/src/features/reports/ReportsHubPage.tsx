import React, { useState, useMemo, useEffect, useRef } from 'react'
import {
  FileText,
  Calendar,
  TrendingUp,
  Receipt,
  PieChart,
  Building2,
  BookOpen,
  UserCheck,
  CheckCircle2,
  AlertTriangle,
  ArrowUpRight,
  ArrowRightLeft,
  Clock,
  Shield,
  Trash2,
  Award,
  Search,
  FileSpreadsheet,
  UtensilsCrossed,
  Download,
} from 'lucide-react'
import { useSearchParams } from 'react-router-dom'
import { useAuthStore } from '@/app/store/useAuthStore'
import { useSystemBackup } from './api/useSystemBackup'
import type { ReportId, ReportFilterState, CustomReportExportHandlers } from './types'
import { ALL_REPORTS, REPORT_CATEGORIES } from './reportDefinitions'
import { useReportsData } from './api/useReportsData'
import { toDhakaDateKey } from './utils/reportCalculations'
import { ReportFilterBar } from './components/ReportFilterBar'
import { ReportTableRenderer } from './components/ReportTableRenderer'
import { ExportActions } from './components/ExportActions'
import { MonthlyCollectionSheetModal } from './components/MonthlyCollectionSheetModal'
import { MonthlyMealSheetModal } from './components/MonthlyMealSheetModal'
import { getReportExportData } from './reportExportData'
import {
  type ExportMetadata,
  exportToExcel,
  triggerBrowserPrint,
} from '../../lib/exportUtils'
import { exportStructuredTableToBengaliPDF } from './utils/htmlReportPdfExport'

// Helper icon mapper
const REPORT_ICONS: Record<string, React.ElementType> = {
  Calendar,
  TrendingUp,
  FileText,
  Receipt,
  PieChart,
  Building2,
  BookOpen,
  UserCheck,
  CheckCircle2,
  AlertTriangle,
  ArrowUpRight,
  ArrowRightLeft,
  Clock,
  Shield,
  Trash2,
  Award,
  FileSpreadsheet,
  UtensilsCrossed,
}

export const ReportsHubPage: React.FC = () => {
  // Default to current month (Local date)
  const today = new Date()
  const firstDay = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-01`
  const lastDayDate = new Date(today.getFullYear(), today.getMonth() + 1, 0)
  const lastDay = `${lastDayDate.getFullYear()}-${String(lastDayDate.getMonth() + 1).padStart(2, '0')}-${String(lastDayDate.getDate()).padStart(2, '0')}`

  const [searchParams, setSearchParams] = useSearchParams()
  const { profile } = useAuthStore()
  const { generateFullBackup, isExporting: isBackupExporting } = useSystemBackup()
  const todayDhaka = toDhakaDateKey(new Date().toISOString()) || `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`
  const reportParam = searchParams.get('report') as ReportId | null
  const initialReportId: ReportId =
    reportParam && ALL_REPORTS.some((r) => r.id === reportParam)
      ? reportParam
      : 'DAILY_INCOME_EXPENSE'

  const [activeReportId, setActiveReportId] = useState<ReportId>(initialReportId)
  const [selectedCategory, setSelectedCategory] = useState<string>('ALL')
  const [searchQuery, setSearchQuery] = useState('')
  const [isExporting, setIsExporting] = useState(false)
  const customExportRef = useRef<CustomReportExportHandlers | null>(null)
  const [isMonthlySheetModalOpen, setIsMonthlySheetModalOpen] = useState<boolean>(() => {
    return (
      searchParams.get('openMonthlySheet') === 'true' ||
      searchParams.get('openSheetModal') === 'true'
    )
  })
  const [isMonthlyMealSheetModalOpen, setIsMonthlyMealSheetModalOpen] = useState<boolean>(() => {
    return (
      searchParams.get('openMonthlyMealSheet') === 'true' ||
      searchParams.get('openMealSheet') === 'true'
    )
  })

  // Synchronize URL query parameters (?report=... or sheet modals)
  useEffect(() => {
    const nextReport = searchParams.get('report') as ReportId | null
    if (nextReport && ALL_REPORTS.some((r) => r.id === nextReport)) {
      setActiveReportId(nextReport)
    }
    if (
      searchParams.get('openMonthlySheet') === 'true' ||
      searchParams.get('openSheetModal') === 'true'
    ) {
      setIsMonthlySheetModalOpen(true)
    }
    if (
      searchParams.get('openMonthlyMealSheet') === 'true' ||
      searchParams.get('openMealSheet') === 'true'
    ) {
      setIsMonthlyMealSheetModalOpen(true)
    }
  }, [searchParams])

  const handleCloseMonthlySheetModal = () => {
    setIsMonthlySheetModalOpen(false)
    if (searchParams.has('openMonthlySheet') || searchParams.has('openSheetModal')) {
      const next = new URLSearchParams(searchParams)
      next.delete('openMonthlySheet')
      next.delete('openSheetModal')
      setSearchParams(next, { replace: true })
    }
  }

  const handleCloseMonthlyMealSheetModal = () => {
    setIsMonthlyMealSheetModalOpen(false)
    if (searchParams.has('openMonthlyMealSheet') || searchParams.has('openMealSheet')) {
      const next = new URLSearchParams(searchParams)
      next.delete('openMonthlyMealSheet')
      next.delete('openMealSheet')
      setSearchParams(next, { replace: true })
    }
  }

  const [filters, setFilters] = useState<ReportFilterState>(() => {
    if (initialReportId === 'DATE_RANGE_MEAL_SUMMARY') {
      return {
        startDate: firstDay,
        endDate: todayDhaka,
        quickPeriod: 'month_to_today',
        buildingId: '',
        flatId: '',
        managerId: '',
        accountId: '',
      }
    }
    return {
      startDate: firstDay,
      endDate: lastDay,
      quickPeriod: 'this_month',
      buildingId: '',
      flatId: '',
      managerId: '',
      accountId: '',
    }
  })

  // Default Date-Range Meal Summary to month-start -> today when switching from unadjusted 'this_month'
  useEffect(() => {
    if (
      activeReportId === 'DATE_RANGE_MEAL_SUMMARY' &&
      filters.quickPeriod === 'this_month' &&
      filters.endDate > todayDhaka
    ) {
      setFilters((prev) => ({
        ...prev,
        endDate: todayDhaka,
        quickPeriod: 'month_to_today',
      }))
    }
  }, [activeReportId, filters.quickPeriod, filters.endDate, todayDhaka])

  // Query reports data
  const { data, isLoading } = useReportsData(filters)

  // Find active report details
  const activeReport = useMemo(() => {
    return ALL_REPORTS.find((r) => r.id === activeReportId) || ALL_REPORTS[0]
  }, [activeReportId])

  // Filter report list by search query and category
  const filteredReportsList = useMemo(() => {
    return ALL_REPORTS.filter((r) => {
      const matchCat = selectedCategory === 'ALL' || r.category === selectedCategory
      const query = searchQuery.toLowerCase().trim()
      const matchSearch =
        !query ||
        r.titleEn.toLowerCase().includes(query) ||
        r.titleBn.toLowerCase().includes(query) ||
        r.descriptionEn.toLowerCase().includes(query)
      return matchCat && matchSearch
    })
  }, [selectedCategory, searchQuery])

  const isSheetReport =
    activeReportId === 'MONTHLY_COLLECTION_SHEET' ||
    activeReportId === 'MONTHLY_MEAL_COUNT_SHEET'

  // Handle PDF Export
  const handleExportPDF = async () => {
    setIsExporting(true)
    try {
      // 1. If custom sheet exporter is registered (e.g. Monthly Collection / Meal Sheet), use high-fidelity HTML PDF
      if (customExportRef.current?.exportPDF) {
        await customExportRef.current.exportPDF()
        return
      }

      // 2. Native Bengali HTML-to-PDF exporter for all standard tabular reports
      const { columns, rows, summaryRow } = getReportExportData(activeReportId, data)
      if (!columns.length) return

      const filtersApplied =
        [
          filters.buildingId ? 'ভবন ফিল্টারকৃত' : '',
          filters.flatId ? 'ফ্ল্যাট ফিল্টারকৃত' : '',
          filters.managerId ? 'ম্যানেজার ফিল্টারকৃত' : '',
          filters.accountId ? 'অ্যাকাউন্ট ফিল্টারকৃত' : '',
        ]
          .filter(Boolean)
          .join(', ') || 'সকল সিস্টেম ডেটা (All Data)'

      await exportStructuredTableToBengaliPDF({
        filename: `${activeReport.id.toLowerCase()}_${filters.startDate}_to_${filters.endDate}`,
        titleBn: activeReport.titleBn,
        titleEn: activeReport.titleEn,
        dateRange: `${filters.startDate} থেকে ${filters.endDate}`,
        filtersApplied,
        columns,
        rows,
        summaryRow,
      })
    } finally {
      setIsExporting(false)
    }
  }

  // Handle Excel Export
  const handleExportExcel = async () => {
    setIsExporting(true)
    try {
      // 1. If custom sheet exporter is registered, use high-fidelity Excel template
      if (customExportRef.current?.exportExcel) {
        await customExportRef.current.exportExcel()
        return
      }

      // 2. Standard table Excel fallback
      const { columns, rows, summaryRow } = getReportExportData(activeReportId, data)
      if (!columns.length) return

      const meta: ExportMetadata = {
        reportTitle: `${activeReport.titleEn} (${activeReport.titleBn})`,
        dateRange: `${filters.startDate} to ${filters.endDate}`,
        filtersApplied: [
          filters.buildingId ? 'Building Filtered' : '',
          filters.managerId ? 'Manager Filtered' : '',
        ]
          .filter(Boolean)
          .join(', ') || 'All Records',
      }
      await exportToExcel(
        activeReport.id.toLowerCase(),
        columns,
        rows,
        meta,
        summaryRow
      )
    } finally {
      setIsExporting(false)
    }
  }

  // Handle Print
  const handlePrint = () => {
    if (customExportRef.current?.print) {
      customExportRef.current.print()
    } else {
      triggerBrowserPrint()
    }
  }

  return (
    <div className="min-h-screen text-slate-100 p-4 md:p-6 lg:p-8 max-w-[1700px] mx-auto">
      {/* 1. Header Banner */}
      <div className="no-print flex flex-col md:flex-row md:items-center justify-between gap-4 mb-6">
        <div>
          <div className="flex items-center gap-2 mb-1">
            <span className="px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-indigo-500/10 text-indigo-400 border border-indigo-500/20">
              PRD SECTION 7 • 16 OPERATIONAL & FINANCIAL REPORTS
            </span>
          </div>
          <h1 className="text-2xl md:text-3xl font-extrabold text-white tracking-tight flex items-center gap-2.5">
            <FileText className="w-8 h-8 text-indigo-400" />
            <span>রিপোর্ট ও অডিট হাব</span>
            <span className="text-slate-500 font-light text-xl">| Reports Center</span>
          </h1>
          <p className="text-xs md:text-sm text-slate-400 mt-1">
            হিসাব, নগদ তহবিল, ফ্ল্যাট খরচ, বকেয়া এবং ম্যানেজার কমপ্লায়েন্সের সম্পূর্ণ ১৬টি অডিট রিপোর্ট
          </p>
        </div>

        {/* Export Toolbar */}
        <div className="flex flex-wrap items-center gap-2.5">
          {profile?.role === 'SUPER_ADMIN' && (
            <button
              type="button"
              onClick={generateFullBackup}
              disabled={isBackupExporting}
              className="px-3.5 py-2 rounded-xl text-xs font-bold bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-500 hover:to-teal-500 text-white shadow-lg shadow-emerald-600/25 flex items-center gap-1.5 transition-all cursor-pointer disabled:opacity-50"
              title="পুরো সফটওয়্যারের সকল টেবিল ও ডেটা এক ক্লিকে ব্যাকআপ ফাইল হিসেবে ডাউনলোড করুন"
            >
              <Download className="w-3.5 h-3.5" />
              <span>{isBackupExporting ? 'ব্যাকআপ হচ্ছে...' : 'সম্পূর্ণ ডেটাবেজ ব্যাকআপ (.json)'}</span>
            </button>
          )}

          <ExportActions
            onPrint={handlePrint}
            onExportPDF={handleExportPDF}
            onExportExcel={handleExportExcel}
            isExporting={isExporting}
          />
        </div>
      </div>

      {/* 2. Category Tabs & Search Bar */}
      <div className="no-print glass-panel p-3 rounded-2xl mb-6 flex flex-col lg:flex-row items-center justify-between gap-4 border border-slate-800">
        <div className="flex flex-wrap items-center gap-1.5 w-full lg:w-auto">
          <button
            type="button"
            onClick={() => setSelectedCategory('ALL')}
            className={`px-3 py-1.5 rounded-xl text-xs font-semibold transition-all duration-150 ${
              selectedCategory === 'ALL'
                ? 'bg-indigo-600 text-white shadow-lg shadow-indigo-600/30'
                : 'bg-slate-800/80 text-slate-300 hover:bg-slate-700'
            }`}
          >
            সব রিপোর্ট / All ({ALL_REPORTS.length})
          </button>
          {REPORT_CATEGORIES.map((cat) => {
            const count = ALL_REPORTS.filter((r) => r.category === cat.id).length
            const isSelected = selectedCategory === cat.id
            return (
              <button
                key={cat.id}
                type="button"
                onClick={() => setSelectedCategory(cat.id)}
                className={`px-3 py-1.5 rounded-xl text-xs font-semibold transition-all duration-150 ${
                  isSelected
                    ? 'bg-indigo-600 text-white shadow-lg shadow-indigo-600/30'
                    : 'bg-slate-800/80 text-slate-300 hover:bg-slate-700'
                }`}
              >
                {cat.titleBn} ({count})
              </button>
            )
          })}
        </div>

        <div className="relative w-full lg:w-72">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            placeholder="রিপোর্ট খুঁজুন... (Search report)"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="w-full pl-9 pr-3 py-1.5 text-xs bg-slate-900/90 border border-slate-700/80 rounded-xl text-slate-200 placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/50"
          />
        </div>
      </div>

      {/* 3. Main Reporting Workspace (Sidebar + Table) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Left Navigation Pills (3 cols) */}
        <div className="no-print lg:col-span-3 space-y-2 max-h-[850px] overflow-y-auto pr-1">
          {filteredReportsList.map((r, index) => {
            const Icon = REPORT_ICONS[r.icon] || FileText
            const isActive = r.id === activeReportId
            return (
              <button
                key={r.id}
                type="button"
                onClick={() => setActiveReportId(r.id)}
                className={`w-full text-left p-3 rounded-xl border transition-all duration-150 flex items-start gap-3 ${
                  isActive
                    ? 'bg-indigo-600/20 border-indigo-500/80 shadow-md shadow-indigo-500/10 ring-1 ring-indigo-500/50'
                    : 'bg-slate-900/40 hover:bg-slate-800/60 border-slate-800/80 text-slate-400 hover:text-slate-200'
                }`}
              >
                <div
                  className={`p-2 rounded-lg mt-0.5 shrink-0 ${
                    isActive ? 'bg-indigo-600 text-white' : 'bg-slate-800 text-slate-400'
                  }`}
                >
                  <Icon className="w-4 h-4" />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5 mb-0.5">
                    <span className="text-[10px] font-mono text-slate-400">#{index + 1}</span>
                    <h3 className={`text-xs font-bold truncate ${isActive ? 'text-white' : 'text-slate-300'}`}>
                      {r.titleBn}
                    </h3>
                  </div>
                  <p className="text-[11px] text-slate-400 truncate">{r.titleEn}</p>
                </div>
              </button>
            )
          })}
        </div>

        {/* Right Content Area: Filter Toolbar + Data Sheet (9 cols) */}
        <div className="lg:col-span-9 space-y-4">
          {/* Active Report Header Card */}
          <div className="no-print glass-card p-4 rounded-2xl border border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <div className="flex items-center gap-2 mb-1">
                <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-indigo-950 text-indigo-300 border border-indigo-800/60">
                  {activeReport.category}
                </span>
                <span className="text-xs text-slate-400">• ID: {activeReport.id}</span>
              </div>
              <h2 className="text-lg md:text-xl font-bold text-white flex items-center gap-2">
                <span>{activeReport.titleBn}</span>
                <span className="text-slate-400 font-normal text-sm">({activeReport.titleEn})</span>
              </h2>
              <p className="text-xs text-slate-400 mt-1">{activeReport.descriptionBn}</p>
            </div>
          </div>

          {/* Global Filter Bar (Hidden for sheet reports which have their own flat/month pickers) */}
          {!isSheetReport && (
            <div className="no-print">
              <ReportFilterBar filters={filters} onChange={setFilters} />
            </div>
          )}

          {/* Printable Report Sheet */}
          <div
            className={`report-print-sheet ${
              isSheetReport
                ? 'p-0 bg-transparent border-none shadow-none print:p-0 print:m-0'
                : 'glass-card p-4 md:p-6 rounded-2xl border border-slate-800 shadow-2xl print:p-0 print:border-none print:shadow-none print:bg-white'
            }`}
          >
            {/* Print Header Banner (Only visible during print for standard reports) */}
            {!isSheetReport && (
              <div className="print-header-banner hidden">
                <h1 className="text-xl font-bold text-black">BACHELOR HOME ERP — DHAKA, BANGLADESH</h1>
                <h2 className="text-base font-semibold text-gray-800">
                  {activeReport.titleBn} ({activeReport.titleEn})
                </h2>
                <p className="text-xs text-gray-600">
                  Period: {filters.startDate} to {filters.endDate} | Generated:{' '}
                  {new Date().toLocaleString('en-GB', { timeZone: 'Asia/Dhaka' })}
                </p>
              </div>
            )}

            {/* Render Active Table */}
            <ReportTableRenderer
              reportId={activeReportId}
              data={data}
              isLoading={isLoading}
              filters={filters}
              onFiltersChange={setFilters}
              customExportRef={customExportRef}
            />
          </div>
        </div>
      </div>

      {/* Monthly Bill Collection Sheet Modal Popup */}
      <MonthlyCollectionSheetModal
        isOpen={isMonthlySheetModalOpen}
        onClose={handleCloseMonthlySheetModal}
      />

      {/* Monthly Meal Count Sheet Modal Popup */}
      <MonthlyMealSheetModal
        isOpen={isMonthlyMealSheetModalOpen}
        onClose={handleCloseMonthlyMealSheetModal}
      />
    </div>
  )
}
export default ReportsHubPage
