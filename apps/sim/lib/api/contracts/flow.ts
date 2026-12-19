import { z } from 'zod'
import { noInputSchema } from '@/lib/api/contracts/primitives'
import { defineRouteContract } from '@/lib/api/contracts/types'
import {
  flowBlaDemoPublicationInputSchema,
  flowBlaDemoPublicationResponseSchema,
  flowBlaPackagePreviewInputSchema,
  flowBlaPackagePreviewResponseSchema,
  flowBlaWorkbenchInputSchema,
  flowBlaWorkbenchResponseSchema,
  flowCanonicalUuidSchema,
  flowConversationDetailResponseSchema,
  flowConversationListResponseSchema,
  flowConversationPageLimitSchema,
  flowConversationTurnsResponseSchema,
  flowDialogueCursorSchema,
  flowModelLabCapabilitiesSchema,
  flowModelLabRollbackInputSchema,
  flowModelLabRollbackVersionSchema,
  flowModelLabSaveInputSchema,
  flowModelLabSnapshotInputSchema,
  flowModelLabSnapshotSchema,
  flowModelLabVersionSchema,
  flowOpaqueIdSchema,
  flowTurnCursorSchema,
  flowUsageSummaryInputSchema,
  flowUsageSummaryResponseSchema,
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

export const runFlowBlaWorkbenchContract = defineRouteContract({
  method: 'POST',
  path: '/api/flow/workspaces/[workspaceId]/bla-workbench-run',
  params: z.strictObject({ workspaceId: flowOpaqueIdSchema }),
  query: noInputSchema,
  body: flowBlaWorkbenchInputSchema,
  response: {
    mode: 'json',
    schema: flowBlaWorkbenchResponseSchema,
  },
})

export const publishFlowBlaDemoContract = defineRouteContract({
  method: 'POST',
  path: '/api/flow/workspaces/[workspaceId]/bla-demo-publication',
  params: z.strictObject({ workspaceId: flowOpaqueIdSchema }),
  query: noInputSchema,
  body: flowBlaDemoPublicationInputSchema,
  response: {
    mode: 'json',
    schema: flowBlaDemoPublicationResponseSchema,
  },
})

export const readFlowConversationListContract = defineRouteContract({
  method: 'POST',
  path: '/api/flow/workspaces/[workspaceId]/conversation-list',
  params: z.strictObject({ workspaceId: flowOpaqueIdSchema }),
  query: noInputSchema,
  body: z.strictObject({
    limit: flowConversationPageLimitSchema.default(50),
    before: flowDialogueCursorSchema.nullable().default(null),
  }),
  response: {
    mode: 'json',
    schema: flowConversationListResponseSchema,
  },
})

export const readFlowConversationDetailContract = defineRouteContract({
  method: 'POST',
  path: '/api/flow/workspaces/[workspaceId]/conversation-detail',
  params: z.strictObject({ workspaceId: flowOpaqueIdSchema }),
  query: noInputSchema,
  body: z.strictObject({
    dialogueId: flowCanonicalUuidSchema,
  }),
  response: {
    mode: 'json',
    schema: flowConversationDetailResponseSchema,
  },
})

export const readFlowConversationTurnsContract = defineRouteContract({
  method: 'POST',
  path: '/api/flow/workspaces/[workspaceId]/conversation-turns',
  params: z.strictObject({ workspaceId: flowOpaqueIdSchema }),
  query: noInputSchema,
  body: z
    .strictObject({
      dialogueId: flowCanonicalUuidSchema,
      limit: flowConversationPageLimitSchema.default(50),
      after: flowTurnCursorSchema.nullable().default(null),
    })
    .superRefine((body, ctx) => {
      if (body.after && body.after.dialogueId !== body.dialogueId) {
        ctx.addIssue({
          code: 'custom',
          path: ['after', 'dialogueId'],
          message: 'Turn cursor dialogue mismatch',
        })
      }
    }),
  response: {
    mode: 'json',
    schema: flowConversationTurnsResponseSchema,
  },
})

export const readFlowUsageSummaryContract = defineRouteContract({
  method: 'POST',
  path: '/api/flow/workspaces/[workspaceId]/usage-summary',
  params: z.strictObject({ workspaceId: flowOpaqueIdSchema }),
  query: noInputSchema,
  body: flowUsageSummaryInputSchema,
  response: {
    mode: 'json',
    schema: flowUsageSummaryResponseSchema,
  },
})

export const readFlowModelLabCapabilitiesContract = defineRouteContract({
  method: 'POST',
  path: '/api/flow/model-lab/capabilities',
  params: noInputSchema,
  query: noInputSchema,
  body: noInputSchema,
  response: { mode: 'json', schema: flowModelLabCapabilitiesSchema },
})

export const readFlowModelLabSnapshotContract = defineRouteContract({
  method: 'POST',
  path: '/api/flow/model-lab/snapshot',
  params: noInputSchema,
  query: noInputSchema,
  body: flowModelLabSnapshotInputSchema,
  response: { mode: 'json', schema: flowModelLabSnapshotSchema },
})

export const saveFlowModelLabContract = defineRouteContract({
  method: 'POST',
  path: '/api/flow/model-lab/save',
  params: noInputSchema,
  query: noInputSchema,
  body: flowModelLabSaveInputSchema,
  response: { mode: 'json', schema: flowModelLabVersionSchema },
})

export const rollbackFlowModelLabContract = defineRouteContract({
  method: 'POST',
  path: '/api/flow/model-lab/rollback',
  params: noInputSchema,
  query: noInputSchema,
  body: flowModelLabRollbackInputSchema,
  response: { mode: 'json', schema: flowModelLabRollbackVersionSchema },
})
