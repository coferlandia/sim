import {
  organizationAuthorizationMock,
  organizationAuthorizationMockFns,
} from '@sim/testing/mocks/organization-authorization.mock'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  isFlowOperatorCredentialFreshForMembership: vi.fn(),
  requireFlowOperatorOrganizationAdmission: vi.fn(),
  getFlowStudioConfig: vi.fn(),
}))

vi.mock('@/lib/core/application/organization-authorization', () => organizationAuthorizationMock)
vi.mock('@/lib/flow/config.server', () => ({ getFlowStudioConfig: mocks.getFlowStudioConfig }))
vi.mock('@/lib/flow/operator-admission.server', () => ({
  isFlowOperatorCredentialFreshForMembership: mocks.isFlowOperatorCredentialFreshForMembership,
  requireFlowOperatorOrganizationAdmission: mocks.requireFlowOperatorOrganizationAdmission,
}))

import { authorizeFlowWorkspace } from '@/lib/flow/application/workspace-authorization'

const principal = { kind: 'session' as const, userId: 'operator-1', sessionId: 'session-1' }
const context = {
  workspaceId: 'workspace-1',
  workspaceOrganizationId: 'organization-1',
  billedAccountUserId: 'operator-1',
  allowPersonalApiKeys: false,
}

describe('authorizeFlowWorkspace', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    mocks.getFlowStudioConfig.mockReturnValue({ enabled: true, organizationId: 'organization-1' })
    organizationAuthorizationMockFns.mockRequireOrganizationMembership.mockResolvedValue(undefined)
    mocks.isFlowOperatorCredentialFreshForMembership.mockResolvedValue(true)
  })

  it('requires current organization admission when the caller is about to publish', async () => {
    await authorizeFlowWorkspace({ principal, context }, { requireFreshOperatorAdmission: true })

    expect(mocks.requireFlowOperatorOrganizationAdmission).toHaveBeenCalledWith('organization-1')
    expect(mocks.isFlowOperatorCredentialFreshForMembership).toHaveBeenCalledWith(
      principal,
      'organization-1'
    )
  })

  it('keeps read paths independent from publication admission configuration', async () => {
    await authorizeFlowWorkspace({ principal, context })

    expect(mocks.requireFlowOperatorOrganizationAdmission).not.toHaveBeenCalled()
    expect(mocks.isFlowOperatorCredentialFreshForMembership).toHaveBeenCalledWith(
      principal,
      'organization-1'
    )
  })
})
