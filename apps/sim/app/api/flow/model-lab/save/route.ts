import { NextResponse } from 'next/server'
import { saveFlowModelLabContract } from '@/lib/api/contracts/flow'
import {
  defineInternalJsonRoute,
  internalRateLimits,
  internalSessionAuth,
} from '@/lib/api/server/routes'
import { internalOrganizationErrorPolicy } from '@/lib/api/server/routes/organizations'
import { saveFlowModelLabUseCase } from '@/lib/flow/application/model-lab'
import { flowModelLabOperations } from '@/lib/flow/application/operations'
import { getFlowStudioEnabledConfig } from '@/lib/flow/config.server'

export const dynamic = 'force-dynamic'

export const POST = defineInternalJsonRoute({
  contract: saveFlowModelLabContract,
  auth: internalSessionAuth,
  operation: flowModelLabOperations.save,
  rateLimit: internalRateLimits.user({ bucketName: 'flow.model_lab.save' }),
  errorPolicy: internalOrganizationErrorPolicy,
  parseOptions: {
    maxBodyBytes: 8192,
    validationErrorResponse: () =>
      NextResponse.json({ error: 'Invalid Model Lab request' }, { status: 400 }),
  },
  mapInput: ({ body }) => ({
    ...body,
    organizationId: getFlowStudioEnabledConfig().organizationId,
  }),
  useCase: saveFlowModelLabUseCase,
  staticResponseHeaders: { 'Cache-Control': 'private, no-store' },
})
