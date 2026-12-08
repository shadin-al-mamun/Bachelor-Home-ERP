import React, { useMemo, useState } from 'react'
import {
  useReceipts,
  isOpeningOrOfflineDepositReceipt,
  type ExtendedReceipt,
} from '@/features/billing/api/useReceipts'
import { ReceiptPrintView } from '@/features/billing/components/ReceiptPrintView'
import { decomposeReceiptAmounts } from '@/utils/receiptClassification'
import Badge from '@/components/common/Badge'
import Button from '@/components/common/Button'
import {
  formatCurrencyBn,
  formatDateBn,
  formatDhakaDate,
  formatYearMonthBn,
  getDhakaTodayStr,
} from '@/utils/date'
import { Calendar, Printer, Receipt } from 'lucide-react'

interface BoarderLedgerReceiptsSectionProps {
  boarderId: string
}

const PAYMENT_METHOD_LABEL: Record<string, string> = {
  CASH: 'নগদ ক্যাশ',
  MFS: 'মোবাইল ব্যাংকিং (MFS)',
  BANK_TRANSFER: 'ব্যাংক ট্রান্সফার',
  ADJUSTMENT: 'জামানত সমন্বয়',
}

function getReceiptMonthKey(receipt: ExtendedReceipt): string {
  const rawDate = receipt.receipt_date || receipt.created_at
  if (!rawDate) return ''
  const formatted = formatDhakaDate(rawDate, 'YYYY-MM')
  if (/^\d{4}-\d{2}$/.test(formatted)) return formatted
  return rawDate.slice(0, 7)
}

