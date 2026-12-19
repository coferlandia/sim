import { NextResponse } from 'next/server'
import { publishFlowBlaDemoContract } from '@/lib/api/contracts/flow'
import {
  defineInternalJsonRoute,
  internalRateLimits,
  internalSessionAuth,
} from '@/lib/api/server/routes'
import { flowWorkspaceOperations } from '@/lib/flow/application/operations'
import { publishFlowBlaDemoUseCase } from '@/lib/flow/application/publish-bla-demo'
import { internalWorkspaceErrorPolicies } from '@/lib/workspaces/api/route-policies'

export const dynamic = 'force-dynamic'

export const POST = defineInternalJsonRoute({
  contract: publishFlowBlaDemoContract,
  auth: internalSessionAuth,
  operation: flowWorkspaceOperations.blaDemoPublish,
  rateLimit: internalRateLimits.user({ bucketName: 'flow.workspace.bla.demo.publish' }),
  errorPolicy: internalWorkspaceErrorPolicies.concealWorkspaceAuthorization,
  parseOptions: {
    maxBodyBytes: 64 * 1024,
    validationErrorResponse: () =>
      NextResponse.json({ error: 'Invalid BLA demo publication request' }, { status: 400 }),
  },
  mapInput: ({ params, body }) => ({ ...body, workspaceId: params.workspaceId }),
  useCase: publishFlowBlaDemoUseCase,
  staticResponseHeaders: { 'Cache-Control': 'private, no-store' },
})
