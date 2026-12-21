import { z } from 'zod'
import { v2ImportWorkflowBaseBodySchema } from '@/lib/api/contracts/v2/workflows'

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
const flowUtcMicrosecondSchema = z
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

const flowModelCostSchema = z
  .string()
  .max(256)
  .regex(/^-?(0|[1-9]\d*)(\.\d+)?$/)
const flowUsageCountSchema = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER)
const flowModelAttemptEvidenceSchema = z.strictObject({
  attemptIndex: z.number().int().min(1).max(FLOW_POSTGRES_INT_MAX),
  provider: flowCodePointStringSchema(80),
  model: flowCodePointStringSchema(240),
  status: flowCodePointStringSchema(40),
  reportedCost: flowModelCostSchema.nullable(),
  estimatedCost: flowModelCostSchema.nullable(),
  estimatedCostBasis: z.enum(['catalog_price', 'paid_equivalent', 'unclassified']).nullable(),
})
const flowTurnModelEvidenceSchema = z
  .strictObject({
    executionId: flowCanonicalUuidSchema,
    status: flowCodePointStringSchema(40),
    nativeExecutionIdAttested: z.string().max(200).nullable(),
    attemptCount: flowUsageCountSchema,
    attempts: z.array(flowModelAttemptEvidenceSchema).max(1),
  })
  .superRefine((evidence, ctx) => {
    if (evidence.attemptCount !== evidence.attempts.length) {
      ctx.addIssue({
        code: 'custom',
        path: ['attemptCount'],
        message: 'Persisted attempt count does not match the complete attempt projection',
      })
    }
  })

const flowDialogueEvidenceSchema = z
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

