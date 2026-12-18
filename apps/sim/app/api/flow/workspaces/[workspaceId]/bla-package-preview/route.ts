import { NextResponse } from 'next/server'
import { previewFlowBlaPackageContract } from '@/lib/api/contracts/flow'
import {
  defineInternalJsonRoute,
  internalRateLimits,
  internalSessionAuth,
} from '@/lib/api/server/routes'
import { flowWorkspaceOperations } from '@/lib/flow/application/operations'
import { previewFlowBlaPackageUseCase } from '@/lib/flow/application/preview-bla-package'
import { internalWorkspaceErrorPolicies } from '@/lib/workspaces/api/route-policies'

export const dynamic = 'force-dynamic'

const FLOW_BLA_PREVIEW_WIRE_MAX_BYTES = 6 * 1024 * 1024 + 4096

export const POST = defineInternalJsonRoute({
  contract: previewFlowBlaPackageContract,
  auth: internalSessionAuth,
  operation: flowWorkspaceOperations.blaPreview,
  rateLimit: internalRateLimits.user({ bucketName: 'flow.workspace.bla.preview' }),
  errorPolicy: internalWorkspaceErrorPolicies.concealWorkspaceAuthorization,
  parseOptions: {
    maxBodyBytes: FLOW_BLA_PREVIEW_WIRE_MAX_BYTES,
    validationErrorResponse: () =>
      NextResponse.json({ error: 'Invalid BLA preview request' }, { status: 400 }),
  },
  mapInput: ({ params, body }) => ({
    workspaceId: params.workspaceId,
    payload: body.payload,
  }),
  useCase: previewFlowBlaPackageUseCase,
  staticResponseHeaders: { 'Cache-Control': 'private, no-store' },
})
