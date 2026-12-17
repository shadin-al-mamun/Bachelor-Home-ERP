import { describe, it, expect, beforeEach } from 'vitest'
import { getHostelDisplayName, useBrandingStore } from '@/app/store/useBrandingStore'

describe('getHostelDisplayName', () => {
  beforeEach(() => {
    useBrandingStore.setState({
      orgName: 'ব্যাচেলর হোম',
      shortName: 'ব্যাচেলর হোম',
    })
  })

  it('preserves real building names like Bithika House or Sattar Tower', () => {
    expect(getHostelDisplayName('বীথিকা হাউজ - Bithika House')).toBe('বীথিকা হাউজ - Bithika House')
    expect(getHostelDisplayName('সাত্তার টাওয়ার - Sattar Tower')).toBe('সাত্তার টাওয়ার - Sattar Tower')
  })

  it('falls back to configured Hostel Settings orgName when building is null or legacy demo name', () => {
    expect(getHostelDisplayName(null)).toBe('ব্যাচেলর হোম')
    expect(getHostelDisplayName(undefined)).toBe('ব্যাচেলর হোম')
    expect(getHostelDisplayName('সানফ্লাওয়ার হোস্টেল')).toBe('ব্যাচেলর হোম')
    expect(getHostelDisplayName('সানফ্লাওয়ার হোস্টেল')).toBe('ব্যাচেলর হোম')
    expect(getHostelDisplayName('Sunflower Hostel')).toBe('ব্যাচেলর হোম')
  })
})
