import { readFlowWorkspaceSummaryContract } from '@/lib/api/contracts/flow'
import {
  defineInternalJsonRoute,
  internalRateLimits,
  internalSessionAuth,
} from '@/lib/api/server/routes'
import { flowWorkspaceOperations } from '@/lib/flow/application/operations'
import { readFlowWorkspaceSummaryUseCase } from '@/lib/flow/application/read-workspace-summary'
import { internalWorkspaceErrorPolicies } from '@/lib/workspaces/api/route-policies'

export const dynamic = 'force-dynamic'

export const GET = defineInternalJsonRoute({
  contract: readFlowWorkspaceSummaryContract,
  auth: internalSessionAuth,
  operation: flowWorkspaceOperations.summaryRead,
  rateLimit: internalRateLimits.user({ bucketName: 'flow.workspace.summary.read' }),
  errorPolicy: internalWorkspaceErrorPolicies.concealWorkspaceAuthorization,
  mapInput: ({ params }) => ({ workspaceId: params.workspaceId }),
  useCase: readFlowWorkspaceSummaryUseCase,
  headSafe: false,
  staticResponseHeaders: { 'Cache-Control': 'private, no-store' },
})
