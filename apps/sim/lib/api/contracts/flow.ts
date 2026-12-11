import { z } from 'zod'
import { noInputSchema } from '@/lib/api/contracts/primitives'
import { defineRouteContract } from '@/lib/api/contracts/types'
import {
  flowBlaPackagePreviewInputSchema,
  flowBlaPackagePreviewResponseSchema,
  flowOpaqueIdSchema,
  flowWorkspaceSummarySchema,
  readyWorkspaceSummarySchema,
} from '@/lib/flow/contracts'

export const readFlowWorkspaceSummaryContract = defineRouteContract({
  method: 'GET',
  path: '/api/flow/workspaces/[workspaceId]/summary',
  params: z.strictObject({ workspaceId: flowOpaqueIdSchema }),
  query: noInputSchema,
  response: {
    mode: 'json',
    schema: flowWorkspaceSummarySchema,
  },
})

export const initializeFlowWorkspaceContract = defineRouteContract({
  method: 'POST',
  path: '/api/flow/workspaces/[workspaceId]/initialize',
  params: z.strictObject({ workspaceId: flowOpaqueIdSchema }),
  query: noInputSchema,
  body: noInputSchema,
  response: {
    mode: 'json',
    schema: readyWorkspaceSummarySchema,
  },
})


export const previewFlowBlaPackageContract = defineRouteContract({
  method: 'POST',
  path: '/api/flow/workspaces/[workspaceId]/bla-package-preview',
  params: z.strictObject({ workspaceId: flowOpaqueIdSchema }),
  query: noInputSchema,
  body: flowBlaPackagePreviewInputSchema,
  response: {
    mode: 'json',
    schema: flowBlaPackagePreviewResponseSchema,
  },
})
