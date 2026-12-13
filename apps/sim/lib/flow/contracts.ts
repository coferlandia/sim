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

const flowCanonicalUuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
const flowUtcMicrosecondPattern = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})\.(\d{6})Z$/
const flowRevisionPattern = /^(0|[1-9]\d*)$/

function isValidUtcMicrosecondTimestamp(value: string): boolean {
  const match = flowUtcMicrosecondPattern.exec(value)
  if (!match) return false

  const year = Number(match[1])
  const month = Number(match[2])
  const day = Number(match[3])
  const hour = Number(match[4])
  const minute = Number(match[5])
  const second = Number(match[6])
  if (
    year < 1 ||
    year > 9999 ||
    month < 1 ||
    month > 12 ||
    hour > 23 ||
    minute > 59 ||
    second > 59
  ) {
    return false
  }

  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0)
  const daysInMonth = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]
  return day >= 1 && day <= daysInMonth[month - 1]
}

export const flowCanonicalUuidSchema = z.string().regex(flowCanonicalUuidPattern)
export const flowUtcMicrosecondSchema = z
  .string()
  .length(27)
  .regex(flowUtcMicrosecondPattern)
  .refine(isValidUtcMicrosecondTimestamp)
export const flowConversationPageLimitSchema = z.number().int().min(1).max(100)

export const flowDialogueCursorSchema = z.strictObject({
  organizationId: flowOpaqueIdSchema,
  workspaceId: flowOpaqueIdSchema,
  updatedAt: flowUtcMicrosecondSchema,
  dialogueId: flowCanonicalUuidSchema,
})

export const flowTurnCursorSchema = z.strictObject({
  organizationId: flowOpaqueIdSchema,
  workspaceId: flowOpaqueIdSchema,
  dialogueId: flowCanonicalUuidSchema,
  createdAt: flowUtcMicrosecondSchema,
  turnId: flowCanonicalUuidSchema,
})

const FLOW_POSTGRES_INT_MAX = 2_147_483_647
const FLOW_POSTGRES_BIGINT_MAX = 9_223_372_036_854_775_807n

function hasLoneSurrogate(value: string): boolean {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index)
    if (code >= 0xd800 && code <= 0xdbff) {
      const next = value.charCodeAt(index + 1)
      if (!(next >= 0xdc00 && next <= 0xdfff)) return true
      index += 1
    } else if (code >= 0xdc00 && code <= 0xdfff) {
      return true
    }
  }
  return false
}

function flowCodePointStringSchema(maxCodePoints: number) {
  return z
    .string()
    .min(1)
    .refine((value) => !hasLoneSurrogate(value) && Array.from(value).length <= maxCodePoints)
}

const flowConversationOpaque160Schema = flowCodePointStringSchema(160)
const flowRuntimeVersionSchema = flowCodePointStringSchema(80)
const flowDatabaseVersionSchema = z.number().int().min(1).max(FLOW_POSTGRES_INT_MAX)
const flowTurnBoundarySchema = z.enum(['wait_user', 'idle', 'external_wait'])
const flowRevisionSchema = z
  .string()
  .regex(flowRevisionPattern)
  .refine((value) => !flowRevisionPattern.test(value) || BigInt(value) <= FLOW_POSTGRES_BIGINT_MAX)

export const flowDialogueEvidenceSchema = z
  .strictObject({
    dialogueId: flowCanonicalUuidSchema,
    publicationId: flowCanonicalUuidSchema,
    workflowId: flowConversationOpaque160Schema,
    publicationVersion: flowDatabaseVersionSchema,
    publicationStatus: z.enum(['active', 'retired']),
    applicationId: flowConversationOpaque160Schema,
    packageVersion: flowConversationOpaque160Schema,
    applicationContractHash: flowDigestSchema,
    corpusSemanticHash: flowDigestSchema,
    modelRouteVersionId: flowCanonicalUuidSchema,
    modelCapabilityVersion: z.union([z.literal(1), z.literal(2), z.literal(3)]),
    runtimeVersion: flowRuntimeVersionSchema,
    schemaVersion: flowDatabaseVersionSchema,
    boundary: flowTurnBoundarySchema,
    stateRevision: flowRevisionSchema,
    createdAt: flowUtcMicrosecondSchema,
    updatedAt: flowUtcMicrosecondSchema,
  })
  .superRefine((dialogue, ctx) => {
    if (dialogue.updatedAt < dialogue.createdAt) {
      ctx.addIssue({
        code: 'custom',
        path: ['updatedAt'],
        message: 'Dialogue update precedes creation',
      })
    }
  })

export const flowTurnEvidenceSchema = z
  .strictObject({
    turnId: flowCanonicalUuidSchema,
    dialogueId: flowCanonicalUuidSchema,
    publicationId: flowCanonicalUuidSchema,
    traceId: flowCanonicalUuidSchema,
    boundary: flowTurnBoundarySchema,
    stateRevisionBefore: flowRevisionSchema,
    stateRevisionAfter: flowRevisionSchema,
    createdAt: flowUtcMicrosecondSchema,
  })
  .superRefine((turn, ctx) => {
    if (
      flowRevisionPattern.test(turn.stateRevisionBefore) &&
      flowRevisionPattern.test(turn.stateRevisionAfter) &&
      BigInt(turn.stateRevisionAfter) < BigInt(turn.stateRevisionBefore)
    ) {
      ctx.addIssue({
        code: 'custom',
        path: ['stateRevisionAfter'],
        message: 'Turn revision moves backwards',
      })
    }
  })

export const flowConversationListResponseSchema = z
  .strictObject({
    workspaceId: flowOpaqueIdSchema,
    status: z.enum(['ready', 'unconfigured']),
    items: z.array(flowDialogueEvidenceSchema).max(100),
    nextBefore: flowDialogueCursorSchema.nullable(),
  })
  .superRefine((page, ctx) => {
    if (page.status === 'unconfigured' && (page.items.length > 0 || page.nextBefore !== null)) {
      ctx.addIssue({
        code: 'custom',
        message: 'Unconfigured conversation page must be empty',
      })
    }
  })

export const flowConversationDetailResponseSchema = z.strictObject({
  workspaceId: flowOpaqueIdSchema,
  dialogue: flowDialogueEvidenceSchema,
})

export const flowConversationTurnsResponseSchema = z.strictObject({
  workspaceId: flowOpaqueIdSchema,
  dialogueId: flowCanonicalUuidSchema,
  items: z.array(flowTurnEvidenceSchema).max(100),
  nextAfter: flowTurnCursorSchema.nullable(),
})

export type FlowDialogueCursor = z.infer<typeof flowDialogueCursorSchema>
export type FlowTurnCursor = z.infer<typeof flowTurnCursorSchema>
export type FlowConversationList = z.infer<typeof flowConversationListResponseSchema>
export type FlowConversationDetail = z.infer<typeof flowConversationDetailResponseSchema>
export type FlowConversationTurns = z.infer<typeof flowConversationTurnsResponseSchema>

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
export type FlowBlaPackagePreviewRequest = FlowWorkspaceSummaryRequest & FlowBlaPackagePreviewInput
