import type { Principal } from '@sim/auth/principal'
import { db } from '@sim/db'
import {
  member,
  organization,
  permissions,
  user,
  workflow,
  workflowDeploymentVersion,
  workspace,
  workspaceEnvironment,
} from '@sim/db/schema'
import { deleteWorkspaceFixture, insertWorkspaceFixture } from '@sim/db/testing/workspace-fixtures'
import { envFlagsMock, resetEnvFlagsMock, setEnvFlags } from '@sim/testing/mocks/env-flags.mock'
import { generateId } from '@sim/utils/id'
import { eq } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { importWorkflow } from '@/lib/workflows/application/import-export'
import { loadWorkflowDeploymentSnapshot } from '@/lib/workflows/persistence/utils'
import type { WorkflowState } from '@/stores/workflows/workflow/types'

vi.mock('@/lib/core/config/env-flags', () => envFlagsMock)

import { publishFlowBlaDemoUseCase } from '@/lib/flow/application/publish-bla-demo'

const organizationId = generateId()
const userId = generateId()
const libraryWorkspaceId = generateId()
const destinationWorkspaceId = generateId()
const libraryPermissionId = generateId()
const destinationPermissionId = generateId()
const sessionId = generateId()
const destinationEnvironmentId = generateId()
const deploymentVersionId = generateId()
const principal: Principal = { kind: 'session', userId, sessionId }
const requestId = 'h1-bla-product-demo-v1-client-a'
const expectedRouteVersionId = '23fb2276-65fc-45fa-8da7-064e4e49e0f3'
const oldEnv = new Map<string, string | undefined>()

const referenceWorkflow = {
  blocks: {
    start: {
      id: 'start',
      type: 'start_trigger',
      name: 'Start',
      position: { x: 0, y: 0 },
      subBlocks: {
        inputFormat: {
          id: 'inputFormat',
          type: 'input-format',
          value: [
            { name: 'input', type: 'string', value: '' },
            { name: 'conversationId', type: 'string', value: '' },
          ],
        },
        runMetadata: { id: 'runMetadata', type: 'switch', value: true },
      },
      outputs: {},
      enabled: true,
    },
    sim_chat_turn: {
      id: 'sim_chat_turn',
      type: 'api',
      name: 'BLA Chat Turn',
      position: { x: 320, y: 0 },
      subBlocks: {
        url: {
          id: 'url',
          type: 'short-input',
          value: '{{COFERLANDIA_FLOW_BASE_URL}}/semantic/v1/sim-chat/turn',
        },
        method: { id: 'method', type: 'dropdown', value: 'POST' },
        params: { id: 'params', type: 'table', value: [] },
        headers: {
          id: 'headers',
          type: 'table',
          value: [
            { id: 'content-type', cells: { Key: 'Content-Type', Value: 'application/json' } },
            {
              id: 'service-auth',
              cells: { Key: 'Authorization', Value: '{{COFERLANDIA_FLOW_AUTH_HEADER}}' },
            },
          ],
        },
        body: {
          id: 'body',
          type: 'code',
          value: {
            input: '<start.input>',
            conversation_id: '<start.conversationId>',
            metadata: {
              workspace_id: '<start.metadata.workspaceId>',
              workflow_id: '<start.metadata.workflowId>',
              execution_id: '<start.metadata.executionId>',
            },
          },
        },
        timeout: { id: 'timeout', type: 'short-input', value: 30000 },
        retries: { id: 'retries', type: 'short-input', value: 0 },
        retryNonIdempotent: { id: 'retryNonIdempotent', type: 'switch', value: false },
        redirectPolicyVersion: {
          id: 'redirectPolicyVersion',
          type: 'short-input',
          value: 'standard-v1',
        },
        sendCredentialsOnCrossOriginRedirect: {
          id: 'sendCredentialsOnCrossOriginRedirect',
          type: 'switch',
          value: false,
        },
      },
      outputs: {},
      enabled: true,
    },
    chat_response: {
      id: 'chat_response',
      type: 'response',
      name: 'Return BLA Chat Turn',
      position: { x: 640, y: 0 },
      subBlocks: {
        dataMode: { id: 'dataMode', type: 'dropdown', value: 'json' },
        data: {
          id: 'data',
          type: 'code',
          value: {
            dialogue_id: '<blachatturn.data.dialogue_id>',
            turn_id: '<blachatturn.data.turn_id>',
            boundary: '<blachatturn.data.boundary>',
            public_response: '<blachatturn.data.public_response>',
            state_revision: '<blachatturn.data.state_revision>',
          },
        },
        status: { id: 'status', type: 'short-input', value: 200 },
        headers: { id: 'headers', type: 'table', value: [] },
      },
      outputs: {},
      enabled: true,
    },
  },
  edges: [
    { id: 'e-start-turn', source: 'start', target: 'sim_chat_turn' },
    { id: 'e-turn-response', source: 'sim_chat_turn', target: 'chat_response' },
  ],
  loops: {},
  parallels: {},
  variables: {},
} as unknown as WorkflowState

