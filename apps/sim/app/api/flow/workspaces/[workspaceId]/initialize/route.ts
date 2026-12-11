import { initializeFlowWorkspaceContract } from '@/lib/api/contracts/flow'
import {
  defineInternalJsonRoute,
  internalRateLimits,
  internalSessionAuth,
} from '@/lib/api/server/routes'
import { initializeFlowWorkspaceUseCase } from '@/lib/flow/application/initialize-workspace'
import { flowWorkspaceOperations } from '@/lib/flow/application/operations'
import { internalWorkspaceErrorPolicies } from '@/lib/workspaces/api/route-policies'

export const dynamic = 'force-dynamic'

export const POST = defineInternalJsonRoute({
  contract: initializeFlowWorkspaceContract,
  auth: internalSessionAuth,
  operation: flowWorkspaceOperations.initialize,
  rateLimit: internalRateLimits.user({ bucketName: 'flow.workspace.initialize' }),
  errorPolicy: internalWorkspaceErrorPolicies.concealWorkspaceAuthorization,
  mapInput: ({ params }) => ({ workspaceId: params.workspaceId }),
  useCase: initializeFlowWorkspaceUseCase,
  staticResponseHeaders: { 'Cache-Control': 'private, no-store' },
})
