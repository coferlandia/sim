import { describe, expect, it } from 'vitest'
import { resolveFlowStudioConfig } from '@/lib/flow/config.server'

const validSource = {
  enabled: 'true',
  operatorOrganizationId: 'operator-org',
  adminToken: 'server-admin-token',
  baseUrl: 'https://flow.internal/',
  authDisabled: false,
} as const

function expectUnavailable(run: () => unknown) {
  try {
    run()
    throw new Error('Expected Flow Studio configuration to fail closed')
  } catch (error) {
    expect(error).toMatchObject({
      name: 'FlowStudioUnavailableError',
      code: 'unavailable',
      message: 'Flow Studio is unavailable',
    })
  }
}

describe('Flow Studio server configuration', () => {
  it.each([undefined, '', 'false', '0'])('defaults disabled for %j', (enabled) => {
    expect(
      resolveFlowStudioConfig({
        enabled,
        operatorOrganizationId: undefined,
        adminToken: undefined,
        baseUrl: undefined,
        authDisabled: true,
      })
    ).toEqual({ enabled: false })
  })

  it('resolves a complete enabled server-only configuration', () => {
    expect(resolveFlowStudioConfig(validSource)).toEqual({
      enabled: true,
      organizationId: 'operator-org',
      adminToken: 'server-admin-token',
      baseUrl: 'https://flow.internal/',
    })
  })

  it('preserves the exact visible ASCII token without imposing an ID length limit', () => {
    const adminToken = '!' + 'a'.repeat(160) + '~'
    expect(resolveFlowStudioConfig({ ...validSource, adminToken })).toMatchObject({
      enabled: true,
      adminToken,
    })
  })

  it.each([
    ['missing organization', { ...validSource, operatorOrganizationId: undefined }],
    ['blank organization', { ...validSource, operatorOrganizationId: '   ' }],
    ['organization with spaces', { ...validSource, operatorOrganizationId: 'operator org' }],
    ['non-ASCII organization', { ...validSource, operatorOrganizationId: 'operátor' }],
    ['overlong organization', { ...validSource, operatorOrganizationId: 'o'.repeat(161) }],
    ['missing token', { ...validSource, adminToken: undefined }],
    ['blank token', { ...validSource, adminToken: '   ' }],
    ['empty token', { ...validSource, adminToken: '' }],
    ['leading space in token', { ...validSource, adminToken: ' token' }],
    ['trailing space in token', { ...validSource, adminToken: 'token ' }],
    ['internal space in token', { ...validSource, adminToken: 'to ken' }],
    ['tab in token', { ...validSource, adminToken: 'to\tken' }],
    ['trailing newline in token', { ...validSource, adminToken: 'token\n' }],
    ['control in token', { ...validSource, adminToken: 'to\u0001ken' }],
    ['DEL in token', { ...validSource, adminToken: 'to\u007fken' }],
    ['non-ASCII token', { ...validSource, adminToken: 'tóken' }],
    ['missing base URL', { ...validSource, baseUrl: undefined }],
    ['auth disabled', { ...validSource, authDisabled: true }],
    ['invalid enable flag', { ...validSource, enabled: 'sometimes' }],
    ['non-HTTP protocol', { ...validSource, baseUrl: 'ftp://flow.internal/' }],
    ['URL credentials', { ...validSource, baseUrl: 'https://user:pass@flow.internal/' }],
    ['URL path', { ...validSource, baseUrl: 'https://flow.internal/operator' }],
    ['URL query', { ...validSource, baseUrl: 'https://flow.internal/?tenant=x' }],
    ['URL fragment', { ...validSource, baseUrl: 'https://flow.internal/#secret' }],
  ])('fails closed for %s', (_label, source) => {
    expectUnavailable(() => resolveFlowStudioConfig(source))
  })
})
