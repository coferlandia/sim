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


const flowDigestSchema = z.string().regex(/^[0-9a-f]{64}$/)
const flowSafeIntegerSchema = z
  .number()
  .int()
  .min(Number.MIN_SAFE_INTEGER)
  .max(Number.MAX_SAFE_INTEGER)

export const flowBlaPackagePreviewInputSchema = z.strictObject({
  payload: z.string(),
})

const flowBlaPreviewFlowSchema = z.strictObject({
  flowId: z.string(),
  flowVersion: flowSafeIntegerSchema,
  semanticHash: flowDigestSchema,
  startable: z.boolean(),
})

const flowBlaPreviewActionSchema = z.strictObject({
  name: z.string(),
  version: flowSafeIntegerSchema,
  resultCodes: z.array(z.string()),
})

export const flowBlaPackagePreviewResponseSchema = z.strictObject({
  workspaceId: flowOpaqueIdSchema,
  payloadSha256: flowDigestSchema,
  applicationId: z.string(),
  packageVersion: z.string(),
  applicationContractHash: flowDigestSchema,
  corpusSemanticHash: flowDigestSchema,
  flows: z.array(flowBlaPreviewFlowSchema),
  declaredActions: z.array(flowBlaPreviewActionSchema),
  slotCount: flowSafeIntegerSchema,
})

export type FlowBlaPackagePreview = z.infer<typeof flowBlaPackagePreviewResponseSchema>
export type FlowBlaPackagePreviewInput = z.infer<typeof flowBlaPackagePreviewInputSchema>
export type FlowBlaPackagePreviewRequest = FlowWorkspaceSummaryRequest &
  FlowBlaPackagePreviewInput
