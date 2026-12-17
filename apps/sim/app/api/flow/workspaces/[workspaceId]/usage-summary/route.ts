import { NextResponse } from 'next/server'
import { readFlowUsageSummaryContract } from '@/lib/api/contracts/flow'
import {
  defineInternalJsonRoute,
  internalRateLimits,
  internalSessionAuth,
} from '@/lib/api/server/routes'
import { flowWorkspaceOperations } from '@/lib/flow/application/operations'
import { readFlowUsageSummaryUseCase } from '@/lib/flow/application/read-usage-summary'
import { internalWorkspaceErrorPolicies } from '@/lib/workspaces/api/route-policies'

export const dynamic = 'force-dynamic'

export const POST = defineInternalJsonRoute({
  contract: readFlowUsageSummaryContract,
  auth: internalSessionAuth,
  operation: flowWorkspaceOperations.usageSummary,
  rateLimit: internalRateLimits.user({ bucketName: 'flow.workspace.usage.summary' }),
  errorPolicy: internalWorkspaceErrorPolicies.concealWorkspaceAuthorization,
  parseOptions: {
    maxBodyBytes: 8192,
    validationErrorResponse: () =>
      NextResponse.json({ error: 'Invalid Flow usage request' }, { status: 400 }),
  },
  mapInput: ({ params, body }) => ({ workspaceId: params.workspaceId, ...body }),
  useCase: readFlowUsageSummaryUseCase,
  staticResponseHeaders: { 'Cache-Control': 'private, no-store' },
})
