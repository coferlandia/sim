import { createHash } from 'node:crypto'
import type { Principal } from '@sim/auth/principal'
import { envFlagsMock, resetEnvFlagsMock, setEnvFlags } from '@sim/testing/mocks/env-flags.mock'
import { generateId } from '@sim/utils/id'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/core/config/env-flags', () => envFlagsMock)

async function loadRuntime() {
  const [
    { db },
    schema,
    { eq, inArray },
    workspaceFixtures,
    flowApplication,
    initialization,
    preview,
    conversations,
    workbench,
    usage,
  ] = await Promise.all([
    import('@sim/db'),
    import('@sim/db/schema'),
    import('drizzle-orm'),
    import('@sim/db/testing/workspace-fixtures'),
    import('@/lib/flow/application/read-workspace-summary'),
    import('@/lib/flow/application/initialize-workspace'),
    import('@/lib/flow/application/preview-bla-package'),
    import('@/lib/flow/application/read-conversations'),
    import('@/lib/flow/application/run-bla-workbench'),
    import('@/lib/flow/application/read-usage-summary'),
  ])

  return {
    db,
    schema,
    eq,
    inArray,
    ...workspaceFixtures,
    ...flowApplication,
    ...initialization,
    ...preview,
    ...conversations,
    ...workbench,
    ...usage,
  }
}

