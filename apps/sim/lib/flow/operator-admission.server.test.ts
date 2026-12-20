import { envFlagsMock, resetEnvFlagsMock, setEnvFlags } from '@sim/testing/mocks/env-flags.mock'
import {
  invitationsCoreMock,
  invitationsCoreMockFns,
} from '@sim/testing/mocks/invitations-core.mock'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { DbOrTx } from '@/lib/db/types'
import {
  assertFlowOperatorUserCreationAllowed,
  captureFlowOperatorGoogleIdentity,
  enforceFlowOperatorSessionAdmission,
  isFlowOperatorCredentialFreshForMembership,
  requireFlowOperatorOrganizationAdmission,
  requiresVerifiedLocalEmailForFlowOperatorLinking,
  resolveFlowOperatorAdmissionConfig,
} from '@/lib/flow/operator-admission.server'

vi.mock('@/lib/invitations/core', () => invitationsCoreMock)
vi.mock('@/lib/core/config/env-flags', () => envFlagsMock)

const mockAcceptInvitation = invitationsCoreMockFns.mockAcceptInvitation

const NOW = new Date('2026-12-11T03:00:00.000Z')

const validSource = {
  enabled: 'true',
  operatorOrganizationId: 'operator-org',
  bootstrapEmail: undefined,
  authDisabled: false,
  googleAuthDisabled: false,
  googleConfigured: true,
  googleClientId: 'google-client',
  invitationsDisabled: false,
  organizationsEnabled: true,
  registrationMode: 'no-email',
  instanceOrganizationName: undefined,
} as const

const organizationConfig = {
  enabled: true,
  mode: 'organization',
  organizationId: 'operator-org',
  googleClientId: 'google-client',
} as const

const bootstrapConfig = {
  enabled: true,
  mode: 'bootstrap',
  bootstrapEmail: 'owner@example.com',
  googleClientId: 'google-client',
} as const

function queryExecutor(...responses: unknown[][]) {
  const queue = [...responses]
  const limit = vi.fn(() => Promise.resolve(queue.shift() ?? []))
  const executor = {
    select: vi.fn().mockReturnValue({
      from: () => ({
        where: () => ({ limit }),
      }),
    }),
  } as unknown as DbOrTx
  return { executor, limit }
}

function encoded(value: unknown): string {
  return Buffer.from(JSON.stringify(value)).toString('base64url')
}

function googleIdToken(
  overrides: Partial<{
    sub: string
    email: string
    email_verified: boolean
    iss: string
    aud: string
    iat: number
    exp: number
  }> = {}
): string {
  const now = Math.floor(NOW.getTime() / 1000)
  const payload = {
    sub: 'google-subject',
    email: 'operator@example.com',
    email_verified: true,
    iss: 'https://accounts.google.com',
    aud: 'google-client',
    iat: now - 30,
    exp: now + 3300,
    ...overrides,
  }
  return `${encoded({ alg: 'RS256', typ: 'JWT' })}.${encoded(payload)}.${encoded('signature')}`
}

function capture(context: { path: string }, overrides: Parameters<typeof googleIdToken>[0] = {}) {
  captureFlowOperatorGoogleIdentity(
    {
      providerId: 'google',
      accountId: 'google-subject',
      idToken: googleIdToken(overrides),
    },
    context
  )
}

const pendingAdminInvitation = {
  id: 'invite-1',
  email: 'operator@example.com',
  kind: 'organization',
  organizationId: 'operator-org',
  membershipIntent: 'internal',
  role: 'admin',
  status: 'pending',
  expiresAt: new Date('2026-12-12T03:00:00.000Z'),
}

afterEach(() => {
  vi.unstubAllEnvs()
  resetEnvFlagsMock()
})

