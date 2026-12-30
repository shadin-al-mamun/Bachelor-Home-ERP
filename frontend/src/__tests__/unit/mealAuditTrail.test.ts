import { describe, it, expect } from 'vitest'
import {
  classifyMealActorGroup,
  getMealActorRoleLabelBn,
  getMealSessionLabelBn,
  formatMealAuditTimestampBn,
  filterMealAuditLogs,
  type MealChangeAuditItem,
} from '@/features/meals/api/useMealSettingsAndRates'

const SAMPLE_LOGS: MealChangeAuditItem[] = [
  {
    id: 'a-1',
    selection_id: 's-1',
    boarder_id: 'b-1',
    boarder_name: 'মোঃ রাসেল মাহমুদ',
    boarder_code: 'BDR-2026-4669',
    flat_name: 'ফ্ল্যাট-৩০৬',
    meal_date: '2026-12-20',
    session_changed: 'LUNCH',
    old_value: true,
    new_value: false,
    changed_by: 'u-b1',
    changer_name: 'মোঃ রাসেল মাহমুদ',
    changer_role: 'BOARDER',
    changed_at: '2026-12-19T14:30:00Z',
    is_override: false,
    override_reason: null,
  },
  {
    id: 'a-2',
    selection_id: 's-1',
    boarder_id: 'b-1',
    boarder_name: 'মোঃ রাসেল মাহমুদ',
    boarder_code: 'BDR-2026-4669',
    flat_name: 'ফ্ল্যাট-৩০৬',
    meal_date: '2026-12-20',
    session_changed: 'DINNER',
    old_value: false,
    new_value: true,
    changed_by: 'u-mgr',
    changer_name: 'মোঃ এনামুল হক',
    changer_role: 'MANAGER',
    changed_at: '2026-12-20T09:00:00Z',
    is_override: true,
    override_reason: 'বর্ডারের অনুরোধে রাতের খাবার পুনরায় চালু',
  },
  {
    id: 'a-3',
    selection_id: 's-2',
    boarder_id: 'b-2',
    boarder_name: 'জাহিদ হাসান',
    boarder_code: 'BDR-2026-1002',
    flat_name: 'ফ্ল্যাট-৪০৩',
    meal_date: '2026-12-21',
    session_changed: 'BREAKFAST',
    old_value: true,
    new_value: false,
    changed_by: 'u-adm',
    changer_name: 'সুপার এডমিন',
    changer_role: 'SUPER_ADMIN',
    changed_at: '2026-12-21T07:15:00Z',
    is_override: true,
    override_reason: 'ছুটি সমন্বয়',
  },
]

describe('mealAuditTrail helpers', () => {
  it('classifies actor roles and labels in Bengali cleanly', () => {
    expect(classifyMealActorGroup('BOARDER')).toBe('BOARDER')
    expect(classifyMealActorGroup('MANAGER')).toBe('MANAGER')
    expect(classifyMealActorGroup('SUPER_ADMIN')).toBe('ADMIN')
    expect(classifyMealActorGroup('ADMIN')).toBe('ADMIN')
    expect(classifyMealActorGroup('MEAL_OPERATOR')).toBe('MEAL_OPERATOR')

    expect(getMealActorRoleLabelBn('BOARDER')).toBe('বর্ডার নিজে')
    expect(getMealActorRoleLabelBn('MANAGER')).toBe('ম্যানেজার')
    expect(getMealActorRoleLabelBn('SUPER_ADMIN')).toBe('সুপার এডমিন')
    expect(getMealActorRoleLabelBn('ADMIN')).toBe('এডমিন')

    expect(getMealSessionLabelBn('BREAKFAST')).toContain('নাস্তা')
    expect(getMealSessionLabelBn('LUNCH')).toContain('দুপুর')
    expect(getMealSessionLabelBn('DINNER')).toContain('রাত')
  })

  it('filters meal audit logs by actor group, change direction, meal date, and search', () => {
    expect(filterMealAuditLogs(SAMPLE_LOGS, { actorGroup: 'BOARDER' }).map((l) => l.id)).toEqual(['a-1'])
    expect(filterMealAuditLogs(SAMPLE_LOGS, { actorGroup: 'MANAGER' }).map((l) => l.id)).toEqual(['a-2'])
    expect(filterMealAuditLogs(SAMPLE_LOGS, { actorGroup: 'ADMIN' }).map((l) => l.id)).toEqual(['a-3'])

    expect(filterMealAuditLogs(SAMPLE_LOGS, { changeType: 'TURNED_OFF' }).map((l) => l.id)).toEqual([
      'a-1',
      'a-3',
    ])
    expect(filterMealAuditLogs(SAMPLE_LOGS, { changeType: 'TURNED_ON' }).map((l) => l.id)).toEqual(['a-2'])

    expect(filterMealAuditLogs(SAMPLE_LOGS, { mealDate: '2026-12-21' }).map((l) => l.id)).toEqual(['a-3'])
    expect(filterMealAuditLogs(SAMPLE_LOGS, { search: 'এনামুল' }).map((l) => l.id)).toEqual(['a-2'])
    expect(filterMealAuditLogs(SAMPLE_LOGS, { search: 'ফ্ল্যাট-৪০৩' }).map((l) => l.id)).toEqual(['a-3'])
  })

  it('formats audit timestamps explicitly in Asia/Dhaka timezone and handles invalid dates', () => {
    // 2026-12-29T17:18:00Z == 2026-12-29 23:18:00 Asia/Dhaka (still Dec 29 in Dhaka, not Dec 30)
    const dhakaDec29 = formatMealAuditTimestampBn('2026-12-29T17:18:00Z')
    expect(dhakaDec29.dateText).toContain('২৯')
    expect(dhakaDec29.timeText).toBeTruthy()

    expect(formatMealAuditTimestampBn(null)).toEqual({ dateText: '—', timeText: '' })
    expect(formatMealAuditTimestampBn('not-a-date')).toEqual({ dateText: '—', timeText: '' })
  })
})
