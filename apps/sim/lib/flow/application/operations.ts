import { defineWorkspaceOperation } from '@/lib/core/application/workspace-operation'

export const flowWorkspaceOperations = {
  summaryRead: defineWorkspaceOperation({
    id: 'flow.workspace.summary.read',
    minimumRole: 'admin',
    workspaceApiKey: 'deny',
    principalKinds: ['session', 'oauth_access_token'],
    oauthScope: 'api:read',
    // permission-group-exempt: no module capability applies to this operator-owned metadata
    // read; OAuth's principal-wide permission-group policy is still enforced by the funnel.
    capability: 'none',
  }),
} as const
