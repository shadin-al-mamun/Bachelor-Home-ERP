import { describe, it, expect } from 'vitest'
import { pickFlatAssignedManagers, type FlatManagerContact } from '@/features/boarders/api/useCurrentBoarder'

describe('pickFlatAssignedManagers', () => {
  it('prefers active MANAGER assigned to the flat over ADMIN and SUPER_ADMIN', () => {
    const staff: FlatManagerContact[] = [
      { id: 'admin-1', full_name: 'আল ইমরান', phone_number: '01683877525', role: 'ADMIN', is_active: true },
      { id: 'mgr-1', full_name: 'মোঃ এনামুল হক', phone_number: '01755995974', role: 'MANAGER', is_active: true },
      { id: 'sa-1', full_name: 'মামুন', phone_number: '01712394767', role: 'SUPER_ADMIN', is_active: true },
    ]
    const result = pickFlatAssignedManagers(staff)
    expect(result).toHaveLength(1)
    expect(result[0].full_name).toBe('মোঃ এনামুল হক')
    expect(result[0].phone_number).toBe('01755995974')
  })

  it('returns multiple active MANAGERs if a flat has more than one assigned manager', () => {
    const staff: FlatManagerContact[] = [
      { id: 'mgr-1', full_name: 'ম্যানেজার ১', phone_number: '01711111111', role: 'MANAGER', is_active: true },
      { id: 'mgr-2', full_name: 'ম্যানেজার ২', phone_number: '01722222222', role: 'MANAGER', is_active: true },
    ]
    const result = pickFlatAssignedManagers(staff)
    expect(result).toHaveLength(2)
  })

  it('ignores inactive managers and falls back to active ADMIN when no active MANAGER exists', () => {
    const staff: FlatManagerContact[] = [
      { id: 'mgr-inactive', full_name: 'পুরাতন ম্যানেজার', phone_number: '01700000000', role: 'MANAGER', is_active: false },
      { id: 'admin-1', full_name: 'আল ইমরান', phone_number: '01683877525', role: 'ADMIN', is_active: true },
    ]
    const result = pickFlatAssignedManagers(staff)
    expect(result).toHaveLength(1)
    expect(result[0].id).toBe('admin-1')
  })

  it('returns empty array when no staff contacts exist', () => {
    expect(pickFlatAssignedManagers([])).toEqual([])
  })
})
