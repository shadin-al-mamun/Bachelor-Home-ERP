import { describe, it, expect, vi, beforeEach } from 'vitest'
import { renderHook, act } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import React from 'react'
import {
  useApproveApplicantMutation,
  useRejectApplicantMutation,
  resolveApplicantPhotoUrl,
  resolveApplicantNidDocument,
} from '@/features/boarders/api/useBoarders'

const createWrapper = () => {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  return ({ children }: { children: React.ReactNode }) => (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  )
}

describe('Applicant Approval & Document Resolution Flow', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('resolves photo url and nid document url gracefully', async () => {
    // 1. Photo with existing URL
    const photo = await resolveApplicantPhotoUrl('app-123', 'https://example.com/photo.jpg')
    expect(photo).toBe('https://example.com/photo.jpg')

    // 2. NID document with existing URL
    const doc = await resolveApplicantNidDocument('app-123', '01783211554', 'https://example.com/nid.jpg')
    expect(doc).toBe('https://example.com/nid.jpg')

    // 3. Fallback when null or undefined
    const emptyDoc = await resolveApplicantNidDocument('app-123', '01783211554', null)
    expect(emptyDoc).toBe('')
  })

  it('approves an applicant without throwing date_of_birth schema error', async () => {
    const { result } = renderHook(() => useApproveApplicantMutation(), {
      wrapper: createWrapper(),
    })

    await act(async () => {
      const res = await result.current.mutateAsync({
        boarderId: 'app-user-test-1',
        remarks: 'আবেদন যাচাই করে অনুমোদন করা হলো।',
      })
      expect(res.success).toBe(true)
    })
  })

  it('rejects an applicant cleanly and updates state', async () => {
    const { result } = renderHook(() => useRejectApplicantMutation(), {
      wrapper: createWrapper(),
    })

    await act(async () => {
      const res = await result.current.mutateAsync({
        boarderId: 'app-user-test-2',
        reason: 'ডকুমেন্ট অসম্পূর্ণ।',
      })
      expect(res.success).toBe(true)
    })
  })
})
