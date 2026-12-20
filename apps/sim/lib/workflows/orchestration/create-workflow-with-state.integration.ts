/** Real PostgreSQL coverage for the workflow create primitives: the atomic import and a plain create. */
import { mkdir, writeFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { db } from '@sim/db'
import {
  folder,
  permissions,
  session,
  user,
  workflow,
  workflowBlocks,
  workflowEdges,
  workspace,
} from '@sim/db/schema'
import { deleteWorkspaceFixture, insertWorkspaceFixture } from '@sim/db/testing/workspace-fixtures'
import { getErrorMessage } from '@sim/utils/errors'
import { generateId } from '@sim/utils/id'
import type { WorkflowState } from '@sim/workflow-types/workflow'
import { makeSignature } from 'better-auth/crypto'
import { and, eq, sql } from 'drizzle-orm'
import { NextRequest } from 'next/server'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { importWorkflowIntoWorkspaceTransition } from '@/lib/workflows/operations/import-workflow'
import {
  createWorkflowWithState,
  performCreateWorkflow,
} from '@/lib/workflows/orchestration/workflow-lifecycle'
import { POST } from '@/app/api/workflows/import/route'

const requestContext = vi.hoisted(() => {
  process.env.NEXT_PUBLIC_APP_URL = 'https://test.sim.ai'
  process.env.BETTER_AUTH_SECRET = 'workflow-import-fixture-secret-only'
  return { headers: new Headers(), secret: process.env.BETTER_AUTH_SECRET }
})

vi.mock('next/headers', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/headers')>()),
  headers: async () => requestContext.headers,
}))

const userId = generateId()
const workspaceId = generateId()
const archivedWorkspaceId = generateId()
const importFolderId = generateId()
const lockedFolderId = generateId()
const foreignFolderId = generateId()
const readerId = generateId()

async function fixtureCookie(actorId: string) {
  const token = generateId()
  const now = new Date()
  await db.insert(session).values({
    id: generateId(),
    token,
    userId: actorId,
    createdAt: now,
    updatedAt: now,
    expiresAt: new Date(now.getTime() + 60_000 * 60),
  })
  const signature = await makeSignature(token, requestContext.secret)
  return `__Secure-better-auth.session_token=${encodeURIComponent(`${token}.${signature}`)}`
}

let writerCookie: string
let readerCookie: string

const governance = { workspaceId: null, subjectUserId: null }
const emptyState: WorkflowState = { blocks: {}, edges: [], loops: {}, parallels: {} }
const checks: { name: string; status: 'passed' | 'failed'; durationMs: number; error?: string }[] =
  []

/** Registers a test and records its status and duration in the suite report. */
function check(name: string, run: () => Promise<void>) {
  it(name, async () => {
    const started = performance.now()
    try {
      await run()
      checks.push({ name, status: 'passed', durationMs: performance.now() - started })
    } catch (error) {
      checks.push({
        name,
        status: 'failed',
        durationMs: performance.now() - started,
        error: getErrorMessage(error),
      })
      throw error
    }
  })
}

function create(name: string, state: WorkflowState, targetWorkspaceId = workspaceId) {
  return createWorkflowWithState({
    id: generateId(),
    userId,
    workspaceId: targetWorkspaceId,
    folderId: null,
    name,
    state,
    governance,
  })
}

