import { v2GetFlowWorkspaceSummaryContract } from '@/lib/api/contracts/v2/workspaces'
import { defineV2JsonRoute, v2ApiKeyAuth, v2RateLimits } from '@/lib/api/server/routes'
import { flowWorkspaceOperations } from '@/lib/flow/application/operations'
import { readFlowWorkspaceSummaryUseCase } from '@/lib/flow/application/read-workspace-summary'
import { v2WorkspaceErrorPolicies } from '@/lib/workspaces/api/route-policies'

/** GET /api/v2/workspaces/[workspaceId]/flow/summary — Flow tenant binding summary. */
export const GET = defineV2JsonRoute({
  contract: v2GetFlowWorkspaceSummaryContract,
  auth: v2ApiKeyAuth,
  operation: flowWorkspaceOperations.summaryRead,
  rateLimit: v2RateLimits.publicApi,
  errorPolicy: v2WorkspaceErrorPolicies.concealWorkspaceAuthorization,
  mapInput: ({ params }) => ({ workspaceId: params.workspaceId }),
  useCase: readFlowWorkspaceSummaryUseCase,
  present: (summary) => ({ data: summary }),
  headSafe: false,
})