describe('Flow BLA demo publication integration', () => {
  beforeAll(async () => {
    setEnvFlags({
      isHosted: true,
      isBillingEnabled: true,
      isAuthDisabled: false,
      isOrganizationsEnabled: true,
      isInvitationsDisabled: false,
      isGoogleAuthDisabled: false,
      registrationMode: 'no-email',
    })
    const now = new Date()
    await db.insert(user).values({
      id: userId,
      name: 'Flow BLA publication fixture',
      email: `${userId}@flow.test`,
      emailVerified: true,
      createdAt: now,
      updatedAt: now,
    })
    await db.insert(organization).values({
      id: organizationId,
      name: 'Flow BLA publication fixture',
      slug: organizationId,
    })
    await db.insert(member).values({
      id: generateId(),
      userId,
      organizationId,
      role: 'admin',
      createdAt: now,
    })
    await insertWorkspaceFixture(db, [
      {
        id: libraryWorkspaceId,
        name: 'BLA Library fixture',
        ownerId: userId,
        billedAccountUserId: userId,
        organizationId,
      },
      {
        id: destinationWorkspaceId,
        name: 'BLA Client fixture',
        ownerId: userId,
        billedAccountUserId: userId,
        organizationId,
      },
    ])
    await db.insert(permissions).values([
      {
        id: libraryPermissionId,
        userId,
        entityType: 'workspace',
        entityId: libraryWorkspaceId,
        permissionType: 'admin',
      },
      {
        id: destinationPermissionId,
        userId,
        entityType: 'workspace',
        entityId: destinationWorkspaceId,
        permissionType: 'admin',
      },
    ])
    await db.insert(workspaceEnvironment).values({
      id: destinationEnvironmentId,
      workspaceId: destinationWorkspaceId,
      variables: {
        COFERLANDIA_FLOW_BASE_URL: 'https://flow.integration.test',
        COFERLANDIA_FLOW_AUTH_HEADER: 'Bearer integration-only-secret',
      },
    })
    for (const [key, value] of Object.entries({
      FLOW_STUDIO_ENABLED: 'true',
      FLOW_OPERATOR_ORG_ID: organizationId,
      FLOW_STUDIO_ADMIN_TOKEN: 'integration-only-admin-token',
      FLOW_STUDIO_BASE_URL: 'https://flow.integration.test/',
      FLOW_OPERATOR_ADMISSION_ENABLED: 'false',
    })) {
      oldEnv.set(key, process.env[key])
      process.env[key] = value
    }
    for (const key of ['FLOW_OPERATOR_BOOTSTRAP_EMAIL', 'INSTANCE_ORG_NAME']) {
      oldEnv.set(key, process.env[key])
      delete process.env[key]
    }

    const sourceImport = await importWorkflow.execute({
      principal,
      input: { workspaceId: libraryWorkspaceId, workflow: JSON.stringify(referenceWorkflow) },
    })
    const [sourceRow] = await db
      .select()
      .from(workflow)
      .where(eq(workflow.id, sourceImport.workflow.id))
    if (!sourceRow) throw new Error('BLA Library workflow was not persisted')
    const deploymentState = await loadWorkflowDeploymentSnapshot(sourceImport.workflow.id)
    if (!deploymentState) throw new Error('BLA Library deployment snapshot was not persisted')
    await db.insert(workflowDeploymentVersion).values({
      id: deploymentVersionId,
      workflowId: sourceImport.workflow.id,
      version: 1,
      state: deploymentState,
      isActive: true,
    })
    await db
      .update(workflow)
      .set({ isDeployed: true, deployedAt: now })
      .where(eq(workflow.id, sourceImport.workflow.id))
    sourceWorkflowId = sourceImport.workflow.id
  }, 30_000)

  let sourceWorkflowId = ''

  afterAll(async () => {
    resetEnvFlagsMock()
    for (const [key, value] of oldEnv) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
    await deleteWorkspaceFixture(db, eq(workspace.id, destinationWorkspaceId))
    await deleteWorkspaceFixture(db, eq(workspace.id, libraryWorkspaceId))
    await db.delete(organization).where(eq(organization.id, organizationId))
    await db.delete(user).where(eq(user.id, userId))
  }, 30_000)

  it('reuses the committed A import after a Flow outage without creating a second draft', async () => {
    let flowCalls = 0
    const fetchMock = vi.fn(async (_url: string, init: RequestInit) => {
      flowCalls += 1
      const requestBody = JSON.parse(String(init.body)) as {
        assertion: { workspaceId: string }
        provenance: { destinationWorkflowId: string }
        expectedRouteVersionId: string
      }
      if (flowCalls === 1)
        return new Response(JSON.stringify({ detail: 'unavailable' }), { status: 503 })
      return new Response(
        JSON.stringify({
          workspaceId: requestBody.assertion.workspaceId,
          workflowId: requestBody.provenance.destinationWorkflowId,
          publicationId: '7be6d84b-636f-447e-b2ab-6c1226c0c775',
          publicationVersion: 1,
          status: 'active',
          routeVersionId: requestBody.expectedRouteVersionId,
        }),
        { status: 200 }
      )
    })
    vi.stubGlobal('fetch', fetchMock)

    const input = {
      workspaceId: destinationWorkspaceId,
      sourceWorkspaceId: libraryWorkspaceId,
      sourceWorkflowId,
      requestId: 'h1-bla-product-demo-v1-client-a' as const,
      expectedRouteVersionId,
      mappings: [
        {
          kind: 'env-var' as const,
          sourceId: 'COFERLANDIA_FLOW_BASE_URL',
          targetId: 'COFERLANDIA_FLOW_BASE_URL',
        },
        {
          kind: 'env-var' as const,
          sourceId: 'COFERLANDIA_FLOW_AUTH_HEADER',
          targetId: 'COFERLANDIA_FLOW_AUTH_HEADER',
        },
      ],
    }
    await expect(publishFlowBlaDemoUseCase.execute({ principal, input })).rejects.toMatchObject({
      code: 'unavailable',
      message: expect.stringContaining(requestId),
    })

    const firstDrafts = await db
      .select({ id: workflow.id })
      .from(workflow)
      .where(eq(workflow.workspaceId, destinationWorkspaceId))
    expect(firstDrafts).toHaveLength(1)

    const published = await publishFlowBlaDemoUseCase.execute({ principal, input })
    expect(published).toMatchObject({
      workspaceId: destinationWorkspaceId,
      workflowId: firstDrafts[0]?.id,
      publicationVersion: 1,
      routeVersionId: expectedRouteVersionId,
    })
    const retriedDrafts = await db
      .select({ id: workflow.id })
      .from(workflow)
      .where(eq(workflow.workspaceId, destinationWorkspaceId))
    expect(retriedDrafts).toEqual(firstDrafts)
    expect(fetchMock).toHaveBeenCalledTimes(2)
  }, 30_000)
})
