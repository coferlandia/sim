import { NextResponse } from 'next/server'
import { runFlowBlaWorkbenchContract } from '@/lib/api/contracts/flow'
import {
  defineInternalJsonRoute,
  internalRateLimits,
  internalSessionAuth,
} from '@/lib/api/server/routes'
import { flowWorkspaceOperations } from '@/lib/flow/application/operations'
import { runFlowBlaWorkbenchUseCase } from '@/lib/flow/application/run-bla-workbench'
import { internalWorkspaceErrorPolicies } from '@/lib/workspaces/api/route-policies'

export const dynamic = 'force-dynamic'

const FLOW_BLA_WORKBENCH_WIRE_MAX_BYTES = 8192

export const POST = defineInternalJsonRoute({
  contract: runFlowBlaWorkbenchContract,
  auth: internalSessionAuth,
  operation: flowWorkspaceOperations.blaWorkbenchRun,
  rateLimit: internalRateLimits.user({ bucketName: 'flow.workspace.bla.workbench.run' }),
  errorPolicy: internalWorkspaceErrorPolicies.concealWorkspaceAuthorization,
  parseOptions: {
    maxBodyBytes: FLOW_BLA_WORKBENCH_WIRE_MAX_BYTES,
    validationErrorResponse: () =>
      NextResponse.json({ error: 'Invalid BLA Workbench request' }, { status: 400 }),
  },
  mapInput: ({ params, body }) => ({
    workspaceId: params.workspaceId,
    fixtureId: body.fixtureId,
    expectedCorpusSemanticHash: body.expectedCorpusSemanticHash,
    mode: body.mode,
  }),
  useCase: runFlowBlaWorkbenchUseCase,
  staticResponseHeaders: { 'Cache-Control': 'private, no-store' },
})
