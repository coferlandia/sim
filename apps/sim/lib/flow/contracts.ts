import { z } from 'zod'

/** Flow 306-A OpaqueId: printable non-space ASCII, bounded for the private assertion boundary. */
export const flowOpaqueIdSchema = z
  .string()
  .min(1)
  .max(160)
  .regex(/^[!-~]+$/)

export const flowWorkspaceAssertionSchema = z.strictObject({
  organizationId: flowOpaqueIdSchema,
  workspaceId: flowOpaqueIdSchema,
  actorUserId: flowOpaqueIdSchema,
  requestId: flowOpaqueIdSchema,
})

const unconfiguredWorkspaceSummarySchema = z.strictObject({
  workspaceId: flowOpaqueIdSchema,
  flowTenantId: z.null(),
  status: z.literal('unconfigured'),
})

export const readyWorkspaceSummarySchema = z.strictObject({
  workspaceId: flowOpaqueIdSchema,
  flowTenantId: z.string().uuid(),
  status: z.literal('ready'),
})

export const flowWorkspaceSummarySchema = z.discriminatedUnion('status', [
  unconfiguredWorkspaceSummarySchema,
  readyWorkspaceSummarySchema,
])

export type FlowWorkspaceReady = z.infer<typeof readyWorkspaceSummarySchema>
export type FlowWorkspaceSummary = z.infer<typeof flowWorkspaceSummarySchema>
export type FlowWorkspaceSummaryRequest = Omit<
  z.infer<typeof flowWorkspaceAssertionSchema>,
  'requestId'
>
