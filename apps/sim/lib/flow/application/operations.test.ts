import { describe, expect, it } from 'vitest'
import { flowWorkspaceOperations } from '@/lib/flow/application/operations'

describe('Flow workspace operations', () => {
  it('declares the B1 summary read contract with native non-Copilot semantics', () => {
    const operation = flowWorkspaceOperations.summaryRead

    expect(operation).toMatchObject({
      id: 'flow.workspace.summary.read',
      minimumRole: 'admin',
      workspaceApiKey: 'deny',
      principalKinds: ['session', 'oauth_access_token'],
      oauthScope: 'api:read',
      capability: 'none',
    })
    expect('contentDelivery' in operation).toBe(false)
    expect('delegatedServices' in operation).toBe(false)
  })
})
