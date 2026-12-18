import { beforeEach, describe, expect, it, vi } from 'vitest'

const { mockGetFlowStudioConfig } = vi.hoisted(() => ({
  mockGetFlowStudioConfig: vi.fn(),
}))

vi.mock('@/lib/flow/config.server', () => ({
  getFlowStudioConfig: mockGetFlowStudioConfig,
}))

import { isFlowWorkspaceNavigationEnabled } from '@/lib/flow/navigation.server'

const eligibleContext = {
  hostOrganizationId: 'operator-org',
  viewer: { isHostOrganizationAdmin: true },
}

describe('isFlowWorkspaceNavigationEnabled', () => {
  beforeEach(() => {
    mockGetFlowStudioConfig.mockReset().mockReturnValue({
      enabled: true,
      organizationId: 'operator-org',
      adminToken: 'server-only',
      baseUrl: 'https://flow.invalid/',
    })
  })

  it.each([
    ['disabled Flow', { enabled: false }, eligibleContext],
    [
      'foreign organization',
      {
        enabled: true,
        organizationId: 'other-org',
        adminToken: 'server-only',
        baseUrl: 'https://flow.invalid/',
      },
      eligibleContext,
    ],
    [
      'non-admin viewer',
      {
        enabled: true,
        organizationId: 'operator-org',
        adminToken: 'server-only',
        baseUrl: 'https://flow.invalid/',
      },
      { ...eligibleContext, viewer: { isHostOrganizationAdmin: false } },
    ],
  ])('hides Flow for %s', (_label, config, context) => {
    mockGetFlowStudioConfig.mockReturnValueOnce(config)
    expect(isFlowWorkspaceNavigationEnabled(context)).toBe(false)
  })

  it('shows Flow only for the configured operator organization admin', () => {
    expect(isFlowWorkspaceNavigationEnabled(eligibleContext)).toBe(true)
  })

  it('keeps the Sim shell available when Flow configuration is invalid', () => {
    mockGetFlowStudioConfig.mockImplementationOnce(() => {
      throw new Error('invalid Flow configuration')
    })
    expect(isFlowWorkspaceNavigationEnabled(eligibleContext)).toBe(false)
  })
})
