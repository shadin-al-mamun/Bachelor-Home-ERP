import dayjs from 'dayjs'
import utc from 'dayjs/plugin/utc.js'
import timezone from 'dayjs/plugin/timezone.js'

dayjs.extend(utc)
dayjs.extend(timezone)

export const DHAKA_TIMEZONE = 'Asia/Dhaka'

/**
 * Returns current date-time in Asia/Dhaka timezone
 */
export function getDhakaNow(): dayjs.Dayjs {
  return dayjs().tz(DHAKA_TIMEZONE)
}

/**
 * Returns today's date in YYYY-MM-DD format strictly in Asia/Dhaka timezone (UTC+6)
 */
export function getDhakaTodayStr(): string {
  try {
    return new Intl.DateTimeFormat('en-CA', { timeZone: DHAKA_TIMEZONE }).format(new Date())
  } catch {
    return dayjs().tz(DHAKA_TIMEZONE).format('YYYY-MM-DD')
  }
}

/**
 * Format a date string or object into standard display format in Asia/Dhaka timezone
 */
export function formatDhakaDate(date: string | Date | dayjs.Dayjs, formatStr = 'DD MMM YYYY, hh:mm A'): string {
  if (!date) return ''
  return dayjs(date).tz(DHAKA_TIMEZONE).format(formatStr)
}

/**
 * Formats monetary amounts into Bangladeshi Taka (BDT - ৳) format
 */
export function formatBDT(amount: number | string | null | undefined): string {
  const num = Number(amount ?? 0)
  if (isNaN(num)) return '৳ 0.00'
  return new Intl.NumberFormat('en-BD', {
    style: 'currency',
    currency: 'BDT',
    currencyDisplay: 'narrowSymbol',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(num).replace('BDT', '৳')
}

export const formatDateBn = (date: string | Date | dayjs.Dayjs): string => {
  return formatDhakaDate(date, 'DD MMM YYYY')
}

export const formatCurrencyBn = (amount: number | string | null | undefined): string => {
  return formatBDT(amount)
}

const MONTHS_BN_MAP: Record<string, string> = {
  '01': 'জানুয়ারি',
  '02': 'ফেব্রুয়ারি',
  '03': 'মার্চ',
  '04': 'এপ্রিল',
  '05': 'মে',
  '06': 'জুন',
  '07': 'জুলাই',
  '08': 'আগস্ট',
  '09': 'সেপ্টেম্বর',
  '10': 'অক্টোবর',
  '11': 'নভেম্বর',
  '12': 'ডিসেম্বর',
}

const BN_DIGITS_MAP: Record<string, string> = {
  '0': '০',
  '1': '১',
  '2': '২',
  '3': '৩',
  '4': '৪',
  '5': '৫',
  '6': '৬',
  '7': '৭',
  '8': '৮',
  '9': '৯',
}

/**
 * Formats YYYY-MM month key into Bengali display string (e.g. 'ডিসেম্বর ২০২৬')
 */
export function formatYearMonthBn(ym: string): string {
  if (!ym || ym === 'ALL') return 'সব মাস (সর্বমোট)'
  const parts = ym.slice(0, 7).split('-')
  if (parts.length < 2) return ym
  const year = parts[0].replace(/\d/g, (d) => BN_DIGITS_MAP[d] || d)
  const month = MONTHS_BN_MAP[parts[1]] || parts[1]
  return `${month} ${year}`
}

export default dayjs