export const BoarderLedgerReceiptsSection: React.FC<BoarderLedgerReceiptsSectionProps> = ({
  boarderId,
}) => {
  const currentMonth = useMemo(() => getDhakaTodayStr().slice(0, 7), [])
  const [selectedMonth, setSelectedMonth] = useState<string>(currentMonth)
  const [printReceipt, setPrintReceipt] = useState<ExtendedReceipt | null>(null)

  const { data: receipts = [], isLoading } = useReceipts({ boarderId })

  const availableMonths = useMemo(() => {
    const monthSet = new Set<string>([currentMonth])
    receipts.forEach((r) => {
      const m = getReceiptMonthKey(r)
      if (/^\d{4}-\d{2}$/.test(m)) {
        monthSet.add(m)
      }
    })
    return Array.from(monthSet).sort().reverse()
  }, [receipts, currentMonth])

  const filteredReceipts = useMemo(() => {
    if (selectedMonth === 'ALL') return receipts
    return receipts.filter((r) => getReceiptMonthKey(r) === selectedMonth)
  }, [receipts, selectedMonth])

  const filteredStats = useMemo(() => {
    const valid = filteredReceipts.filter((r) => !r.is_void)
    let totalAmount = 0
    let regularAmount = 0
    let depositAmount = 0

    valid.forEach((r) => {
      const amt = Number(r.amount) || 0
      totalAmount += amt
      const breakdown = decomposeReceiptAmounts(r)
      regularAmount += breakdown.regularAmount + breakdown.adjustmentAmount
      depositAmount += breakdown.depositAmount
    })

    return {
      count: valid.length,
      totalAmount,
      regularAmount,
      depositAmount,
    }
  }, [filteredReceipts])

  const lifetimeStats = useMemo(() => {
    const valid = receipts.filter((r) => !r.is_void)
    return {
      count: valid.length,
      totalAmount: valid.reduce((sum, r) => sum + (Number(r.amount) || 0), 0),
    }
  }, [receipts])

  return (
    <div className="glass-card rounded-2xl border border-slate-800 overflow-hidden">
      {/* Header with Month Filter & Counts */}
      <div className="p-4 border-b border-slate-800 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="space-y-1.5">
          <h3 className="text-sm font-semibold text-white flex items-center gap-2">
            <Receipt className="w-4 h-4 text-primary-400" />
            আদায়কৃত মানি রিসিপ্ট তালিকা (জমা ও রিসিপ্ট ইতিহাস)
          </h3>
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="px-2.5 py-1 rounded-lg bg-emerald-500/10 border border-emerald-500/20 text-emerald-300 font-semibold">
              {selectedMonth === 'ALL' ? 'সর্বমোট' : formatYearMonthBn(selectedMonth)}: {filteredStats.count} টি রিসিপ্ট •{' '}
              {formatCurrencyBn(filteredStats.totalAmount)}
            </span>
            {filteredStats.depositAmount > 0 && filteredStats.regularAmount > 0 && (
              <span className="px-2.5 py-1 rounded-lg bg-slate-800/80 border border-slate-700 text-slate-300 text-[11px]">
                নিয়মিত বিল: {formatCurrencyBn(filteredStats.regularAmount)} • জামানত: {formatCurrencyBn(filteredStats.depositAmount)}
              </span>
            )}
            {selectedMonth !== 'ALL' && (
              <span className="px-2.5 py-1 rounded-lg bg-slate-900 border border-slate-800 text-slate-400 text-[11px]">
                সর্বমোট (সব মাস): {lifetimeStats.count} টি রিসিপ্ট • {formatCurrencyBn(lifetimeStats.totalAmount)}
              </span>
            )}
          </div>
        </div>

        {/* Month Filter Dropdown */}
        <div className="flex items-center gap-2 shrink-0">
          <label
            htmlFor="boarder-receipts-month-filter"
            className="text-xs text-slate-400 flex items-center gap-1.5"
          >
            <Calendar className="w-3.5 h-3.5 text-primary-400" />
            <span>মাস ফিল্টার:</span>
          </label>
          <select
            id="boarder-receipts-month-filter"
            aria-label="মাস অনুযায়ী রিসিপ্ট ফিল্টার"
            value={selectedMonth}
            onChange={(e) => setSelectedMonth(e.target.value)}
            className="px-3 py-1.5 rounded-xl bg-slate-950 border border-slate-700 text-white text-xs font-medium focus:outline-none focus:border-primary-500 cursor-pointer"
          >
            {availableMonths.map((ym) => (
              <option key={ym} value={ym}>
                {formatYearMonthBn(ym)}
                {ym === currentMonth ? ' (চলতি মাস)' : ''}
              </option>
            ))}
            <option value="ALL">সব মাস (সর্বমোট)</option>
          </select>
        </div>
      </div>

      {/* Table */}
      <div className="overflow-x-auto">
        {isLoading ? (
          <div className="py-8 text-center text-xs text-slate-400">রিসিপ্ট তালিকা লোড হচ্ছে...</div>
        ) : (
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-slate-800 bg-slate-900/80 text-slate-400 uppercase">
                <th className="py-3 px-4">রশিদ নং</th>
                <th className="py-3 px-4">জমার তারিখ</th>
                <th className="py-3 px-4">খাতসমূহ ও বিবরণ</th>
                <th className="py-3 px-4">মাধ্যম ও একাউন্ট</th>
                <th className="py-3 px-4 text-right">জমাকৃত টাকা</th>
                <th className="py-3 px-4 text-center">স্ট্যাটাস</th>
                <th className="py-3 px-4 text-right">ভাউচার</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/60">
              {filteredReceipts.length > 0 ? (
                filteredReceipts.map((rc) => {
                  const lineItems = rc.items || []
                  const isOpening = isOpeningOrOfflineDepositReceipt(rc)

                  return (
                    <tr
                      key={rc.id}
                      className={`hover:bg-slate-800/30 transition-colors ${rc.is_void ? 'opacity-60 bg-rose-500/5' : ''}`}
                    >
                      <td className="py-3 px-4">
                        <span className="font-mono font-bold text-white block">{rc.receipt_number}</span>
                        {isOpening && (
                          <span className="inline-block mt-0.5 px-1.5 py-0.5 rounded bg-cyan-500/10 border border-cyan-500/20 text-cyan-300 text-[10px]">
                            প্রারম্ভিক জামানত
                          </span>
                        )}
                      </td>
                      <td className="py-3 px-4 text-slate-300 whitespace-nowrap">
                        {formatDateBn(rc.receipt_date || rc.created_at)}
                      </td>
                      <td className="py-3 px-4">
                        {lineItems.length > 0 ? (
                          <div className="flex flex-wrap gap-1.5">
                            {lineItems.map((it, idx) => (
                              <span
                                key={it.id || idx}
                                className="px-2 py-0.5 rounded-md bg-slate-800/90 border border-slate-700 text-slate-200 text-[11px]"
                              >
                                {it.head_name || it.head_code}:{' '}
                                <strong className="text-emerald-300 font-mono">
                                  {formatCurrencyBn(it.amount)}
                                </strong>
                              </span>
                            ))}
                          </div>
                        ) : (
                          <span className="text-slate-400">
                            {rc.remarks || rc.transaction_reference || 'বিল পরিশোধ'}
                          </span>
                        )}
                      </td>
                      <td className="py-3 px-4">
                        <span className="font-medium text-slate-200 block">
                          {PAYMENT_METHOD_LABEL[rc.payment_method] || rc.payment_method}
                        </span>
                        <span className="text-[11px] text-slate-400">
                          {rc.account_name || '—'}
                          {rc.transaction_reference ? ` • ${rc.transaction_reference}` : ''}
                        </span>
                      </td>
                      <td className="py-3 px-4 text-right font-mono font-bold">
                        <span className={rc.is_void ? 'line-through text-slate-500' : 'text-emerald-400'}>
                          {formatCurrencyBn(rc.amount)}
                        </span>
                      </td>
                      <td className="py-3 px-4 text-center">
                        {rc.is_void ? (
                          <Badge status="VOID" variant="subtle" showDot>
                            বাতিল
                          </Badge>
                        ) : (
                          <Badge status="PAID" variant="subtle" showDot>
                            বৈধ
                          </Badge>
                        )}
                      </td>
                      <td className="py-3 px-4 text-right">
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => setPrintReceipt(rc)}
                          className="h-7 px-2.5 text-xs text-slate-300 hover:text-white"
                          title="ভাউচার দেখুন ও প্রিন্ট করুন"
                        >
                          <Printer className="w-3.5 h-3.5 mr-1 text-primary-400" />
                          প্রিন্ট
                        </Button>
                      </td>
                    </tr>
                  )
                })
              ) : (
                <tr>
                  <td colSpan={7} className="py-8 text-center text-slate-500">
                    {selectedMonth === 'ALL'
                      ? 'এই বর্ডারের কোনো মানি রিসিপ্ট রেকর্ড পাওয়া যায়নি।'
                      : `${formatYearMonthBn(selectedMonth)} মাসে এই বর্ডারের কোনো মানি রিসিপ্ট পাওয়া যায়নি।`}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        )}
      </div>

      {/* Receipt Print Modal */}
      <ReceiptPrintView
        isOpen={Boolean(printReceipt)}
        onClose={() => setPrintReceipt(null)}
        receipt={printReceipt}
      />
    </div>
  )
}
