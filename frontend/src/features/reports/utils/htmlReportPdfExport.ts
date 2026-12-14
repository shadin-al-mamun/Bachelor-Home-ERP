import html2canvas from 'html2canvas'
import jsPDF from 'jspdf'
import { formatDate, formatNumber, type ExportColumn } from '../../../lib/exportUtils'

export interface HtmlExportPdfOptions {
  orientation?: 'landscape' | 'portrait'
  marginMm?: number
  minWidth?: number
}

/**
 * High-fidelity HTML DOM to PDF Exporter with full native Bengali font support.
 * Captures the exact rendered DOM view (including table borders, Bengali numerals,
 * complex conjuncts, colors, and rowSpans) and exports it directly to an A4 PDF document.
 */
export async function exportHtmlToPDF(
  element: HTMLElement,
  filename: string,
  options?: HtmlExportPdfOptions
): Promise<void> {
  const orientation = options?.orientation || 'landscape'
  const marginMm = options?.marginMm ?? 5
  const baseMinWidth = options?.minWidth ?? 1600

  // Ensure target element scroll width is respected so columns are never cramped
  const targetScrollWidth = Math.max(element.scrollWidth, element.clientWidth, baseMinWidth)

  // Capture rendered element at 2.2x scale for ultra-sharp typography & crisp border lines
  const canvas = await html2canvas(element, {
    scale: 2.2,
    useCORS: true,
    backgroundColor: '#ffffff',
    logging: false,
    windowWidth: targetScrollWidth + 80,
    onclone: (_clonedDoc, clonedElement) => {
      // Force cloned tree to render at full width without any horizontal scrollbars or clipping
      clonedElement.style.overflow = 'visible'
      clonedElement.style.width = `${targetScrollWidth}px`
      clonedElement.style.maxWidth = 'none'
      clonedElement.style.padding = '12px 16px'

      const scrollWrappers = clonedElement.querySelectorAll('.overflow-x-auto')
      scrollWrappers.forEach((w) => {
        const el = w as HTMLElement
        el.style.overflow = 'visible'
        el.style.width = '100%'
        el.style.maxWidth = 'none'
      })

      // Ensure all tables inside the cloned element render cleanly with full width
      const tables = clonedElement.querySelectorAll('table')
      tables.forEach((t) => {
        t.style.width = '100%'
        t.style.minWidth = `${targetScrollWidth - 40}px`
        t.style.maxWidth = 'none'
        t.style.borderCollapse = 'collapse'
      })

      // Ensure tr elements have no borders or backgrounds that could slice rowspan cells in html2canvas
      const trs = clonedElement.querySelectorAll('tr')
      trs.forEach((tr) => {
        const el = tr as HTMLElement
        el.style.border = 'none'
        el.style.borderBottom = 'none'
        el.style.borderTop = 'none'
        el.style.backgroundColor = 'transparent'
      })
    },
  })

  const pdf = new jsPDF({
    orientation,
    unit: 'mm',
    format: 'a4',
  })

  // Dimensions of A4 in mm: landscape = 297 x 210, portrait = 210 x 297
  const pdfPageWidth = orientation === 'landscape' ? 297 : 210
  const pdfPageHeight = orientation === 'landscape' ? 210 : 297

  const printWidth = pdfPageWidth - marginMm * 2
  const printHeight = pdfPageHeight - marginMm * 2

  const totalImgHeight = (canvas.height * printWidth) / canvas.width

  // If single page fits within printable boundary
  if (totalImgHeight <= printHeight) {
    // Vertically balance the table if it's shorter than the page
    const verticalTop =
      totalImgHeight < printHeight - 30
        ? Math.max(marginMm, Math.min(14, (pdfPageHeight - totalImgHeight) / 3))
        : marginMm

    const imgData = canvas.toDataURL('image/png')
    pdf.addImage(
      imgData,
      'PNG',
      marginMm,
      verticalTop,
      printWidth,
      totalImgHeight,
      undefined,
      'FAST'
    )
  } else {
    // Multi-page splitting by slicing the master canvas vertically
    const pageCanvasHeight = Math.floor((printHeight * canvas.width) / printWidth)
    const totalPages = Math.ceil(canvas.height / pageCanvasHeight)

    for (let i = 0; i < totalPages; i++) {
      if (i > 0) {
        pdf.addPage('a4', orientation)
      }

      const pageCanvas = document.createElement('canvas')
      pageCanvas.width = canvas.width
      const currentSliceHeight = Math.min(
        pageCanvasHeight,
        canvas.height - i * pageCanvasHeight
      )
      pageCanvas.height = currentSliceHeight

      const ctx = pageCanvas.getContext('2d')
      if (ctx) {
        ctx.fillStyle = '#ffffff'
        ctx.fillRect(0, 0, pageCanvas.width, currentSliceHeight)
        ctx.drawImage(
          canvas,
          0,
          i * pageCanvasHeight,
          canvas.width,
          currentSliceHeight,
          0,
          0,
          pageCanvas.width,
          currentSliceHeight
        )

        const pageImgData = pageCanvas.toDataURL('image/png')
        const slicePrintHeight = (currentSliceHeight * printWidth) / canvas.width

        pdf.addImage(
          pageImgData,
          'PNG',
          marginMm,
          marginMm,
          printWidth,
          slicePrintHeight,
          undefined,
          'FAST'
        )
      }
    }
  }

  // Sanitize filename and save
  const safeName = filename
    .trim()
    .replace(/[\\/:*?"<>|]/g, '_')
    .replace(/\s+/g, '_')
  const fullName = safeName.endsWith('.pdf') ? safeName : `${safeName}.pdf`
  pdf.save(fullName)
}

export interface BengaliTablePdfOptions {
  filename: string
  titleBn: string
  titleEn: string
  dateRange?: string
  filtersApplied?: string
  columns: ExportColumn[]
  rows: Record<string, unknown>[]
  summaryRow?: Record<string, unknown>
  orientation?: 'portrait' | 'landscape'
}

export function formatBengaliPdfCell(val: unknown, col: ExportColumn): string {
  if (val === null || val === undefined || val === '') return '—'
  if (col.isCurrency && typeof val === 'number') {
    const absStr = formatNumber(Math.abs(val))
    return val < 0 ? `-৳ ${absStr}` : `৳ ${absStr}`
  }
  if (col.isDate && typeof val === 'string') {
    return /^\d{4}-\d{2}-\d{2}/.test(val) ? formatDate(val) : val
  }
  if (typeof val === 'number') {
    return formatNumber(val)
  }
  if (typeof val === 'boolean') {
    return val ? 'হ্যাঁ' : 'না'
  }
  return String(val)
}

/**
 * Builds an off-screen white-paper report DOM container with full native Bengali text
 * (using DOM nodes + textContent only) for high-fidelity HTML-to-PDF rendering.
 */
export function buildBengaliReportPdfElement(
  options: Omit<BengaliTablePdfOptions, 'filename'>
): HTMLDivElement {
  const {
    titleBn,
    titleEn,
    dateRange,
    filtersApplied,
    columns,
    rows,
    summaryRow,
    orientation,
  } = options

  const resolvedOrientation = orientation || (columns.length <= 5 ? 'portrait' : 'landscape')
  const targetWidthPx = resolvedOrientation === 'portrait' ? 920 : 1360

  const container = document.createElement('div')
  container.style.position = 'fixed'
  container.style.left = '-10000px'
  container.style.top = '0'
  container.style.width = `${targetWidthPx}px`
  container.style.backgroundColor = '#ffffff'
  container.style.color = '#0f172a'
  container.style.padding = '24px 28px'
  container.style.fontFamily = "'Hind Siliguri', 'Inter', system-ui, -apple-system, sans-serif"
  container.style.boxSizing = 'border-box'

  // Header
  const headerWrap = document.createElement('div')
  headerWrap.style.borderBottom = '2px solid #cbd5e1'
  headerWrap.style.paddingBottom = '12px'
  headerWrap.style.marginBottom = '16px'

  const brandEl = document.createElement('div')
  brandEl.textContent = 'BACHELOR HOME ERP'
  brandEl.style.fontSize = '20px'
  brandEl.style.fontWeight = '800'
  brandEl.style.color = '#1e3a8a'
  brandEl.style.letterSpacing = '0.02em'
  headerWrap.appendChild(brandEl)

  const titleEl = document.createElement('div')
  titleEl.textContent = titleEn ? `${titleBn} (${titleEn})` : titleBn
  titleEl.style.fontSize = '16px'
  titleEl.style.fontWeight = '700'
  titleEl.style.color = '#0f172a'
  titleEl.style.marginTop = '4px'
  headerWrap.appendChild(titleEl)

  const nowStr = new Date().toLocaleString('en-GB', { timeZone: 'Asia/Dhaka' })
  const metaParts = [
    `তৈরির সময়: ${nowStr} (Asia/Dhaka)`,
    dateRange ? `সময়কাল: ${dateRange}` : '',
    filtersApplied ? `ফিল্টার: ${filtersApplied}` : '',
  ].filter(Boolean)

  const metaEl = document.createElement('div')
  metaEl.textContent = metaParts.join('  •  ')
  metaEl.style.fontSize = '11.5px'
  metaEl.style.color = '#475569'
  metaEl.style.marginTop = '4px'
  headerWrap.appendChild(metaEl)

  container.appendChild(headerWrap)

  // Table
  const table = document.createElement('table')
  table.style.width = '100%'
  table.style.borderCollapse = 'collapse'
  table.style.fontSize = '12px'

  const thead = document.createElement('thead')
  const headTr = document.createElement('tr')
  columns.forEach((col) => {
    const th = document.createElement('th')
    th.textContent = col.header
    th.style.backgroundColor = '#1e3a8a'
    th.style.color = '#ffffff'
    th.style.fontWeight = '700'
    th.style.padding = '9px 10px'
    th.style.border = '1px solid #1e3a8a'
    th.style.textAlign = col.align || (col.isCurrency ? 'right' : 'left')
    headTr.appendChild(th)
  })
  thead.appendChild(headTr)
  table.appendChild(thead)

  const tbody = document.createElement('tbody')
  if (rows.length === 0) {
    const emptyTr = document.createElement('tr')
    const emptyTd = document.createElement('td')
    emptyTd.colSpan = columns.length
    emptyTd.textContent = 'নির্বাচিত সময়সীমায় কোনো তথ্য পাওয়া যায়নি।'
    emptyTd.style.textAlign = 'center'
    emptyTd.style.padding = '18px'
    emptyTd.style.color = '#64748b'
    emptyTd.style.border = '1px solid #cbd5e1'
    emptyTr.appendChild(emptyTd)
    tbody.appendChild(emptyTr)
  } else {
    rows.forEach((row, idx) => {
      const tr = document.createElement('tr')
      const isSummary = row.type === 'SUMMARY'
      const bg = isSummary ? '#e0e7ff' : idx % 2 === 0 ? '#ffffff' : '#f8fafc'

      columns.forEach((col) => {
        const td = document.createElement('td')
        td.textContent = formatBengaliPdfCell(row[col.key], col)
        td.style.backgroundColor = bg
        td.style.color = isSummary ? '#1e1b4b' : '#0f172a'
        td.style.fontWeight = isSummary ? '700' : '400'
        td.style.padding = '7px 10px'
        td.style.border = '1px solid #cbd5e1'
        td.style.textAlign = col.align || (col.isCurrency ? 'right' : 'left')
        tr.appendChild(td)
      })
      tbody.appendChild(tr)
    })
  }
  table.appendChild(tbody)

  if (summaryRow) {
    const tfoot = document.createElement('tfoot')
    const footTr = document.createElement('tr')
    columns.forEach((col) => {
      const td = document.createElement('td')
      const rawVal = summaryRow[col.key]
      td.textContent =
        rawVal !== undefined && rawVal !== null && rawVal !== ''
          ? formatBengaliPdfCell(rawVal, col)
          : ''
      td.style.backgroundColor = '#f1f5f9'
      td.style.color = '#0f172a'
      td.style.fontWeight = '700'
      td.style.padding = '9px 10px'
      td.style.border = '1px solid #94a3b8'
      td.style.textAlign = col.align || (col.isCurrency ? 'right' : 'left')
      footTr.appendChild(td)
    })
    tfoot.appendChild(footTr)
    table.appendChild(tfoot)
  }

  container.appendChild(table)
  return container
}

/**
 * Exports any standard report table to a native-Bengali A4 PDF via HTML rendering,
 * avoiding ASCII transliteration/mojibake on Bengali conjuncts and category names.
 */
export async function exportStructuredTableToBengaliPDF(
  options: BengaliTablePdfOptions
): Promise<void> {
  const { filename, columns, orientation } = options
  const resolvedOrientation = orientation || (columns.length <= 5 ? 'portrait' : 'landscape')
  const minWidth = resolvedOrientation === 'portrait' ? 920 : 1360

  const container = buildBengaliReportPdfElement({
    ...options,
    orientation: resolvedOrientation,
  })
  document.body.appendChild(container)
  try {
    await exportHtmlToPDF(container, filename, {
      orientation: resolvedOrientation,
      marginMm: 8,
      minWidth,
    })
  } finally {
    container.remove()
  }
}
