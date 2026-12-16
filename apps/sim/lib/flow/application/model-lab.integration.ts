import type { Principal } from '@sim/auth/principal'
import { envFlagsMock, resetEnvFlagsMock, setEnvFlags } from '@sim/testing/mocks/env-flags.mock'
import { generateId } from '@sim/utils/id'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/core/config/env-flags', () => envFlagsMock)

async function loadRuntime() {
  const [{ db }, schema, { eq, inArray }, application] = await Promise.all([
    import('@sim/db'),
    import('@sim/db/schema'),
    import('drizzle-orm'),
    import('@/lib/flow/application/model-lab'),
  ])
  return { db, schema, eq, inArray, ...application }
}

describe('Flow Model Lab native organization authority', () => {
  let runtime: Awaited<ReturnType<typeof loadRuntime>>
  const organizationId = generateId()
  const foreignOrganizationId = generateId()
  const ownerId = generateId()
  const adminId = generateId()
  const memberId = generateId()
  const foreignAdminId = generateId()
  const users = [ownerId, adminId, memberId, foreignAdminId]
  const organizations = [organizationId, foreignOrganizationId]
  const ownerSessionId = generateId()
  const adminSessionId = generateId()
  const staleSessionId = generateId()
  const memberSessionId = generateId()
  const foreignSessionId = generateId()
  const oldEnv = new Map<string, string | undefined>()
  const capabilityDefinitionId = '11111111-1111-4111-8111-111111111111'
  const sourceVersionId = '33333333-3333-4333-8333-333333333333'
  const candidateProfileIds = [
    '44444444-4444-4444-8444-444444444444',
    '55555555-5555-4555-8555-555555555555',
    '66666666-6666-4666-8666-666666666666',
  ]
  const capability = {
    capability_definition_id: capabilityDefinitionId,
    key: 'fixture',
    name: 'Fixture',
    version: 1,
    required_model_features: [],
  }
  const version = {
    route_version_id: '22222222-2222-4222-8222-222222222222',
    version: 2,
    candidate_profile_ids: candidateProfileIds,
    contract_version: null,
    published_at: '2026-12-14T12:00:00Z',
  }
  const projections = {
    capabilities: [{ ...capability, description: null, owner: 'fixture' }],
    snapshot: {
      capability,
      scope: { type: 'system', tenant_id: null, workflow_id: null },
      profiles: [],
      explicit_route: null,
      effective_route: null,
      history: [],
    },
    save: version,
    rollback: { ...version, source_version_id: sourceVersionId },
  }

  function session(userId: string, sessionId: string): Principal {
    return { kind: 'session', userId, sessionId }
  }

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
    runtime = await loadRuntime()
    const now = new Date()
    const membershipTime = new Date(now.getTime() - 2_000)
    await runtime.db.insert(runtime.schema.user).values(
      users.map((id) => ({
        id,
        name: `Flow Model Lab ${id}`,
        email: `${id}@example.com`,
        emailVerified: true,
        createdAt: now,
        updatedAt: now,
      }))
    )
    await runtime.db
      .insert(runtime.schema.organization)
      .values(organizations.map((id) => ({ id, name: 'Flow Model Lab', slug: id })))
    await runtime.db.insert(runtime.schema.member).values([
      {
        id: generateId(),
        userId: ownerId,
        organizationId,
        role: 'owner',
        createdAt: membershipTime,
      },
      {
        id: generateId(),
        userId: adminId,
        organizationId,
        role: 'admin',
        createdAt: membershipTime,
      },
      {
        id: generateId(),
        userId: memberId,
        organizationId,
        role: 'member',
        createdAt: membershipTime,
      },
      {
        id: generateId(),
        userId: foreignAdminId,
        organizationId: foreignOrganizationId,
        role: 'admin',
        createdAt: membershipTime,
      },
    ])
    await runtime.db.insert(runtime.schema.session).values(
      [
        { id: ownerSessionId, userId: ownerId, createdAt: now },
        { id: adminSessionId, userId: adminId, createdAt: now },
        {
          id: staleSessionId,
          userId: adminId,
          createdAt: new Date(membershipTime.getTime() - 1_000),
        },
        { id: memberSessionId, userId: memberId, createdAt: now },
        { id: foreignSessionId, userId: foreignAdminId, createdAt: now },
      ].map((entry) => ({
        ...entry,
        token: generateId(),
        updatedAt: entry.createdAt,
        expiresAt: new Date(now.getTime() + 60_000),
      }))
    )
    const env = {
      FLOW_STUDIO_ENABLED: 'true',
      FLOW_OPERATOR_ORG_ID: organizationId,
      FLOW_STUDIO_ADMIN_TOKEN: 'integration-only-admin-token',
      FLOW_STUDIO_BASE_URL: 'https://flow.integration.test/',
      FLOW_OPERATOR_ADMISSION_ENABLED: 'true',
      FLOW_OPERATOR_BOOTSTRAP_EMAIL: undefined,
      GOOGLE_CLIENT_ID: 'flow-model-lab-integration-client',
      GOOGLE_CLIENT_SECRET: 'flow-model-lab-integration-secret',
      INSTANCE_ORG_NAME: undefined,
    }
    for (const [key, value] of Object.entries(env)) {
      oldEnv.set(key, process.env[key])
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
  }, 30_000)

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  afterAll(async () => {
    resetEnvFlagsMock()
    for (const [key, value] of oldEnv) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
    if (!runtime) return
    await runtime.db
      .delete(runtime.schema.session)
      .where(runtime.inArray(runtime.schema.session.userId, users))
    await runtime.db
      .delete(runtime.schema.member)
      .where(runtime.inArray(runtime.schema.member.organizationId, organizations))
    await runtime.db
      .delete(runtime.schema.organization)
      .where(runtime.inArray(runtime.schema.organization.id, organizations))
    await runtime.db
      .delete(runtime.schema.user)
      .where(runtime.inArray(runtime.schema.user.id, users))
  }, 30_000)

  describe.each(['capabilities', 'snapshot', 'save', 'rollback'] as const)('%s', (operation) => {
    function execute(principal: Principal, org = organizationId) {
      const input = { organizationId: org }
      switch (operation) {
        case 'capabilities':
          return runtime.readFlowModelLabCapabilitiesUseCase.execute({ principal, input })
        case 'snapshot':
          return runtime.readFlowModelLabSnapshotUseCase.execute({
            principal,
            input: { ...input, capabilityDefinitionId },
          })
        case 'save':
          return runtime.saveFlowModelLabUseCase.execute({
            principal,
            input: {
              ...input,
              capabilityDefinitionId,
              candidateProfileIds,
              enableSelectedForProduction: false,
            },
          })
        case 'rollback':
          return runtime.rollbackFlowModelLabUseCase.execute({
            principal,
            input: { ...input, capabilityDefinitionId, sourceVersionId },
          })
      }
    }

    it('accepts fresh owner/admin sessions and derives the transport actor', async () => {
      const fetchMock = vi.fn(async () => new Response(JSON.stringify(projections[operation])))
      vi.stubGlobal('fetch', fetchMock)
      for (const [userId, sessionId] of [
        [ownerId, ownerSessionId],
        [adminId, adminSessionId],
      ]) {
        fetchMock.mockClear()
        await expect(execute(session(userId, sessionId))).resolves.toEqual(projections[operation])
        expect(fetchMock).toHaveBeenCalledTimes(1)
        expect(fetchMock).toHaveBeenCalledWith(
          `https://flow.integration.test/internal/studio/model-lab/${operation}`,
          expect.objectContaining({
            body: expect.stringContaining(JSON.stringify(userId)),
          })
        )
      }
    })

    it('denies non-operators, foreign scope, stale/missing sessions and non-session credentials before transport', async () => {
      const fetchMock = vi.fn()
      vi.stubGlobal('fetch', fetchMock)
      for (const [principal, org] of [
        [session(memberId, memberSessionId), organizationId],
        [session(foreignAdminId, foreignSessionId), foreignOrganizationId],
        [session(foreignAdminId, foreignSessionId), organizationId],
        [session(adminId, staleSessionId), organizationId],
        [session(adminId, generateId()), organizationId],
        [
          {
            kind: 'oauth_access_token',
            userId: adminId,
            clientId: generateId(),
            tokenId: generateId(),
            scopes: ['api:read', 'api:write'],
            expiresAt: new Date(Date.now() + 60_000),
          },
          organizationId,
        ],
      ] satisfies [Principal, string][]) {
        await expect(execute(principal, org)).rejects.toBeDefined()
      }
      expect(fetchMock).not.toHaveBeenCalled()
    })

    it('rechecks membership after downgrade and revocation before transport', async () => {
      const fetchMock = vi.fn()
      vi.stubGlobal('fetch', fetchMock)
      const membership = runtime.eq(runtime.schema.member.userId, adminId)
      const [original] = await runtime.db.select().from(runtime.schema.member).where(membership)
      expect(original).toBeDefined()
      if (!original) throw new Error('Missing original membership fixture')
      try {
        await runtime.db.update(runtime.schema.member).set({ role: 'member' }).where(membership)
        await expect(execute(session(adminId, adminSessionId))).rejects.toBeDefined()
        await runtime.db.delete(runtime.schema.member).where(membership)
        await expect(execute(session(adminId, adminSessionId))).rejects.toBeDefined()
        expect(fetchMock).not.toHaveBeenCalled()
      } finally {
        await runtime.db.delete(runtime.schema.member).where(membership)
        await runtime.db.insert(runtime.schema.member).values(original)
      }
    })
  })
})
