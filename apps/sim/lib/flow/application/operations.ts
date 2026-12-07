import { defineWorkspaceOperation } from '@/lib/core/application/workspace-operation'

export const flowWorkspaceOperations = {
  summaryRead: defineWorkspaceOperation({
    id: 'flow.workspace.summary.read',
    minimumRole: 'admin',
    workspaceApiKey: 'deny',
    principalKinds: ['session', 'oauth_access_token'],
    oauthScope: 'api:read',
    // No module capability applies to this operator-owned metadata read. OAuth's
    // principal-wide policy is still enforced by the authorization funnel.
    capability: 'none',
  }),
} as const
