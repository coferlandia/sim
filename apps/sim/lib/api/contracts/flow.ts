import { z } from 'zod'
import { noInputSchema } from '@/lib/api/contracts/primitives'
import { defineRouteContract } from '@/lib/api/contracts/types'
import { flowOpaqueIdSchema, flowWorkspaceSummarySchema } from '@/lib/flow/contracts'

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
