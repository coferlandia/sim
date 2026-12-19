import { defineOrganizationOperation } from '@/lib/core/application/organization-operation'
import { defineWorkspaceOperation } from '@/lib/core/application/workspace-operation'

export const flowWorkspaceOperations = {
  // permission-group-exempt: no module capability applies to this operator-owned metadata
  // read; OAuth's principal-wide permission-group policy is still enforced by the funnel.
  summaryRead: defineWorkspaceOperation({
    id: 'flow.workspace.summary.read',
    minimumRole: 'admin',
    workspaceApiKey: 'deny',
    // principal-kind-parity-exempt: B1 requires scoped OAuth and intentionally denies personal API keys.
    principalKinds: ['session', 'oauth_access_token'],
    oauthScope: 'api:read',
    capability: 'none',
  }),
  // permission-group-exempt: explicit operator administration has no module capability.
  initialize: defineWorkspaceOperation({
    id: 'flow.workspace.initialize',
    minimumRole: 'admin',
    workspaceApiKey: 'deny',
    // principal-kind-parity-exempt: initialization is a native operator session action only.
    principalKinds: ['session'],
    capability: 'none',
  }),
  // permission-group-exempt: operator-owned conversation evidence has no module capability.
  conversationList: defineWorkspaceOperation({
    id: 'flow.workspace.conversation.list',
    minimumRole: 'admin',
    workspaceApiKey: 'deny',
    // principal-kind-parity-exempt: conversation evidence is a native operator session action only.
    principalKinds: ['session'],
    capability: 'none',
  }),
  // permission-group-exempt: operator-owned conversation evidence has no module capability.
  conversationDetail: defineWorkspaceOperation({
    id: 'flow.workspace.conversation.detail',
    minimumRole: 'admin',
    workspaceApiKey: 'deny',
    // principal-kind-parity-exempt: conversation evidence is a native operator session action only.
    principalKinds: ['session'],
    capability: 'none',
  }),
  // permission-group-exempt: operator-owned conversation evidence has no module capability.
  conversationTurns: defineWorkspaceOperation({
    id: 'flow.workspace.conversation.turns',
    minimumRole: 'admin',
    workspaceApiKey: 'deny',
    // principal-kind-parity-exempt: conversation evidence is a native operator session action only.
    principalKinds: ['session'],
    capability: 'none',
  }),
  // permission-group-exempt: explicit operator administration has no module capability.
  blaPreview: defineWorkspaceOperation({
    id: 'flow.workspace.bla.preview',
    minimumRole: 'admin',
    workspaceApiKey: 'deny',
    // principal-kind-parity-exempt: BLA preview is a native operator session action only.
    principalKinds: ['session'],
    capability: 'none',
  }),
  // permission-group-exempt: operator-owned scripted fixture has no module capability.
  blaWorkbenchRun: defineWorkspaceOperation({
    id: 'flow.workspace.bla.workbench.run',
    minimumRole: 'admin',
    workspaceApiKey: 'deny',
    // principal-kind-parity-exempt: Workbench is a native operator session action only.
    principalKinds: ['session'],
    capability: 'none',
  }),
  // permission-group-exempt: fixture-only Flow demo publication is operator administration.
  blaDemoPublish: defineWorkspaceOperation({
    id: 'flow.workspace.bla.demo.publish',
    minimumRole: 'admin',
    workspaceApiKey: 'deny',
    // principal-kind-parity-exempt: publication requires a fresh native operator session.
    principalKinds: ['session'],
    capability: 'none',
  }),
  // permission-group-exempt: operator-only usage evidence follows workspace administration.
  usageSummary: defineWorkspaceOperation({
    id: 'flow.workspace.usage.summary.read',
    minimumRole: 'admin',
    workspaceApiKey: 'deny',
    // principal-kind-parity-exempt: usage evidence is a native operator session action only.
    principalKinds: ['session'],
    capability: 'none',
  }),
} as const

export const flowModelLabOperations = {
  // permission-group-exempt: operator-owned global Model Lab has no module capability.
  capabilities: defineOrganizationOperation({
    id: 'flow.model_lab.capabilities',
    minimumRole: 'admin',
    // principal-kind-parity-exempt: global operator administration is a native session action only.
    principalKinds: ['session'],
    capability: 'none',
  }),
  // permission-group-exempt: operator-owned global Model Lab has no module capability.
  snapshot: defineOrganizationOperation({
    id: 'flow.model_lab.snapshot',
    minimumRole: 'admin',
    // principal-kind-parity-exempt: global operator administration is a native session action only.
    principalKinds: ['session'],
    capability: 'none',
  }),
  // permission-group-exempt: operator-owned global Model Lab has no module capability.
  save: defineOrganizationOperation({
    id: 'flow.model_lab.save',
    minimumRole: 'admin',
    // principal-kind-parity-exempt: global operator administration is a native session action only.
    principalKinds: ['session'],
    capability: 'none',
  }),
  // permission-group-exempt: operator-owned global Model Lab has no module capability.
  rollback: defineOrganizationOperation({
    id: 'flow.model_lab.rollback',
    minimumRole: 'admin',
    // principal-kind-parity-exempt: global operator administration is a native session action only.
    principalKinds: ['session'],
    capability: 'none',
  }),
} as const