describe('createWorkflowWithState against PostgreSQL', () => {
  beforeAll(async () => {
    const now = new Date()
    await db.insert(user).values({
      id: userId,
      name: 'Import fixture',
      email: `${userId}@workflow.test`,
      emailVerified: true,
      createdAt: now,
      updatedAt: now,
    })
    await db.insert(user).values({
      id: readerId,
      name: 'Import read-only fixture',
      email: `${readerId}@workflow.test`,
      emailVerified: true,
      createdAt: now,
      updatedAt: now,
    })
    await insertWorkspaceFixture(db, [
      { id: workspaceId, name: 'Import target', ownerId: userId, billedAccountUserId: userId },
      {
        id: archivedWorkspaceId,
        name: 'Archived target',
        ownerId: userId,
        billedAccountUserId: userId,
        archivedAt: now,
      },
    ])
    await db.insert(permissions).values([
      {
        id: generateId(),
        userId,
        entityType: 'workspace',
        entityId: workspaceId,
        permissionType: 'admin',
      },
      {
        id: generateId(),
        userId: readerId,
        entityType: 'workspace',
        entityId: workspaceId,
        permissionType: 'read',
      },
    ])
    await db.insert(folder).values([
      { id: importFolderId, userId, workspaceId, resourceType: 'workflow', name: 'Imported' },
      {
        id: lockedFolderId,
        userId,
        workspaceId,
        resourceType: 'workflow',
        name: 'Locked',
        locked: true,
      },
      {
        id: foreignFolderId,
        userId,
        workspaceId: archivedWorkspaceId,
        resourceType: 'workflow',
        name: 'Other',
      },
    ])
    writerCookie = await fixtureCookie(userId)
    readerCookie = await fixtureCookie(readerId)
  })

  afterAll(async () => {
    const reportPath =
      process.env.CREATE_WORKFLOW_WITH_STATE_REPORT_PATH ??
      resolve('test-results/create-workflow-with-state.json')
    await mkdir(dirname(reportPath), { recursive: true })
    await writeFile(reportPath, JSON.stringify({ checks }, null, 2))
    await deleteWorkspaceFixture(db, eq(workspace.ownerId, userId))
    await db.delete(user).where(eq(user.id, userId))
    await db.delete(user).where(eq(user.id, readerId))
  })

  check('rolls the workflow row back when its state fails to persist', async () => {
    const id = generateId()
    const danglingEdge: WorkflowState = {
      ...emptyState,
      edges: [{ id: generateId(), source: generateId(), target: generateId() }],
    }
    const result = await createWorkflowWithState({
      id,
      userId,
      workspaceId,
      folderId: null,
      name: 'Broken import',
      state: danglingEdge,
      governance,
    })
    expect(result.success).toBe(false)
    expect(await db.select().from(workflow).where(eq(workflow.id, id))).toEqual([])
  })

  function importFixture(name: string, blockName: string, variableId: string) {
    const blockId = generateId()
    return importWorkflowIntoWorkspaceTransition({
      workspaceId,
      userId,
      capabilityUserId: null,
      requestId: generateId(),
      name,
      workflow: {
        blocks: {
          [blockId]: {
            id: blockId,
            type: 'start_trigger',
            name: blockName,
            position: { x: 0, y: 0 },
            subBlocks: {},
            outputs: {},
            enabled: true,
          },
          function: {
            id: 'function',
            type: 'function',
            name: 'Imported function',
            position: { x: 220, y: 0 },
            subBlocks: {},
            outputs: {},
            enabled: true,
          },
        },
        edges: [
          {
            id: 'legacy-edge',
            source: blockId,
            target: 'function',
            sourceHandle: null,
            targetHandle: null,
          },
        ],
        loops: {},
        parallels: {},
        variables: {
          [variableId]: {
            id: variableId,
            name: 'Import fixture variable',
            type: 'string',
            value: 'fixture',
          },
        },
      },
    })
  }

  check('imports a valid workflow with its graph and variables', async () => {
    const result = await importFixture('Import control fixture', 'Imported start', 'import_control')
    if (!result.success) throw new Error(`Valid import failed: ${result.error}`)
    const [row] = await db.select().from(workflow).where(eq(workflow.id, result.workflow.id))
    expect(row?.variables).toMatchObject({
      import_control: { id: 'import_control', value: 'fixture' },
    })
    const blocks = await db
      .select({ id: workflowBlocks.id, name: workflowBlocks.name })
      .from(workflowBlocks)
      .where(eq(workflowBlocks.workflowId, result.workflow.id))
    expect(blocks.map(({ name }) => name).sort()).toEqual(['Imported function', 'Imported start'])
    const edges = await db
      .select({
        id: workflowEdges.id,
        sourceBlockId: workflowEdges.sourceBlockId,
        targetBlockId: workflowEdges.targetBlockId,
        sourceHandle: workflowEdges.sourceHandle,
        targetHandle: workflowEdges.targetHandle,
      })
      .from(workflowEdges)
      .where(eq(workflowEdges.workflowId, result.workflow.id))
    expect(edges).toHaveLength(1)
    expect(edges[0]).toMatchObject({
      sourceBlockId: blocks.find(({ name }) => name === 'Imported start')?.id,
      targetBlockId: blocks.find(({ name }) => name === 'Imported function')?.id,
      sourceHandle: null,
      targetHandle: null,
    })
    expect(edges[0]?.id).not.toBe('legacy-edge')
  })

  for (const failure of ['graph', 'variables'] as const) {
    check(
      `leaves no imported workflow when ${failure} persistence fails and delete is unavailable`,
      async () => {
        const name = `Import rollback fixture ${failure}`
        try {
          await db.execute(sql`
          ALTER TABLE workflow_blocks ADD CONSTRAINT import_fixture_reject_block
          CHECK (name <> 'Rejected import block')
        `)
          await db.execute(sql`
          ALTER TABLE workflow ADD CONSTRAINT import_fixture_reject_variable
          CHECK (NOT (variables::jsonb ? 'import_rejected'))
        `)
          await db.execute(sql`
          CREATE FUNCTION import_fixture_refuse_delete() RETURNS trigger
          LANGUAGE plpgsql AS $$
          BEGIN
            RAISE EXCEPTION 'Import fixture: compensating delete unavailable';
          END;
          $$
        `)
          await db.execute(sql`
          CREATE TRIGGER import_fixture_refuse_delete_trigger
          BEFORE DELETE ON workflow FOR EACH ROW
          WHEN (OLD.name LIKE 'Import rollback fixture %')
          EXECUTE FUNCTION import_fixture_refuse_delete()
        `)

          const result = await importFixture(
            name,
            failure === 'graph' ? 'Rejected import block' : 'Imported start',
            failure === 'variables' ? 'import_rejected' : 'import_control'
          )
          expect(result).toMatchObject({
            success: false,
            status: 500,
            error: 'Failed to save workflow state',
          })
          expect(
            await db
              .select({ id: workflow.id })
              .from(workflow)
              .where(and(eq(workflow.workspaceId, workspaceId), eq(workflow.name, name)))
          ).toEqual([])
        } finally {
          await db.execute(
            sql`DROP TRIGGER IF EXISTS import_fixture_refuse_delete_trigger ON workflow`
          )
          await db.execute(sql`DROP FUNCTION IF EXISTS import_fixture_refuse_delete()`)
          await db.execute(sql`
          ALTER TABLE workflow DROP CONSTRAINT IF EXISTS import_fixture_reject_variable
        `)
          await db.execute(sql`
          ALTER TABLE workflow_blocks DROP CONSTRAINT IF EXISTS import_fixture_reject_block
        `)
        }
      }
    )
  }

  function uiPayload(retry?: Record<string, unknown>) {
    return JSON.stringify({
      data: {
        version: '1.0',
        state: {
          blocks: {
            original: {
              id: 'original',
              type: 'start_trigger',
              name: 'Workflow UI start',
              position: { x: 0, y: 0 },
              subBlocks: {},
              outputs: {},
              enabled: true,
              retry,
            },
          },
          edges: [],
          variables: [{ id: 'legacy', name: 'Legacy', type: 'string', value: 'fixture' }],
        },
      },
    })
  }

  function uiImport(
    name: string,
    input: { workflow?: string; folderId?: string; sortOrder?: number } = {},
    cookie = writerCookie
  ) {
    requestContext.headers = new Headers({ cookie, origin: 'https://test.sim.ai' })
    return POST(
      new NextRequest('https://test.sim.ai/api/workflows/import', {
        method: 'POST',
        headers: { 'content-type': 'application/json', cookie, origin: 'https://test.sim.ai' },
        body: JSON.stringify({
          name,
          workspaceId,
          description: 'UI fixture description',
          workflow: uiPayload(),
          ...input,
        }),
      }),
      {}
    )
  }

  async function uiRows(name: string) {
    return db
      .select()
      .from(workflow)
      .where(and(eq(workflow.workspaceId, workspaceId), eq(workflow.name, name)))
  }

  check(
    'session import preserves legacy variables, metadata, folder and order and deduplicates names',
    async () => {
      const name = 'UI legacy import'
      const input = { folderId: importFolderId, sortOrder: 14 }
      const first = await uiImport(name, input)
      const firstBody = await first.json()
      expect(first.status, JSON.stringify(firstBody)).toBe(200)
      const second = await uiImport(name, input)
      const secondBody = await second.json()
      expect(second.status, JSON.stringify(secondBody)).toBe(200)
      expect(secondBody.name).not.toBe(firstBody.name)
      expect(await uiRows(firstBody.name)).toMatchObject([
        {
          id: firstBody.id,
          userId,
          folderId: importFolderId,
          sortOrder: 14,
          description: 'UI fixture description',
          variables: { legacy: { value: 'fixture' } },
        },
      ])
      const blocks = await db
        .select()
        .from(workflowBlocks)
        .where(eq(workflowBlocks.workflowId, firstBody.id))
      expect(blocks).toMatchObject([{ name: 'Workflow UI start' }])
      expect(blocks[0]?.id).not.toBe('original')
    }
  )

  check(
    'session import reports a partial retry with a field path and writes no workflow',
    async () => {
      const name = 'UI invalid retry'
      const response = await uiImport(name, { workflow: uiPayload({ enabled: false }) })
      const body = await response.json()
      expect(response.status, JSON.stringify(body)).toBe(400)
      expect(body.error).toContain('retry.maxTries')
      expect(await uiRows(name)).toEqual([])
    }
  )

  check('session import omits submitted content from JSON syntax errors', async () => {
    const name = 'UI invalid JSON'
    const response = await uiImport(name, { workflow: '{"fixture-secret":oops}' })
    const body = await response.json()
    expect(response.status, JSON.stringify(body)).toBe(400)
    expect(body.error).toContain('Invalid JSON')
    expect(JSON.stringify(body)).not.toContain('fixture-secret')
    expect(await uiRows(name)).toEqual([])
  })

  check('session import refuses a read-only workspace principal before writing', async () => {
    const name = 'UI read-only import'
    const response = await uiImport(name, {}, readerCookie)
    expect(response.status).toBe(403)
    expect(await uiRows(name)).toEqual([])
  })

  check('session import rejects a foreign folder without writing to either workspace', async () => {
    const name = 'UI foreign folder import'
    const response = await uiImport(name, { folderId: foreignFolderId })
    expect(response.status).toBe(400)
    expect(await db.select().from(workflow).where(eq(workflow.name, name))).toEqual([])
  })

  check('session import refuses a locked folder before writing', async () => {
    const name = 'UI locked folder import'
    const response = await uiImport(name, { folderId: lockedFolderId })
    expect(response.status).toBe(423)
    expect(await uiRows(name)).toEqual([])
  })

  check('deduplicates a taken name inside the transaction instead of failing', async () => {
    const first = await create('Same name', emptyState)
    const second = await create('Same name', emptyState)
    if (!first.success || !second.success) throw new Error('Expected both imports to succeed')
    expect(second.workflow.name).not.toBe(first.workflow.name)
  })

  check('reports a caller-supplied id that already exists as a conflict', async () => {
    const id = generateId()
    const first = await performCreateWorkflow({ id, userId, workspaceId, name: 'Original' })
    if (!first.success) throw new Error(`Expected the first create to succeed: ${first.error}`)

    const second = await performCreateWorkflow({ id, userId, workspaceId, name: 'Replay' })

    expect(second).toEqual({
      success: false,
      error: 'A workflow with this ID already exists',
      errorCode: 'conflict',
      conflict: 'id',
    })
    expect(
      await db.select({ name: workflow.name }).from(workflow).where(eq(workflow.id, id))
    ).toEqual([{ name: 'Original' }])
  })

  check(
    'reports a deduplicated create with a taken id as a conflict, not a name retry',
    async () => {
      const id = generateId()
      const first = await performCreateWorkflow({ id, userId, workspaceId, name: 'Retried' })
      if (!first.success) throw new Error(`Expected the first create to succeed: ${first.error}`)

      const second = await performCreateWorkflow({
        id,
        userId,
        workspaceId,
        name: 'Retried',
        deduplicate: true,
      })

      expect(second).toMatchObject({ success: false, errorCode: 'conflict' })
    }
  )

  check('still reports an exact-name collision as a name conflict', async () => {
    const first = await performCreateWorkflow({ userId, workspaceId, name: 'Taken name' })
    if (!first.success) throw new Error(`Expected the first create to succeed: ${first.error}`)

    const second = await performCreateWorkflow({ userId, workspaceId, name: 'Taken name' })

    expect(second).toEqual({
      success: false,
      error: 'A workflow named "Taken name" already exists in this folder',
      errorCode: 'conflict',
      conflict: 'name',
    })
  })

  check('refuses an archived workspace without writing a row', async () => {
    await expect(create('Late import', emptyState, archivedWorkspaceId)).rejects.toMatchObject({
      code: 'not_found',
    })
    expect(
      await db.select().from(workflow).where(eq(workflow.workspaceId, archivedWorkspaceId))
    ).toEqual([])
  })
})
