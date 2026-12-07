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

  it.each([
    ['missing organization', { ...validSource, operatorOrganizationId: undefined }],
    ['blank organization', { ...validSource, operatorOrganizationId: '   ' }],
    ['organization with spaces', { ...validSource, operatorOrganizationId: 'operator org' }],
    ['non-ASCII organization', { ...validSource, operatorOrganizationId: 'operátor' }],
    ['overlong organization', { ...validSource, operatorOrganizationId: 'o'.repeat(161) }],
    ['missing token', { ...validSource, adminToken: undefined }],
    ['blank token', { ...validSource, adminToken: '   ' }],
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