describe('Flow operator admission configuration', () => {
  it.each([undefined, '', 'false', '0'])('is opt-in and defaults disabled for %j', (enabled) => {
    expect(resolveFlowOperatorAdmissionConfig({ ...validSource, enabled })).toEqual({
      enabled: false,
    })
  })

  it('ignores dormant Flow-only values while admission is disabled', () => {
    expect(
      resolveFlowOperatorAdmissionConfig({
        ...validSource,
        enabled: false,
        bootstrapEmail: 'not-an-email',
      })
    ).toEqual({ enabled: false })
  })

  it('resolves organization mode without carrying the Google secret', () => {
    expect(resolveFlowOperatorAdmissionConfig(validSource)).toEqual(organizationConfig)
  })

  it('resolves a normalized exact bootstrap identity only when no operator org is configured', () => {
    expect(
      resolveFlowOperatorAdmissionConfig({
        ...validSource,
        operatorOrganizationId: undefined,
        bootstrapEmail: '  Owner@Example.COM ',
      })
    ).toEqual(bootstrapConfig)
  })

  it.each([
    ['invalid switch', { ...validSource, enabled: 'sometimes' }],
    ['missing admission target', { ...validSource, operatorOrganizationId: undefined }],
    ['both modes', { ...validSource, bootstrapEmail: 'owner@example.com' }],
    ['auth disabled', { ...validSource, authDisabled: true }],
    ['Google disabled', { ...validSource, googleAuthDisabled: true }],
    ['Google credentials incomplete', { ...validSource, googleConfigured: false }],
    ['organizations disabled', { ...validSource, organizationsEnabled: false }],
    ['wrong registration mode', { ...validSource, registrationMode: 'open' }],
    ['instance auto-join enabled', { ...validSource, instanceOrganizationName: 'Instance Org' }],
    ['invitations disabled', { ...validSource, invitationsDisabled: true }],
    [
      'invalid bootstrap email',
      {
        ...validSource,
        operatorOrganizationId: undefined,
        bootstrapEmail: 'not-an-email',
      },
    ],
  ])('fails closed for %s', (_label, source) => {
    expect(() => resolveFlowOperatorAdmissionConfig(source)).toThrow(
      'Flow operator admission is unavailable'
    )
  })
})

