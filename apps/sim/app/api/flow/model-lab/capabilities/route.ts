import { NextResponse } from 'next/server'
import { readFlowModelLabCapabilitiesContract } from '@/lib/api/contracts/flow'
import {
  defineInternalJsonRoute,
  internalOrchestrationErrorPolicy,
  internalRateLimits,
  internalSessionAuth,
} from '@/lib/api/server/routes'
import { readFlowModelLabCapabilitiesUseCase } from '@/lib/flow/application/model-lab'
import { flowModelLabOperations } from '@/lib/flow/application/operations'
import { getFlowStudioEnabledConfig } from '@/lib/flow/config.server'

export const dynamic = 'force-dynamic'

export const POST = defineInternalJsonRoute({
  contract: readFlowModelLabCapabilitiesContract,
  auth: internalSessionAuth,
  operation: flowModelLabOperations.capabilities,
  rateLimit: internalRateLimits.user({ bucketName: 'flow.model_lab.capabilities' }),
  errorPolicy: internalOrchestrationErrorPolicy,
  parseOptions: {
    maxBodyBytes: 8192,
    validationErrorResponse: () =>
      NextResponse.json({ error: 'Invalid Model Lab request' }, { status: 400 }),
  },
  mapInput: ({ body }) => ({
    ...body,
    organizationId: getFlowStudioEnabledConfig().organizationId,
  }),
  useCase: readFlowModelLabCapabilitiesUseCase,
  staticResponseHeaders: { 'Cache-Control': 'private, no-store' },
})
