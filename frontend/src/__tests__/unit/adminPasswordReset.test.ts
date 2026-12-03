import { describe, it, expect } from 'vitest'
import { validateAdminResetPasswordInput } from '@/features/governance/api/useUserManagement'
import { generateReadablePassword } from '@/features/governance/components/AdminResetPasswordModal'

describe('adminPasswordReset.test.ts - Password Reset Validation & Generator', () => {
  it('validates and trims valid password reset inputs', () => {
    const result = validateAdminResetPasswordInput({
      userId: 'user-123',
      newPassword: '  Bhr@1234  ',
    })
    expect(result).toBe('Bhr@1234')

    const byPhone = validateAdminResetPasswordInput({
      phoneNumber: '01712345678',
      newPassword: 'secret99',
    })
    expect(byPhone).toBe('secret99')
  })

  it('rejects passwords shorter than 6 characters or longer than 128', () => {
    expect(() =>
      validateAdminResetPasswordInput({
        userId: 'user-123',
        newPassword: '12345',
      })
    ).toThrow('কমপক্ষে ৬ অক্ষরের')

    expect(() =>
      validateAdminResetPasswordInput({
        userId: 'user-123',
        newPassword: 'a'.repeat(129),
      })
    ).toThrow('১২৮ অক্ষরের বেশি')
  })

  it('rejects missing target identifiers', () => {
    expect(() =>
      validateAdminResetPasswordInput({
        userId: null,
        email: '',
        phoneNumber: '   ',
        newPassword: 'validPassword1',
      })
    ).toThrow('পাওয়া যায়নি')
  })

  it('generates readable 10-char initial passwords with expected prefix/suffix', () => {
    for (let i = 0; i < 10; i++) {
      const pwd = generateReadablePassword()
      expect(pwd).toMatch(/^Bhr@[a-z2-9]{4}26$/)
      expect(pwd.length).toBe(10)
    }
  })
})