describe('Flow operator credential boundary', () => {
  const membershipCreatedAt = new Date('2026-12-11T02:00:00.000Z')
  const staleCreatedAt = new Date('2026-12-11T01:59:59.000Z')
  const freshCreatedAt = new Date('2026-12-11T02:00:01.000Z')

  it('requires configured organization admission for publication-sensitive operations', () => {
    setEnvFlags({
      isAuthDisabled: false,
      isGoogleAuthDisabled: false,
      isInvitationsDisabled: false,
      isOrganizationsEnabled: true,
      registrationMode: 'no-email',
    })
    vi.stubEnv('FLOW_OPERATOR_ADMISSION_ENABLED', 'true')
    vi.stubEnv('FLOW_OPERATOR_ORG_ID', 'operator-org')
    vi.stubEnv('FLOW_OPERATOR_BOOTSTRAP_EMAIL', '')
    vi.stubEnv('GOOGLE_CLIENT_ID', 'google-client')
    vi.stubEnv('GOOGLE_CLIENT_SECRET', 'google-secret')
    vi.stubEnv('INSTANCE_ORG_NAME', '')

    expect(() => requireFlowOperatorOrganizationAdmission('operator-org')).not.toThrow()
    expect(() => requireFlowOperatorOrganizationAdmission('another-org')).toThrow(
      'Flow Studio is unavailable'
    )

    vi.stubEnv('FLOW_OPERATOR_ADMISSION_ENABLED', 'false')
    expect(() => requireFlowOperatorOrganizationAdmission('operator-org')).toThrow(
      'Flow Studio is unavailable'
    )
  })

  it('tightens implicit linking only while Flow operator admission is enabled', () => {
    expect(requiresVerifiedLocalEmailForFlowOperatorLinking('true')).toBe(true)
    expect(requiresVerifiedLocalEmailForFlowOperatorLinking('false')).toBe(false)
    expect(requiresVerifiedLocalEmailForFlowOperatorLinking(undefined)).toBe(false)
    expect(() => requiresVerifiedLocalEmailForFlowOperatorLinking('sometimes')).toThrow(
      'Flow operator admission is unavailable'
    )
  })

  it('leaves existing Flow authorization unchanged when admission is disabled', async () => {
    const executor = {
      select: vi.fn(() => {
        throw new Error('disabled mode must not query credential freshness')
      }),
    } as unknown as DbOrTx

    await expect(
      isFlowOperatorCredentialFreshForMembership(
        { kind: 'session', userId: 'user-1', sessionId: 'session-1' },
        'operator-org',
        { config: { enabled: false }, executor }
      )
    ).resolves.toBe(true)
  })

  it.each([
    ['session', { kind: 'session' as const, userId: 'user-1', sessionId: 'session-1' }],
    [
      'OAuth access token',
      {
        kind: 'oauth_access_token' as const,
        userId: 'user-1',
        clientId: 'sim-cli',
        tokenId: 'token-1',
        scopes: ['api:read'],
        expiresAt: new Date('2026-12-11T04:00:00.000Z'),
      },
    ],
  ])('rejects a %s minted before operator membership', async (_label, principal) => {
    const { executor } = queryExecutor(
      [{ createdAt: membershipCreatedAt }],
      [{ createdAt: staleCreatedAt }]
    )

    await expect(
      isFlowOperatorCredentialFreshForMembership(principal, 'operator-org', {
        config: organizationConfig,
        executor,
      })
    ).resolves.toBe(false)
  })

  it.each([
    ['session', { kind: 'session' as const, userId: 'user-1', sessionId: 'session-1' }],
    [
      'OAuth access token',
      {
        kind: 'oauth_access_token' as const,
        userId: 'user-1',
        clientId: 'sim-cli',
        tokenId: 'token-1',
        scopes: ['api:read'],
        expiresAt: new Date('2026-12-11T04:00:00.000Z'),
      },
    ],
  ])('admits a %s minted after operator membership', async (_label, principal) => {
    const { executor } = queryExecutor(
      [{ createdAt: membershipCreatedAt }],
      [{ createdAt: freshCreatedAt }]
    )

    await expect(
      isFlowOperatorCredentialFreshForMembership(principal, 'operator-org', {
        config: organizationConfig,
        executor,
      })
    ).resolves.toBe(true)
  })

  it('rejects a cached session whose backing credential row is gone', async () => {
    const { executor } = queryExecutor([{ createdAt: membershipCreatedAt }], [])

    await expect(
      isFlowOperatorCredentialFreshForMembership(
        { kind: 'session', userId: 'user-1', sessionId: 'deleted-session' },
        'operator-org',
        { config: organizationConfig, executor }
      )
    ).resolves.toBe(false)
  })

  it('fails closed outside the configured organization and during bootstrap', async () => {
    await expect(
      isFlowOperatorCredentialFreshForMembership(
        { kind: 'session', userId: 'user-1', sessionId: 'session-1' },
        'other-org',
        { config: organizationConfig, executor: queryExecutor().executor }
      )
    ).resolves.toBe(false)

    await expect(
      isFlowOperatorCredentialFreshForMembership(
        { kind: 'session', userId: 'bootstrap-user', sessionId: 'session-1' },
        'operator-org',
        { config: bootstrapConfig, executor: queryExecutor().executor }
      )
    ).resolves.toBe(false)
  })
})

describe('Flow operator signup admission', () => {
  it('leaves ordinary Sim signup unchanged when the policy is disabled', async () => {
    await expect(
      assertFlowOperatorUserCreationAllowed(
        { email: 'anyone@example.com', emailVerified: false },
        { path: '/sign-up/email' },
        { config: { enabled: false }, executor: queryExecutor().executor, now: NOW }
      )
    ).resolves.toBeUndefined()
  })

  it('admits only the exact verified Google bootstrap identity', async () => {
    await expect(
      assertFlowOperatorUserCreationAllowed(
        { email: 'OWNER@example.com', emailVerified: true },
        { path: '/callback/google' },
        { config: bootstrapConfig, executor: queryExecutor().executor, now: NOW }
      )
    ).resolves.toBeUndefined()

    for (const candidate of [
      { email: 'other@example.com', emailVerified: true, path: '/callback/google' },
      { email: 'owner@example.com', emailVerified: false, path: '/callback/google' },
      { email: 'owner@example.com', emailVerified: true, path: '/sign-in/social' },
    ]) {
      await expect(
        assertFlowOperatorUserCreationAllowed(
          { email: candidate.email, emailVerified: candidate.emailVerified },
          { path: candidate.path },
          { config: bootstrapConfig, executor: queryExecutor().executor, now: NOW }
        )
      ).rejects.toMatchObject({ status: 'FORBIDDEN' })
    }
  })

  it('admits a new operator only behind an exact live internal Admin organization invitation', async () => {
    const { executor } = queryExecutor([pendingAdminInvitation])
    await expect(
      assertFlowOperatorUserCreationAllowed(
        { email: 'Operator@Example.com', emailVerified: true },
        { path: '/callback/google' },
        { config: organizationConfig, executor, now: NOW }
      )
    ).resolves.toBeUndefined()
  })

  it.each([
    ['workspace invite', { ...pendingAdminInvitation, kind: 'workspace' }],
    ['Member invite', { ...pendingAdminInvitation, role: 'member' }],
    ['external invite', { ...pendingAdminInvitation, membershipIntent: 'external' }],
    ['cancelled invite', { ...pendingAdminInvitation, status: 'cancelled' }],
    ['wrong-email invite', { ...pendingAdminInvitation, email: 'other@example.com' }],
    [
      'expired invite',
      { ...pendingAdminInvitation, expiresAt: new Date('2026-12-11T02:59:59.000Z') },
    ],
  ])('rejects %s even if a stale or mocked query returned it', async (_label, row) => {
    const { executor } = queryExecutor([row])
    await expect(
      assertFlowOperatorUserCreationAllowed(
        { email: 'operator@example.com', emailVerified: true },
        { path: '/callback/google' },
        { config: organizationConfig, executor, now: NOW }
      )
    ).rejects.toMatchObject({ status: 'FORBIDDEN' })
  })
})