const flowTurnEvidenceSchema = z
  .strictObject({
    turnId: flowCanonicalUuidSchema,
    dialogueId: flowCanonicalUuidSchema,
    publicationId: flowCanonicalUuidSchema,
    traceId: flowCanonicalUuidSchema,
    boundary: flowTurnBoundarySchema,
    stateRevisionBefore: flowRevisionSchema,
    stateRevisionAfter: flowRevisionSchema,
    createdAt: flowUtcMicrosecondSchema,
    modelEvidence: flowTurnModelEvidenceSchema.nullable().optional(),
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

const flowUsageTotalsSchema = z.strictObject({
  attemptCount: flowUsageCountSchema,
  executionCount: flowUsageCountSchema,
  completedCount: flowUsageCountSchema,
  ongoingCount: flowUsageCountSchema,
  knownCostCount: flowUsageCountSchema,
  unknownCostCount: flowUsageCountSchema,
  reportedCostSum: flowModelCostSchema.nullable(),
  estimatedCostSum: flowModelCostSchema.nullable(),
  knownEffectiveCostSum: flowModelCostSchema.nullable(),
  reportedCostCount: flowUsageCountSchema,
  estimatedCostCount: flowUsageCountSchema,
  estimatedCatalogCount: flowUsageCountSchema,
  estimatedCatalogSum: flowModelCostSchema.nullable(),
  estimatedPaidEquivalentCount: flowUsageCountSchema,
  estimatedPaidEquivalentSum: flowModelCostSchema.nullable(),
  estimatedUnclassifiedCount: flowUsageCountSchema,
  estimatedUnclassifiedSum: flowModelCostSchema.nullable(),
  unknownEstimatedCostCount: flowUsageCountSchema,
  matchingAttemptCount: flowUsageCountSchema,
  otherKnownAttemptCount: flowUsageCountSchema,
  unassignedAttemptCount: flowUsageCountSchema,
  matchingExecutionCount: flowUsageCountSchema,
  otherKnownExecutionCount: flowUsageCountSchema,
  unassignedExecutionCount: flowUsageCountSchema,
})

const flowUsageGroupSchema = flowUsageTotalsSchema.extend({
  provider: flowCodePointStringSchema(80),
  model: flowCodePointStringSchema(240),
})

const flowUsageSummarySchema = z.strictObject({
  total: flowUsageTotalsSchema,
  groups: z.array(flowUsageGroupSchema).max(10_000),
})

function flowUsageFilterSchema(maxCodePoints: number) {
  return flowCodePointStringSchema(maxCodePoints).refine(
    (value) => value.trim().length > 0 && value === value.trim()
  )
}

export const flowUsageSummaryInputSchema = z
  .strictObject({
    fromAt: flowUtcMicrosecondSchema,
    toAt: flowUtcMicrosecondSchema,
    provider: flowUsageFilterSchema(80).optional(),
    model: flowUsageFilterSchema(240).optional(),
    workflowId: flowOpaqueIdSchema.optional(),
  })
  .superRefine((input, ctx) => {
    const fromAt = Date.parse(input.fromAt)
    const toAt = Date.parse(input.toAt)
    const micros = (value: string) => Number(value.slice(20, 26))
    const durationMicros =
      (toAt - fromAt) * 1000 + (micros(input.toAt) % 1000) - (micros(input.fromAt) % 1000)
    if (durationMicros <= 0 || durationMicros > 31 * 24 * 60 * 60 * 1_000_000) {
      ctx.addIssue({
        code: 'custom',
        path: ['toAt'],
        message: 'Usage window must be at most 31 days',
      })
    }
  })

export const flowUsageSummaryResponseSchema = z
  .strictObject({
    workspaceId: flowOpaqueIdSchema,
    status: z.enum(['ready', 'unconfigured']),
    scope: z.enum(['tenant', 'workflow']),
    workflowId: flowConversationOpaque160Schema.nullable(),
    summary: flowUsageSummarySchema.nullable(),
  })
  .superRefine((response, ctx) => {
    if ((response.status === 'unconfigured') !== (response.summary === null)) {
      ctx.addIssue({ code: 'custom', path: ['summary'], message: 'Usage summary status mismatch' })
    }
    if ((response.scope === 'workflow') !== (response.workflowId !== null)) {
      ctx.addIssue({ code: 'custom', path: ['workflowId'], message: 'Usage scope mismatch' })
    }
  })

export type FlowDialogueCursor = z.infer<typeof flowDialogueCursorSchema>
export type FlowTurnCursor = z.infer<typeof flowTurnCursorSchema>
export type FlowConversationList = z.infer<typeof flowConversationListResponseSchema>
export type FlowConversationDetail = z.infer<typeof flowConversationDetailResponseSchema>
export type FlowConversationTurns = z.infer<typeof flowConversationTurnsResponseSchema>
export type FlowUsageSummaryInput = z.infer<typeof flowUsageSummaryInputSchema>
export type FlowUsageSummary = z.infer<typeof flowUsageSummaryResponseSchema>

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

export const flowBlaDemoPublicationInputSchema = z.strictObject({
  sourceWorkspaceId: flowOpaqueIdSchema,
  sourceWorkflowId: flowOpaqueIdSchema,
  requestId: z.enum(['h1-bla-product-demo-v1-client-a', 'h1-bla-product-demo-v1-client-b']),
  expectedRouteVersionId: flowCanonicalUuidSchema,
  ...v2ImportWorkflowBaseBodySchema.pick({
    mappings: true,
    bindings: true,
    dependentValues: true,
  }).shape,
})

export const flowNativeInstallProvenanceSchema = z.strictObject({
  sourceWorkspaceId: flowOpaqueIdSchema,
  sourceWorkflowId: flowOpaqueIdSchema,
  sourceVersion: flowSafeIntegerSchema.min(1),
  sourceExportSha256: flowDigestSchema,
  destinationWorkspaceId: flowOpaqueIdSchema,
  destinationWorkflowId: flowOpaqueIdSchema,
  requestId: flowOpaqueIdSchema,
  requestHash: flowDigestSchema,
  operationId: flowOpaqueIdSchema,
  previewFingerprint: flowDigestSchema,
  mappingSha256: flowDigestSchema,
  destinationDraftFingerprint: flowDigestSchema,
})

export const flowBlaDemoPublicationResponseSchema = z.strictObject({
  workspaceId: flowOpaqueIdSchema,
  workflowId: flowOpaqueIdSchema,
  publicationId: flowCanonicalUuidSchema,
  publicationVersion: z.literal(1),
  status: z.literal('active'),
  routeVersionId: flowCanonicalUuidSchema,
})

export type FlowBlaDemoPublicationInput = z.infer<typeof flowBlaDemoPublicationInputSchema>
export type FlowBlaDemoPublication = z.infer<typeof flowBlaDemoPublicationResponseSchema>

const FLOW_WORKBENCH_CORPUS = 'e7c60062513c60ba307543e2a920e37a5ac9f060a043890e791c03b249a097f6'
const FLOW_WORKBENCH_PACKAGE = '79a05edcd223971a56aad39fd9bc622384feb67e3890fbabfa6c2d3602a5be4f'
const FLOW_WORKBENCH_SUITE = '79853c73a49d69790eab6de692d0f69c16118cbceb5c79f403a97fdee3e73a02'

export const flowBlaWorkbenchInputSchema = z.strictObject({
  fixtureId: z.literal('product-demo'),
  expectedCorpusSemanticHash: z.literal(FLOW_WORKBENCH_CORPUS),
  mode: z.literal('scripted'),
})

const flowWorkbenchSnapshotSchema = z.strictObject({
  boundary: flowTurnBoundarySchema,
  activeFlowId: flowConversationOpaque160Schema,
  activeStepId: flowConversationOpaque160Schema,
  activeStatus: flowConversationOpaque160Schema,
})

const flowWorkbenchActionSchema = z.strictObject({
  semanticActionName: flowConversationOpaque160Schema,
  semanticActionVersion: flowSafeIntegerSchema.min(1),
  executionMode: z.enum(['fixture', 'virtualized']),
  resultCode: flowConversationOpaque160Schema,
})

export const flowBlaWorkbenchResponseSchema = z
  .strictObject({
    workspaceId: flowOpaqueIdSchema,
    fixtureId: z.literal('product-demo'),
    mode: z.literal('scripted'),
    corpusSemanticHash: z.literal(FLOW_WORKBENCH_CORPUS),
    packageSha256: z.literal(FLOW_WORKBENCH_PACKAGE),
    suiteSha256: z.literal(FLOW_WORKBENCH_SUITE),
    noEffect: z.literal(true),
    snapshots: z.array(flowWorkbenchSnapshotSchema).length(5),
    actions: z.array(flowWorkbenchActionSchema).length(10),
  })
  .refine((result) => {
    const last = result.snapshots.at(-1)
    return last?.boundary === 'idle' && last.activeStatus === 'completed'
  }, 'Workbench must complete at an idle boundary')

export type FlowBlaWorkbench = z.infer<typeof flowBlaWorkbenchResponseSchema>
export type FlowBlaWorkbenchInput = z.infer<typeof flowBlaWorkbenchInputSchema>
export type FlowBlaWorkbenchRequest = FlowWorkspaceSummaryRequest & FlowBlaWorkbenchInput

export const flowModelLabAssertionSchema = z.strictObject({
  organizationId: flowOpaqueIdSchema,
  actorUserId: flowOpaqueIdSchema,
  requestId: flowOpaqueIdSchema,
})

export const flowModelLabSnapshotInputSchema = z.strictObject({
  capabilityDefinitionId: flowCanonicalUuidSchema,
})

export const flowModelLabSaveInputSchema = flowModelLabSnapshotInputSchema.extend({
  candidateProfileIds: z
    .array(flowCanonicalUuidSchema)
    .min(1)
    .max(3)
    .refine((ids) => new Set(ids).size === ids.length, 'Candidate profiles must be distinct'),
  enableSelectedForProduction: z.boolean(),
})

export const flowModelLabRollbackInputSchema = flowModelLabSnapshotInputSchema.extend({
  sourceVersionId: flowCanonicalUuidSchema,
})

const flowModelLabAttemptPolicySchema = z
  .strictObject({
    max_total_attempts: flowDatabaseVersionSchema,
    semantic_repair_limit: z.number().int().min(0).max(1),
    timeout_seconds: flowDatabaseVersionSchema,
    attempt_lease_seconds: flowDatabaseVersionSchema,
  })
  .refine((policy) => policy.attempt_lease_seconds <= policy.timeout_seconds)

const flowModelLabCapabilitySchema = z.strictObject({
  capability_definition_id: flowCanonicalUuidSchema,
  key: z.string(),
  name: z.string(),
  version: flowDatabaseVersionSchema,
  required_model_features: z.array(z.string()),
  // Flow #379 is a separate delivery. An older integrated receiver omits this field.
  attempt_policy: flowModelLabAttemptPolicySchema.optional(),
})

export const flowModelLabCapabilitiesSchema = z.array(
  flowModelLabCapabilitySchema.extend({
    description: z.string().nullable(),
    owner: z.string(),
  })
)

const flowModelLabProfileSchema = z.strictObject({
  profile_id: flowCanonicalUuidSchema,
  profile_key: z.string(),
  profile_name: z.string(),
  profile_version: flowDatabaseVersionSchema,
  provider: z.string(),
  model: z.string(),
  display_name: z.string(),
  production_eligible: z.boolean(),
  compatible: z.boolean(),
  evidence_badge: z.enum(['untested', 'known-failure', 'tested']),
  provider_state: z.enum([
    'unknown',
    'unavailable',
    'healthy',
    'healthy/authenticated',
    'healthy/unauthenticated',
  ]),
  billing_mode: z.string(),
})

const flowModelLabRouteSchema = z.strictObject({
  route_id: flowCanonicalUuidSchema,
  route_version_id: flowCanonicalUuidSchema,
  version: flowDatabaseVersionSchema,
  candidate_profile_ids: z.array(flowCanonicalUuidSchema),
  contract_version: z.string().nullable(),
})

export const flowModelLabVersionSchema = flowModelLabRouteSchema.omit({ route_id: true }).extend({
  published_at: z.string(),
})

export const flowModelLabRollbackVersionSchema = flowModelLabVersionSchema.extend({
  source_version_id: flowCanonicalUuidSchema,
})

export const flowModelLabSnapshotSchema = z.strictObject({
  capability: flowModelLabCapabilitySchema,
  scope: z.strictObject({ type: z.literal('system'), tenant_id: z.null(), workflow_id: z.null() }),
  profiles: z.array(flowModelLabProfileSchema),
  explicit_route: flowModelLabRouteSchema.nullable(),
  effective_route: flowModelLabRouteSchema
    .extend({
      source: z.enum(['system_capability', 'system_default']),
    })
    .nullable(),
  history: z.array(flowModelLabVersionSchema),
})

export type FlowModelLabActor = Omit<z.infer<typeof flowModelLabAssertionSchema>, 'requestId'>
export type FlowModelLabSnapshotInput = z.infer<typeof flowModelLabSnapshotInputSchema>
export type FlowModelLabSaveInput = z.infer<typeof flowModelLabSaveInputSchema>
export type FlowModelLabRollbackInput = z.infer<typeof flowModelLabRollbackInputSchema>
export type FlowModelLabSnapshot = z.infer<typeof flowModelLabSnapshotSchema>