describe.each([
  'summary',
  'initialize',
  'preview',
  'conversationList',
  'conversationDetail',
  'conversationTurns',
  'workbench',
  'usage',
] as const)('Flow %s authorization', (operation) => {
  let runtime: Awaited<ReturnType<typeof loadRuntime>>
  let operatorOrganizationId: string
  let foreignOrganizationId: string
  let ownerId: string
  let adminId: string
  let memberId: string
  let workspaceAdminId: string
  let foreignAdminId: string
  let operatorWorkspaceId: string
  let foreignWorkspaceId: string
  let personalWorkspaceId: string
  let archivedWorkspaceId: string
  let defaultGroupId: string
  let fetchMock: ReturnType<typeof vi.fn>
  const oldEnv = new Map<string, string | undefined>()
  const dialogueId = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'
  const publicationId = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb'
  const turnId = 'cccccccc-cccc-cccc-cccc-cccccccccccc'
  const createdAt = '2026-12-12T12:34:56.123456Z'
  const updatedAt = '2026-12-12T12:34:56.123457Z'
  const dialogueProjection = {
    dialogueId,
    publicationId,
    workflowId: 'workflow-integration',
    publicationVersion: 1,
    publicationStatus: 'retired' as const,
    applicationId: 'secretaria',
    packageVersion: 'calma-portability-v1',
    applicationContractHash: 'a'.repeat(64),
    corpusSemanticHash: 'b'.repeat(64),
    modelRouteVersionId: 'dddddddd-dddd-dddd-dddd-dddddddddddd',
    modelCapabilityVersion: 1 as const,
    runtimeVersion: 'bla-v1',
    schemaVersion: 4,
    boundary: 'wait_user' as const,
    stateRevision: '9007199254740993',
    createdAt,
    updatedAt,
  }
  const turnProjection = {
    turnId,
    dialogueId,
    publicationId,
    traceId: 'eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee',
    boundary: 'wait_user' as const,
    stateRevisionBefore: '9007199254740992',
    stateRevisionAfter: '9007199254740993',
    createdAt: updatedAt,
  }

  function session(userId: string) {
    return { kind: 'session' as const, userId, sessionId: generateId() }
  }

  function oauth(userId: string, scopes: string[] = ['api:read']) {
    return {
      kind: 'oauth_access_token' as const,
      userId,
      clientId: generateId(),
      tokenId: generateId(),
      scopes,
      expiresAt: new Date(Date.now() + 60_000),
    }
  }

  beforeAll(async () => {
    setEnvFlags({ isHosted: true, isBillingEnabled: true, isAuthDisabled: false })
    runtime = await loadRuntime()
    operatorOrganizationId = generateId()
    foreignOrganizationId = generateId()
    ownerId = generateId()
    adminId = generateId()
    memberId = generateId()
    workspaceAdminId = generateId()
    foreignAdminId = generateId()
    operatorWorkspaceId = generateId()
    foreignWorkspaceId = generateId()
    personalWorkspaceId = generateId()
    archivedWorkspaceId = generateId()
    defaultGroupId = generateId()

    const now = new Date()
    await runtime.db.insert(runtime.schema.user).values(
      [ownerId, adminId, memberId, workspaceAdminId, foreignAdminId].map((id) => ({
        id,
        name: `Flow B1 ${id}`,
        email: `${id}@example.com`,
        emailVerified: true,
        createdAt: now,
        updatedAt: now,
      }))
    )
    await runtime.db.insert(runtime.schema.organization).values([
      { id: operatorOrganizationId, name: 'Flow operator', slug: operatorOrganizationId },
      { id: foreignOrganizationId, name: 'Foreign organization', slug: foreignOrganizationId },
    ])
    await runtime.db.insert(runtime.schema.member).values([
      {
        id: generateId(),
        userId: ownerId,
        organizationId: operatorOrganizationId,
        role: 'owner',
      },
      {
        id: generateId(),
        userId: adminId,
        organizationId: operatorOrganizationId,
        role: 'admin',
      },
      {
        id: generateId(),
        userId: memberId,
        organizationId: operatorOrganizationId,
        role: 'member',
      },
      {
        id: generateId(),
        userId: workspaceAdminId,
        organizationId: operatorOrganizationId,
        role: 'member',
      },
      {
        id: generateId(),
        userId: foreignAdminId,
        organizationId: foreignOrganizationId,
        role: 'admin',
      },
    ])
    await runtime.db.insert(runtime.schema.subscription).values({
      id: generateId(),
      plan: 'enterprise',
      referenceId: operatorOrganizationId,
      status: 'active',
      seats: 5,
      periodStart: now,
      periodEnd: new Date(now.getTime() + 86_400_000),
      metadata: {
        plan: 'enterprise',
        referenceId: operatorOrganizationId,
        seats: 5,
        monthlyPrice: 100,
      },
    })
    await runtime.db.insert(runtime.schema.permissionGroup).values({
      id: defaultGroupId,
      organizationId: operatorOrganizationId,
      createdBy: ownerId,
      name: 'Default',
      isDefault: true,
      config: {},
    })

    await runtime.insertWorkspaceFixture(runtime.db, [
      {
        id: operatorWorkspaceId,
        name: 'Operator workspace',
        ownerId,
        billedAccountUserId: ownerId,
        organizationId: operatorOrganizationId,
      },
      {
        id: foreignWorkspaceId,
        name: 'Foreign workspace',
        ownerId: foreignAdminId,
        billedAccountUserId: foreignAdminId,
        organizationId: foreignOrganizationId,
      },
      {
        id: personalWorkspaceId,
        name: 'Personal workspace',
        ownerId,
        billedAccountUserId: ownerId,
        organizationId: null,
      },
      {
        id: archivedWorkspaceId,
        name: 'Archived operator workspace',
        ownerId,
        billedAccountUserId: ownerId,
        organizationId: operatorOrganizationId,
        archivedAt: now,
      },
    ])

    await runtime.db.insert(runtime.schema.permissions).values([
      {
        id: generateId(),
        userId: adminId,
        entityType: 'workspace',
        entityId: operatorWorkspaceId,
        permissionType: 'admin',
      },
      {
        id: generateId(),
        userId: memberId,
        entityType: 'workspace',
        entityId: operatorWorkspaceId,
        permissionType: 'write',
      },
      {
        id: generateId(),
        userId: workspaceAdminId,
        entityType: 'workspace',
        entityId: operatorWorkspaceId,
        permissionType: 'admin',
      },
      {
        id: generateId(),
        userId: ownerId,
        entityType: 'workspace',
        entityId: personalWorkspaceId,
        permissionType: 'admin',
      },
    ])

    for (const key of [
      'FLOW_STUDIO_ENABLED',
      'FLOW_OPERATOR_ORG_ID',
      'FLOW_STUDIO_ADMIN_TOKEN',
      'FLOW_STUDIO_BASE_URL',
      'FLOW_OPERATOR_ADMISSION_ENABLED',
      'FLOW_OPERATOR_BOOTSTRAP_EMAIL',
      'GOOGLE_CLIENT_ID',
      'GOOGLE_CLIENT_SECRET',
      'INSTANCE_ORG_NAME',
    ]) {
      oldEnv.set(key, process.env[key])
    }
    process.env.FLOW_STUDIO_ENABLED = 'true'
    process.env.FLOW_OPERATOR_ORG_ID = operatorOrganizationId
    process.env.FLOW_STUDIO_ADMIN_TOKEN = 'integration-only-admin-token'
    process.env.FLOW_STUDIO_BASE_URL = 'https://flow.integration.test/'
    process.env.FLOW_OPERATOR_ADMISSION_ENABLED = 'false'
    for (const key of ['FLOW_OPERATOR_BOOTSTRAP_EMAIL', 'INSTANCE_ORG_NAME']) {
      delete process.env[key]
    }
  }, 90_000)

  beforeEach(() => {
    setEnvFlags({ isHosted: true, isBillingEnabled: true, isAuthDisabled: false })
    process.env.FLOW_STUDIO_ENABLED = 'true'
    process.env.FLOW_OPERATOR_ORG_ID = operatorOrganizationId
    process.env.FLOW_STUDIO_ADMIN_TOKEN = 'integration-only-admin-token'
    process.env.FLOW_STUDIO_BASE_URL = 'https://flow.integration.test/'
    process.env.FLOW_OPERATOR_ADMISSION_ENABLED = 'false'
    fetchMock = vi.fn().mockImplementation(async (url, init: RequestInit) => {
      const requestBody = JSON.parse(String(init.body))
      if (String(url).endsWith('/conversation-list')) {
        return new Response(
          JSON.stringify({
            workspaceId: requestBody.assertion.workspaceId,
            status: 'ready',
            items: [dialogueProjection],
            nextBefore: null,
          }),
          { status: 200 }
        )
      }
      if (String(url).endsWith('/conversation-detail')) {
        return new Response(
          JSON.stringify({
            workspaceId: requestBody.assertion.workspaceId,
            dialogue: dialogueProjection,
          }),
          { status: 200 }
        )
      }
      if (String(url).endsWith('/conversation-turns')) {
        return new Response(
          JSON.stringify({
            workspaceId: requestBody.assertion.workspaceId,
            dialogueId: requestBody.dialogueId,
            items: [turnProjection],
            nextAfter: null,
          }),
          { status: 200 }
        )
      }
      if (String(url).endsWith('/bla-package-preview')) {
        const payload = String(requestBody.payload)
        return new Response(
          JSON.stringify({
            workspaceId: requestBody.assertion.workspaceId,
            payloadSha256: createHash('sha256').update(Buffer.from(payload, 'utf8')).digest('hex'),
            applicationId: 'demo',
            packageVersion: '1.0.0',
            applicationContractHash: 'a'.repeat(64),
            corpusSemanticHash: 'b'.repeat(64),
            flows: [],
            declaredActions: [],
            slotCount: 0,
          }),
          { status: 200 }
        )
      }
      if (String(url).endsWith('/bla-workbench-run')) {
        return new Response(
          JSON.stringify({
            workspaceId: requestBody.assertion.workspaceId,
            fixtureId: 'product-demo',
            mode: 'scripted',
            corpusSemanticHash: 'e7c60062513c60ba307543e2a920e37a5ac9f060a043890e791c03b249a097f6',
            packageSha256: '79a05edcd223971a56aad39fd9bc622384feb67e3890fbabfa6c2d3602a5be4f',
            suiteSha256: '79853c73a49d69790eab6de692d0f69c16118cbceb5c79f403a97fdee3e73a02',
            noEffect: true,
            snapshots: Array.from({ length: 5 }, (_, index) => ({
              boundary: index === 4 ? 'idle' : 'wait_user',
              activeFlowId: 'product_demo',
              activeStepId: 'fixture-step',
              activeStatus: index === 4 ? 'completed' : 'active',
            })),
            actions: Array.from({ length: 10 }, () => ({
              semanticActionName: 'fixture-action',
              semanticActionVersion: 1,
              executionMode: 'fixture',
              resultCode: 'ok',
            })),
          }),
          { status: 200 }
        )
      }
      if (String(url).endsWith('/usage-summary')) {
        const workflowId = requestBody.workflowId ?? null
        const total = {
          attemptCount: 2,
          executionCount: 1,
          completedCount: 1,
          ongoingCount: 0,
          knownCostCount: 1,
          unknownCostCount: 1,
          reportedCostSum: '0',
          estimatedCostSum: null,
          knownEffectiveCostSum: '0',
          reportedCostCount: 1,
          estimatedCostCount: 0,
          estimatedCatalogCount: 0,
          estimatedCatalogSum: null,
          estimatedPaidEquivalentCount: 0,
          estimatedPaidEquivalentSum: null,
          estimatedUnclassifiedCount: 0,
          estimatedUnclassifiedSum: null,
          unknownEstimatedCostCount: 1,
          matchingAttemptCount: 1,
          otherKnownAttemptCount: 0,
          unassignedAttemptCount: 1,
          matchingExecutionCount: 1,
          otherKnownExecutionCount: 0,
          unassignedExecutionCount: 0,
        }
        return new Response(
          JSON.stringify({
            workspaceId: requestBody.assertion.workspaceId,
            status: 'ready',
            scope: workflowId ? 'workflow' : 'tenant',
            workflowId,
            summary: { total, groups: [] },
          }),
          { status: 200 }
        )
      }
      return new Response(
        JSON.stringify({
          workspaceId: requestBody.workspaceId,
          flowTenantId: 'f9247846-98ad-42a8-a87f-cefa612f2d61',
          status: 'ready',
        }),
        { status: 200 }
      )
    })
    vi.stubGlobal('fetch', fetchMock)
  })

  afterEach(async () => {
    vi.unstubAllGlobals()
    resetEnvFlagsMock()
    await runtime.db
      .update(runtime.schema.permissionGroup)
      .set({ config: {} })
      .where(runtime.eq(runtime.schema.permissionGroup.id, defaultGroupId))

    const [adminMembership] = await runtime.db
      .select({ id: runtime.schema.member.id })
      .from(runtime.schema.member)
      .where(runtime.eq(runtime.schema.member.userId, adminId))
      .limit(1)
    if (!adminMembership) {
      await runtime.db.insert(runtime.schema.member).values({
        id: generateId(),
        userId: adminId,
        organizationId: operatorOrganizationId,
        role: 'admin',
      })
    }
  })

  afterAll(async () => {
    resetEnvFlagsMock()
    for (const [key, value] of oldEnv) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }

    const workspaceIds = [
      operatorWorkspaceId,
      foreignWorkspaceId,
      personalWorkspaceId,
      archivedWorkspaceId,
    ]
    if (runtime && workspaceIds.every(Boolean)) {
      await runtime.deleteWorkspaceFixture(
        runtime.db,
        runtime.inArray(runtime.schema.workspace.id, workspaceIds)
      )
      await runtime.db
        .delete(runtime.schema.subscription)
        .where(runtime.eq(runtime.schema.subscription.referenceId, operatorOrganizationId))
      await runtime.db
        .delete(runtime.schema.organization)
        .where(
          runtime.inArray(runtime.schema.organization.id, [
            operatorOrganizationId,
            foreignOrganizationId,
          ])
        )
      await runtime.db
        .delete(runtime.schema.user)
        .where(
          runtime.inArray(runtime.schema.user.id, [
            ownerId,
            adminId,
            memberId,
            workspaceAdminId,
            foreignAdminId,
          ])
        )
    }
  }, 30_000)

  const previewPayload = '{\n  "applicationId": "demo"\n}\n'

  function executeOperation(principal: Principal, workspaceId: string) {
    if (operation === 'summary') {
      return runtime.readFlowWorkspaceSummaryUseCase.execute({
        principal,
        input: { workspaceId },
      })
    }
    if (operation === 'initialize') {
      return runtime.initializeFlowWorkspaceUseCase.execute({
        principal,
        input: { workspaceId },
      })
    }
    if (operation === 'conversationList') {
      return runtime.readFlowConversationListUseCase.execute({
        principal,
        input: { workspaceId, limit: 1, before: null },
      })
    }
    if (operation === 'conversationDetail') {
      return runtime.readFlowConversationDetailUseCase.execute({
        principal,
        input: { workspaceId, dialogueId },
      })
    }
    if (operation === 'conversationTurns') {
      return runtime.readFlowConversationTurnsUseCase.execute({
        principal,
        input: { workspaceId, dialogueId, limit: 1, after: null },
      })
    }
    if (operation === 'workbench') {
      return runtime.runFlowBlaWorkbenchUseCase.execute({
        principal,
        input: {
          workspaceId,
          fixtureId: 'product-demo',
          expectedCorpusSemanticHash:
            'e7c60062513c60ba307543e2a920e37a5ac9f060a043890e791c03b249a097f6',
          mode: 'scripted',
        },
      })
    }
    if (operation === 'usage') {
      return runtime.readFlowUsageSummaryUseCase.execute({
        principal,
        input: {
          workspaceId,
          fromAt: '2026-12-12T00:00:00.000000Z',
          toAt: '2026-12-13T00:00:00.000000Z',
          provider: 'fixture-provider',
          workflowId: 'workflow-integration',
        },
      })
    }
    return runtime.previewFlowBlaPackageUseCase.execute({
      principal,
      input: { workspaceId, payload: previewPayload },
    })
  }

  function authorizeOperation(principal: Principal, workspaceId: string) {
    if (operation === 'summary') {
      return runtime.readFlowWorkspaceSummaryUseCase.authorize({
        principal,
        input: { workspaceId },
      })
    }
    if (operation === 'initialize') {
      return runtime.initializeFlowWorkspaceUseCase.authorize({
        principal,
        input: { workspaceId },
      })
    }
    if (operation === 'conversationList') {
      return runtime.readFlowConversationListUseCase.authorize({
        principal,
        input: { workspaceId, limit: 1, before: null },
      })
    }
    if (operation === 'conversationDetail') {
      return runtime.readFlowConversationDetailUseCase.authorize({
        principal,
        input: { workspaceId, dialogueId },
      })
    }
    if (operation === 'conversationTurns') {
      return runtime.readFlowConversationTurnsUseCase.authorize({
        principal,
        input: { workspaceId, dialogueId, limit: 1, after: null },
      })
    }
    if (operation === 'workbench') {
      return runtime.runFlowBlaWorkbenchUseCase.authorize({
        principal,
        input: {
          workspaceId,
          fixtureId: 'product-demo',
          expectedCorpusSemanticHash:
            'e7c60062513c60ba307543e2a920e37a5ac9f060a043890e791c03b249a097f6',
          mode: 'scripted',
        },
      })
    }
    if (operation === 'usage') {
      return runtime.readFlowUsageSummaryUseCase.authorize({
        principal,
        input: {
          workspaceId,
          fromAt: '2026-12-12T00:00:00.000000Z',
          toAt: '2026-12-13T00:00:00.000000Z',
          provider: 'fixture-provider',
          workflowId: 'workflow-integration',
        },
      })
    }
    return runtime.previewFlowBlaPackageUseCase.authorize({
      principal,
      input: { workspaceId, payload: previewPayload },
    })
  }

  async function expectDeniedWithoutFlow(principal: Principal, workspaceId: string, code?: string) {
    fetchMock.mockClear()
    const pending = executeOperation(principal, workspaceId)
    if (code) await expect(pending).rejects.toMatchObject({ code })
    else await expect(pending).rejects.toBeDefined()
    expect(fetchMock).not.toHaveBeenCalled()
  }

  it.each([
    ['owner', () => session(ownerId)],
    ['admin', () => session(adminId)],
  ])('accepts the current organization %s and only execute contacts Flow', async (_role, make) => {
    const principal = make()
    await expect(authorizeOperation(principal, operatorWorkspaceId)).resolves.toBeUndefined()
    expect(fetchMock).not.toHaveBeenCalled()

    const result = await executeOperation(principal, operatorWorkspaceId)
    if (operation === 'preview') {
      expect(result).toMatchObject({ workspaceId: operatorWorkspaceId, applicationId: 'demo' })
    } else if (operation === 'conversationList') {
      expect(result).toMatchObject({ workspaceId: operatorWorkspaceId, status: 'ready' })
    } else if (operation === 'conversationDetail') {
      expect(result).toMatchObject({
        workspaceId: operatorWorkspaceId,
        dialogue: { dialogueId },
      })
    } else if (operation === 'conversationTurns') {
      expect(result).toMatchObject({ workspaceId: operatorWorkspaceId, dialogueId })
    } else if (operation === 'workbench') {
      expect(result).toMatchObject({
        workspaceId: operatorWorkspaceId,
        fixtureId: 'product-demo',
        mode: 'scripted',
        noEffect: true,
      })
    } else if (operation === 'usage') {
      expect(result).toMatchObject({
        workspaceId: operatorWorkspaceId,
        status: 'ready',
        scope: 'workflow',
        workflowId: 'workflow-integration',
        summary: { total: { attemptCount: 2 } },
      })
    } else {
      expect(result).toMatchObject({ workspaceId: operatorWorkspaceId, status: 'ready' })
    }
    expect(fetchMock).toHaveBeenCalledTimes(1)

    const [url, init] = fetchMock.mock.calls[0]
    const expectedPath =
      operation === 'preview'
        ? 'bla-package-preview'
        : operation === 'conversationList'
          ? 'conversation-list'
          : operation === 'conversationDetail'
            ? 'conversation-detail'
            : operation === 'conversationTurns'
              ? 'conversation-turns'
              : operation === 'workbench'
                ? 'bla-workbench-run'
                : operation === 'usage'
                  ? 'usage-summary'
                  : `workspace-${operation}`
    expect(url).toBe(`https://flow.integration.test/internal/studio/${expectedPath}`)
    expect(init.method).toBe('POST')
    const requestBody = JSON.parse(String(init.body))
    if (
      operation === 'preview' ||
      operation === 'conversationList' ||
      operation === 'conversationDetail' ||
      operation === 'conversationTurns' ||
      operation === 'workbench' ||
      operation === 'usage'
    ) {
      expect(requestBody).toMatchObject({
        assertion: {
          organizationId: operatorOrganizationId,
          workspaceId: operatorWorkspaceId,
          actorUserId: principal.userId,
        },
      })
      if (operation === 'preview') expect(requestBody.payload).toBe(previewPayload)
      if (operation === 'conversationList') {
        expect(requestBody).toMatchObject({ limit: 1, before: null })
      }
      if (operation === 'conversationDetail') {
        expect(requestBody).toMatchObject({ dialogueId })
      }
      if (operation === 'conversationTurns') {
        expect(requestBody).toMatchObject({ dialogueId, limit: 1, after: null })
      }
      if (operation === 'usage') {
        expect(requestBody).toMatchObject({
          fromAt: '2026-12-12T00:00:00.000000Z',
          toAt: '2026-12-13T00:00:00.000000Z',
          provider: 'fixture-provider',
          workflowId: 'workflow-integration',
        })
        expect(requestBody).not.toHaveProperty('tenantId')
      }
    } else {
      expect(requestBody).toMatchObject({
        organizationId: operatorOrganizationId,
        workspaceId: operatorWorkspaceId,
        actorUserId: principal.userId,
      })
    }
  })

  if (operation === 'summary') {
    it('accepts OAuth with api:read and current admin membership', async () => {
      await expect(executeOperation(oauth(adminId), operatorWorkspaceId)).resolves.toMatchObject({
        workspaceId: operatorWorkspaceId,
        status: 'ready',
      })
      expect(fetchMock).toHaveBeenCalledTimes(1)
    })
  } else {
    it.each([
      { scopes: ['api:read'] },
      { scopes: ['api:write'] },
      { scopes: ['api:read', 'api:write'] },
    ])('rejects OAuth with scope %j even for an organization administrator', async ({ scopes }) => {
      await expectDeniedWithoutFlow(oauth(adminId, scopes), operatorWorkspaceId, 'forbidden')
    })
  }

  it.each([
    ['ordinary member', () => session(memberId), () => operatorWorkspaceId, 'forbidden'],
    [
      'workspace-only admin',
      () => session(workspaceAdminId),
      () => operatorWorkspaceId,
      'forbidden',
    ],
    [
      'foreign organization admin',
      () => session(foreignAdminId),
      () => foreignWorkspaceId,
      'not_found',
    ],
    ['personal workspace admin', () => session(ownerId), () => personalWorkspaceId, 'not_found'],
    ['archived workspace', () => session(ownerId), () => archivedWorkspaceId, 'not_found'],
    ['unknown workspace', () => session(ownerId), () => generateId(), 'not_found'],
  ])('denies %s before contacting Flow', async (_case, make, getWorkspaceId, code) => {
    await expectDeniedWithoutFlow(make(), getWorkspaceId(), code)
  })

  if (
    operation === 'preview' ||
    operation === 'conversationList' ||
    operation === 'conversationDetail' ||
    operation === 'conversationTurns'
  ) {
    it('rejects stale or missing operator sessions and accepts a post-membership session', async () => {
      setEnvFlags({
        isHosted: true,
        isBillingEnabled: true,
        isAuthDisabled: false,
        isOrganizationsEnabled: true,
        isInvitationsDisabled: false,
        isGoogleAuthDisabled: false,
        registrationMode: 'no-email',
      })
      process.env.FLOW_OPERATOR_ADMISSION_ENABLED = 'true'
      process.env.GOOGLE_CLIENT_ID = 'flow-preview-integration-client'
      process.env.GOOGLE_CLIENT_SECRET = 'flow-preview-integration-secret'

      const [membership] = await runtime.db
        .select({ createdAt: runtime.schema.member.createdAt })
        .from(runtime.schema.member)
        .where(runtime.eq(runtime.schema.member.userId, adminId))
        .limit(1)
      expect(membership).toBeDefined()
      if (!membership) throw new Error('Missing membership fixture')

      const staleSessionId = generateId()
      const freshSessionId = generateId()
      const missingSessionId = generateId()
      const membershipTime = membership.createdAt.getTime()
      const staleCreatedAt = new Date(membershipTime - 1_000)
      const freshCreatedAt = new Date(membershipTime + 1_000)
      const expiresAt = new Date(Math.max(Date.now(), membershipTime) + 60_000)

      await runtime.db.insert(runtime.schema.session).values([
        {
          id: staleSessionId,
          token: generateId(),
          userId: adminId,
          createdAt: staleCreatedAt,
          updatedAt: staleCreatedAt,
          expiresAt,
        },
        {
          id: freshSessionId,
          token: generateId(),
          userId: adminId,
          createdAt: freshCreatedAt,
          updatedAt: freshCreatedAt,
          expiresAt,
        },
      ])

      try {
        await expectDeniedWithoutFlow(
          { kind: 'session', userId: adminId, sessionId: staleSessionId },
          operatorWorkspaceId,
          'forbidden'
        )
        await expectDeniedWithoutFlow(
          { kind: 'session', userId: adminId, sessionId: missingSessionId },
          operatorWorkspaceId,
          'forbidden'
        )

        fetchMock.mockClear()
        await expect(
          executeOperation(
            { kind: 'session', userId: adminId, sessionId: freshSessionId },
            operatorWorkspaceId
          )
        ).resolves.toMatchObject({ workspaceId: operatorWorkspaceId })
        expect(fetchMock).toHaveBeenCalledTimes(1)
      } finally {
        await runtime.db
          .delete(runtime.schema.session)
          .where(runtime.inArray(runtime.schema.session.id, [staleSessionId, freshSessionId]))
        process.env.FLOW_OPERATOR_ADMISSION_ENABLED = 'false'
      }
    })
  }

  if (operation === 'conversationList') {
    it('rejects a mismatched list cursor after authorization and before Flow fetch', async () => {
      fetchMock.mockClear()
      await expect(
        runtime.readFlowConversationListUseCase.execute({
          principal: session(adminId),
          input: {
            workspaceId: operatorWorkspaceId,
            limit: 1,
            before: {
              organizationId: foreignOrganizationId,
              workspaceId: operatorWorkspaceId,
              updatedAt,
              dialogueId,
            },
          },
        })
      ).rejects.toMatchObject({ code: 'validation' })
      expect(fetchMock).not.toHaveBeenCalled()
    })
  }

  if (operation === 'conversationTurns') {
    it('rejects a mismatched turn cursor after authorization and before Flow fetch', async () => {
      fetchMock.mockClear()
      await expect(
        runtime.readFlowConversationTurnsUseCase.execute({
          principal: session(adminId),
          input: {
            workspaceId: operatorWorkspaceId,
            dialogueId,
            limit: 1,
            after: {
              organizationId: operatorOrganizationId,
              workspaceId: operatorWorkspaceId,
              dialogueId: publicationId,
              createdAt: updatedAt,
              turnId,
            },
          },
        })
      ).rejects.toMatchObject({ code: 'validation' })
      expect(fetchMock).not.toHaveBeenCalled()
    })
  }

  it('rechecks organization membership even when explicit workspace admin remains', async () => {
    await expect(authorizeOperation(session(adminId), operatorWorkspaceId)).resolves.toBeUndefined()

    await runtime.db
      .delete(runtime.schema.member)
      .where(runtime.eq(runtime.schema.member.userId, adminId))

    const [explicitWorkspaceAdmin] = await runtime.db
      .select({ permissionType: runtime.schema.permissions.permissionType })
      .from(runtime.schema.permissions)
      .where(runtime.eq(runtime.schema.permissions.userId, adminId))
      .limit(1)
    expect(explicitWorkspaceAdmin?.permissionType).toBe('admin')

    await expectDeniedWithoutFlow(session(adminId), operatorWorkspaceId, 'not_found')
  })

  it('rejects a downgraded organization administrator despite explicit workspace admin', async () => {
    await runtime.db
      .update(runtime.schema.member)
      .set({ role: 'member' })
      .where(runtime.eq(runtime.schema.member.userId, adminId))
    try {
      await expectDeniedWithoutFlow(session(adminId), operatorWorkspaceId, 'forbidden')
    } finally {
      await runtime.db
        .update(runtime.schema.member)
        .set({ role: 'admin' })
        .where(runtime.eq(runtime.schema.member.userId, adminId))
    }
  })

  it.each([
    [
      'personal API key',
      () => ({
        kind: 'personal_api_key' as const,
        userId: ownerId,
        keyId: generateId(),
        access: 'write' as const,
      }),
    ],
    [
      'workspace API key',
      () => ({
        kind: 'workspace_api_key' as const,
        workspaceId: operatorWorkspaceId,
        keyId: generateId(),
        access: 'write' as const,
      }),
    ],
    [
      'delegated principal',
      () => ({
        kind: 'delegated' as const,
        serviceId: 'copilot' as const,
        workspaceId: operatorWorkspaceId,
        delegationId: generateId(),
        audience: 'flow-b1-test',
        issuedAt: new Date(),
        expiresAt: new Date(Date.now() + 60_000),
        subjectUserId: ownerId,
      }),
    ],
    [
      'auth-disabled synthetic principal',
      () => ({
        kind: 'personal_api_key' as const,
        userId: 'anonymous',
        keyId: 'auth-disabled',
        access: 'write' as const,
      }),
    ],
  ])('rejects %s at the principal gate and never contacts Flow', async (_case, make) => {
    await expectDeniedWithoutFlow(make(), operatorWorkspaceId, 'forbidden')
  })

  it('fails closed under auth-disabled mode for an otherwise authorized session', async () => {
    setEnvFlags({ isAuthDisabled: true })
    await expectDeniedWithoutFlow(session(ownerId), operatorWorkspaceId, 'unavailable')
  })

  it.each([
    ['missing scope', []],
    ['wrong scope', ['search:read']],
  ])('rejects OAuth with %s before protected execution', async (_case, scopes) => {
    await expectDeniedWithoutFlow(oauth(adminId, scopes), operatorWorkspaceId, 'forbidden')
  })

  it('rechecks OAuth permission-group policy and leaves session admins unaffected', async () => {
    await runtime.db
      .update(runtime.schema.permissionGroup)
      .set({ config: { disableOAuthAppAccess: true } })
      .where(runtime.eq(runtime.schema.permissionGroup.id, defaultGroupId))

    await expectDeniedWithoutFlow(oauth(adminId), operatorWorkspaceId, 'forbidden')

    fetchMock.mockClear()
    const result = await executeOperation(session(adminId), operatorWorkspaceId)
    expect(result).toMatchObject({ workspaceId: operatorWorkspaceId })
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })
})