describe('Flow operator session admission', () => {
  beforeEach(() => {
    mockAcceptInvitation.mockReset()
  })

  it('requires a fresh verified Google callback identity even for an existing Admin', async () => {
    const context = { path: '/callback/google' }
    capture(context)

    await expect(
      enforceFlowOperatorSessionAdmission(
        {
          userId: 'user-1',
          userEmail: 'operator@example.com',
          membership: { organizationId: 'operator-org', role: 'admin' },
          context,
        },
        { config: organizationConfig, executor: queryExecutor().executor, now: NOW }
      )
    ).resolves.toEqual({ organizationId: 'operator-org', role: 'admin' })

    const directIdTokenContext = { path: '/sign-in/social' }
    await expect(
      enforceFlowOperatorSessionAdmission(
        {
          userId: 'user-1',
          userEmail: 'operator@example.com',
          membership: { organizationId: 'operator-org', role: 'admin' },
          context: directIdTokenContext,
        },
        { config: organizationConfig, executor: queryExecutor().executor, now: NOW }
      )
    ).rejects.toMatchObject({ status: 'FORBIDDEN' })
  })

  it('captures the current Google identity from an existing-account update before session creation', async () => {
    const context = { path: '/callback/google' }
    captureFlowOperatorGoogleIdentity({ idToken: googleIdToken() }, context)

    await expect(
      enforceFlowOperatorSessionAdmission(
        {
          userId: 'user-1',
          userEmail: 'operator@example.com',
          membership: { organizationId: 'operator-org', role: 'owner' },
          context,
        },
        { config: organizationConfig, executor: queryExecutor().executor, now: NOW }
      )
    ).resolves.toEqual({ organizationId: 'operator-org', role: 'owner' })
  })

  it('rejects a fresh Google email that differs from the canonical Sim account email', async () => {
    const context = { path: '/callback/google' }
    capture(context, { email: 'alternate@example.com' })

    await expect(
      enforceFlowOperatorSessionAdmission(
        {
          userId: 'user-1',
          userEmail: 'operator@example.com',
          membership: { organizationId: 'operator-org', role: 'owner' },
          context,
        },
        { config: organizationConfig, executor: queryExecutor().executor, now: NOW }
      )
    ).rejects.toMatchObject({ status: 'FORBIDDEN' })
  })

  it.each([
    ['unverified', { email_verified: false }],
    ['wrong audience', { aud: 'other-client' }],
    ['wrong subject', { sub: 'other-subject' }],
    ['expired', { exp: Math.floor(NOW.getTime() / 1000) - 1 }],
  ])('rejects a %s Google identity claim', async (_label, claims) => {
    const context = { path: '/callback/google' }
    capture(context, claims)

    await expect(
      enforceFlowOperatorSessionAdmission(
        {
          userId: 'user-1',
          userEmail: 'operator@example.com',
          membership: { organizationId: 'operator-org', role: 'owner' },
          context,
        },
        { config: organizationConfig, executor: queryExecutor().executor, now: NOW }
      )
    ).rejects.toMatchObject({ status: 'FORBIDDEN' })
  })

  it('accepts the native invitation before issuing authority, with no undisclosed workspace sweep', async () => {
    const context = { path: '/callback/google' }
    capture(context)
    const { executor } = queryExecutor(
      [pendingAdminInvitation],
      [{ organizationId: 'operator-org', role: 'admin' }]
    )
    mockAcceptInvitation.mockResolvedValue({ success: true })

    await expect(
      enforceFlowOperatorSessionAdmission(
        { userId: 'user-1', userEmail: 'operator@example.com', membership: null, context },
        { config: organizationConfig, executor, now: NOW }
      )
    ).resolves.toEqual({ organizationId: 'operator-org', role: 'admin' })

    expect(mockAcceptInvitation).toHaveBeenCalledWith(
      expect.objectContaining({
        userId: 'user-1',
        userEmail: 'operator@example.com',
        invitationId: 'invite-1',
        token: null,
        disclosedOutcome: 'will-join',
        disclosedWorkspaceIds: [],
      })
    )
  })

  it('denies a removed operator when no fresh Admin invitation exists', async () => {
    const context = { path: '/callback/google' }
    capture(context)
    const { executor } = queryExecutor([])

    await expect(
      enforceFlowOperatorSessionAdmission(
        { userId: 'user-1', userEmail: 'operator@example.com', membership: null, context },
        { config: organizationConfig, executor, now: NOW }
      )
    ).rejects.toMatchObject({ status: 'FORBIDDEN' })
    expect(mockAcceptInvitation).not.toHaveBeenCalled()
  })

  it('fails closed when invitation authority cannot be read', async () => {
    const context = { path: '/callback/google' }
    capture(context)
    const executor = {
      select: vi.fn(() => {
        throw new Error('database unavailable')
      }),
    } as unknown as DbOrTx

    await expect(
      enforceFlowOperatorSessionAdmission(
        { userId: 'user-1', userEmail: 'operator@example.com', membership: null, context },
        { config: organizationConfig, executor, now: NOW }
      )
    ).rejects.toThrow('database unavailable')
    expect(mockAcceptInvitation).not.toHaveBeenCalled()
  })

  it('fails closed when native acceptance loses the race or membership is not authoritative', async () => {
    const context = { path: '/callback/google' }
    capture(context)
    const { executor } = queryExecutor([pendingAdminInvitation])
    mockAcceptInvitation.mockResolvedValue({ success: false, kind: 'already-processed' })

    await expect(
      enforceFlowOperatorSessionAdmission(
        { userId: 'user-1', userEmail: 'operator@example.com', membership: null, context },
        { config: organizationConfig, executor, now: NOW }
      )
    ).rejects.toMatchObject({ status: 'FORBIDDEN' })
  })

  it.each([
    ['Member role', { organizationId: 'operator-org', role: 'member' }],
    ['foreign organization', { organizationId: 'other-org', role: 'owner' }],
  ])('rejects current %s without attempting invitation escalation', async (_label, membership) => {
    const context = { path: '/callback/google' }
    capture(context)

    await expect(
      enforceFlowOperatorSessionAdmission(
        { userId: 'user-1', userEmail: 'operator@example.com', membership, context },
        { config: organizationConfig, executor: queryExecutor().executor, now: NOW }
      )
    ).rejects.toMatchObject({ status: 'FORBIDDEN' })
    expect(mockAcceptInvitation).not.toHaveBeenCalled()
  })

  it('allows the exact bootstrap identity and nothing else before organization provisioning', async () => {
    const context = { path: '/callback/google' }
    captureFlowOperatorGoogleIdentity(
      {
        providerId: 'google',
        accountId: 'google-subject',
        idToken: googleIdToken({ email: 'owner@example.com' }),
      },
      context
    )

    await expect(
      enforceFlowOperatorSessionAdmission(
        {
          userId: 'bootstrap-user',
          userEmail: 'owner@example.com',
          membership: null,
          context,
        },
        { config: bootstrapConfig, executor: queryExecutor().executor, now: NOW }
      )
    ).resolves.toBeNull()
  })
})
