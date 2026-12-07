import { z } from 'zod'

const workspaceIdSchema = z.string().min(1)

const unconfiguredWorkspaceSummarySchema = z.strictObject({
  workspaceId: workspaceIdSchema,
  flowTenantId: z.null(),
  status: z.literal('unconfigured'),
})

const readyWorkspaceSummarySchema = z.strictObject({
  workspaceId: workspaceIdSchema,
  flowTenantId: z.string().uuid(),
  status: z.literal('ready'),
})

export const flowWorkspaceSummarySchema = z.discriminatedUnion('status', [
  unconfiguredWorkspaceSummarySchema,
  readyWorkspaceSummarySchema,
])

export type FlowWorkspaceSummary = z.infer<typeof flowWorkspaceSummarySchema>

export interface FlowWorkspaceSummaryRequest {
  organizationId: string
  workspaceId: string
  actorUserId: string
}
