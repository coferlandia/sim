import type { Principal } from '@sim/auth/principal'
import { invitation, member, oauthAccessToken, session as sessionTable } from '@sim/db/schema'
import { isOrgAdminRole } from '@sim/platform-authz/workspace'
import { normalizeEmail } from '@sim/utils/string'
import { APIError } from 'better-auth/api'
import { and, eq, gt } from 'drizzle-orm'
import { decodeJwt } from 'jose'
import { z } from 'zod'
import { getAuthDatabase } from '@/lib/auth/database-context'
import { getEnv } from '@/lib/core/config/env'
import {
  getRegistrationMode,
  isAuthDisabled,
  isGoogleAuthDisabled,
  isInvitationsDisabled,
  isOrganizationsEnabled,
} from '@/lib/core/config/env-flags'
import type { DbOrTx } from '@/lib/db/types'
import { flowOpaqueIdSchema } from '@/lib/flow/contracts'
import { FlowStudioUnavailableError } from '@/lib/flow/errors'
import { acceptInvitation } from '@/lib/invitations/core'

const FLOW_OPERATOR_DENIED_MESSAGE = 'Flow operator access denied'
const FLOW_OPERATOR_UNAVAILABLE_MESSAGE = 'Flow operator admission is unavailable'
const GOOGLE_CALLBACK_PATH = '/callback/google'
const GOOGLE_ISSUERS = new Set(['https://accounts.google.com', 'accounts.google.com'])
const GOOGLE_ID_TOKEN_MAX_AGE_SECONDS = 60 * 60
const CLOCK_SKEW_SECONDS = 60

interface DisabledFlowOperatorAdmissionConfig {
  enabled: false
}

interface FlowOperatorBootstrapAdmissionConfig {
  enabled: true
  mode: 'bootstrap'
  bootstrapEmail: string
  googleClientId: string
}

interface FlowOperatorOrganizationAdmissionConfig {
  enabled: true
  mode: 'organization'
  organizationId: string
  googleClientId: string
}

export type FlowOperatorAdmissionConfig =
  | DisabledFlowOperatorAdmissionConfig
  | FlowOperatorBootstrapAdmissionConfig
  | FlowOperatorOrganizationAdmissionConfig

export interface FlowOperatorAdmissionConfigSource {
  enabled: string | boolean | number | undefined
  operatorOrganizationId: string | undefined
  bootstrapEmail: string | undefined
  authDisabled: boolean
  googleAuthDisabled: boolean
  googleConfigured: boolean
  googleClientId: string | undefined
  invitationsDisabled: boolean
  organizationsEnabled: boolean
  registrationMode: string
  instanceOrganizationName: string | undefined
}

interface AuthHookContext {
  path?: string
}

interface CapturedGoogleIdentity {
  idToken: string
  accountId?: string
}

const capturedGoogleIdentity = new WeakMap<object, CapturedGoogleIdentity>()

class FlowOperatorAdmissionUnavailableError extends Error {
  constructor() {
    super(FLOW_OPERATOR_UNAVAILABLE_MESSAGE)
    this.name = 'FlowOperatorAdmissionUnavailableError'
  }
}

function deny(): never {
  throw new APIError('FORBIDDEN', { message: FLOW_OPERATOR_DENIED_MESSAGE })
}

function parseEnabled(value: FlowOperatorAdmissionConfigSource['enabled']): boolean {
  if (value === undefined || value === '') return false
  if (typeof value === 'boolean') return value
  if (typeof value === 'number') {
    if (value === 1) return true
    if (value === 0) return false
    throw new FlowOperatorAdmissionUnavailableError()
  }

  const normalized = value.trim().toLowerCase()
  if (['true', '1', 'yes', 'on'].includes(normalized)) return true
  if (['false', '0', 'no', 'off'].includes(normalized)) return false
  throw new FlowOperatorAdmissionUnavailableError()
}

function requireGoogleClientId(value: string | undefined): string {
  const normalized = value?.trim()
  if (!normalized) throw new FlowOperatorAdmissionUnavailableError()
  return normalized
}

function parseBootstrapEmail(value: string | undefined): string | null {
  if (value === undefined || value.trim() === '') return null
  const normalized = normalizeEmail(value)
  if (!z.string().email().safeParse(normalized).success) {
    throw new FlowOperatorAdmissionUnavailableError()
  }
  return normalized
}

function parseOrganizationId(value: string | undefined): string | null {
  if (value === undefined || value.trim() === '') return null
  const parsed = flowOpaqueIdSchema.safeParse(value.trim())
  if (!parsed.success) throw new FlowOperatorAdmissionUnavailableError()
  return parsed.data
}

export function resolveFlowOperatorAdmissionConfig(
  source: FlowOperatorAdmissionConfigSource
): FlowOperatorAdmissionConfig {
  if (!parseEnabled(source.enabled)) return { enabled: false }

  if (
    source.authDisabled ||
    source.googleAuthDisabled ||
    !source.googleConfigured ||
    source.invitationsDisabled ||
    !source.organizationsEnabled ||
    source.registrationMode !== 'no-email' ||
    Boolean(source.instanceOrganizationName?.trim())
  ) {
    throw new FlowOperatorAdmissionUnavailableError()
  }

  const organizationId = parseOrganizationId(source.operatorOrganizationId)
  const bootstrapEmail = parseBootstrapEmail(source.bootstrapEmail)
  if (Boolean(organizationId) === Boolean(bootstrapEmail)) {
    throw new FlowOperatorAdmissionUnavailableError()
  }

  const googleClientId = requireGoogleClientId(source.googleClientId)
  if (organizationId) {
    return { enabled: true, mode: 'organization', organizationId, googleClientId }
  }
  if (!bootstrapEmail) throw new FlowOperatorAdmissionUnavailableError()
  return { enabled: true, mode: 'bootstrap', bootstrapEmail, googleClientId }
}

function getFlowOperatorAdmissionConfig(): FlowOperatorAdmissionConfig {
  const googleClientId = getEnv('GOOGLE_CLIENT_ID')
  const googleClientSecret = getEnv('GOOGLE_CLIENT_SECRET')
  return resolveFlowOperatorAdmissionConfig({
    enabled: getEnv('FLOW_OPERATOR_ADMISSION_ENABLED'),
    operatorOrganizationId: getEnv('FLOW_OPERATOR_ORG_ID'),
    bootstrapEmail: getEnv('FLOW_OPERATOR_BOOTSTRAP_EMAIL'),
    authDisabled: isAuthDisabled,
    googleAuthDisabled: isGoogleAuthDisabled,
    googleConfigured: Boolean(googleClientId?.trim() && googleClientSecret?.trim()),
    googleClientId,
    invitationsDisabled: isInvitationsDisabled,
    organizationsEnabled: isOrganizationsEnabled,
    registrationMode: getRegistrationMode(),
    instanceOrganizationName: getEnv('INSTANCE_ORG_NAME'),
  })
}

/** Require the explicit organization admission mode for publication operations. */
export function requireFlowOperatorOrganizationAdmission(organizationId: string): void {
  const config = getFlowOperatorAdmissionConfig()
  if (
    !config.enabled ||
    config.mode !== 'organization' ||
    config.organizationId !== organizationId
  ) {
    throw new FlowStudioUnavailableError()
  }
}

/**
 * Tightens Better Auth's implicit social-linking gate only for Flow operator mode.
 *
 * Ordinary Sim keeps its existing compatibility behavior when the feature is off.
 * A malformed opt-in fails auth configuration closed rather than silently weakening
 * the identity boundary.
 */
export function requiresVerifiedLocalEmailForFlowOperatorLinking(
  enabled: FlowOperatorAdmissionConfigSource['enabled'] = getEnv('FLOW_OPERATOR_ADMISSION_ENABLED')
): boolean {
  return parseEnabled(enabled)
}

/**
 * A Flow credential must have been minted no earlier than the exact operator
 * membership it exercises. Membership is user-wide authority; without this
 * fence, a pre-onboarding session or OAuth grant for the same Sim user would
 * inherit Admin authority as soon as the invitation is accepted.
 *
 * Looking up the backing credential also rejects a DB-deleted session that is
 * still temporarily present only in Better Auth's signed cookie cache.
 */
export async function isFlowOperatorCredentialFreshForMembership(
  principal: Principal,
  organizationId: string,
  options?: {
    config?: FlowOperatorAdmissionConfig
    executor?: DbOrTx
  }
): Promise<boolean> {
  const config = options?.config ?? getFlowOperatorAdmissionConfig()
  if (!config.enabled) return true
  if (config.mode !== 'organization' || config.organizationId !== organizationId) return false
  if (principal.kind !== 'session' && principal.kind !== 'oauth_access_token') return false

  const executor = options?.executor ?? getAuthDatabase()
  const [membership] = await executor
    .select({ createdAt: member.createdAt })
    .from(member)
    .where(and(eq(member.userId, principal.userId), eq(member.organizationId, organizationId)))
    .limit(1)
  if (!membership) return false

  const [credential] =
    principal.kind === 'session'
      ? await executor
          .select({ createdAt: sessionTable.createdAt })
          .from(sessionTable)
          .where(
            and(eq(sessionTable.id, principal.sessionId), eq(sessionTable.userId, principal.userId))
          )
          .limit(1)
      : await executor
          .select({ createdAt: oauthAccessToken.createdAt })
          .from(oauthAccessToken)
          .where(
            and(
              eq(oauthAccessToken.id, principal.tokenId),
              eq(oauthAccessToken.userId, principal.userId)
            )
          )
          .limit(1)

  return Boolean(credential && credential.createdAt.getTime() >= membership.createdAt.getTime())
}

function isGoogleCallback(context: AuthHookContext | null | undefined): context is object {
  return context?.path === GOOGLE_CALLBACK_PATH && typeof context === 'object'
}

/**
 * Captures the fresh Google id_token before Better Auth creates the session.
 *
 * The endpoint context object is request-local AsyncLocalStorage state, so a
 * WeakMap binds the identity to exactly this callback without persisting or
 * copying provider credentials. Existing-account token updates use this hook
 * too; relying on the local user.emailVerified bit would be stale.
 */
export function captureFlowOperatorGoogleIdentity(
  account: { providerId?: string; accountId?: string; idToken?: string | null },
  context?: AuthHookContext | null
): void {
  if (!isGoogleCallback(context)) return
  if (account.providerId !== undefined && account.providerId !== 'google') return
  if (!account.idToken) return
  capturedGoogleIdentity.set(context, {
    idToken: account.idToken,
    ...(account.accountId ? { accountId: account.accountId } : {}),
  })
}

interface FreshGoogleIdentity {
  email: string
  subject: string
}

function readFreshGoogleIdentity(
  context: AuthHookContext | null | undefined,
  config: FlowOperatorBootstrapAdmissionConfig | FlowOperatorOrganizationAdmissionConfig,
  now: Date
): FreshGoogleIdentity {
  if (!isGoogleCallback(context)) deny()
  const captured = capturedGoogleIdentity.get(context)
  capturedGoogleIdentity.delete(context)
  if (!captured) deny()

  let claims: ReturnType<typeof decodeJwt>
  try {
    claims = decodeJwt(captured.idToken)
  } catch {
    deny()
  }

  const email = typeof claims.email === 'string' ? normalizeEmail(claims.email) : ''
  const subject = typeof claims.sub === 'string' ? claims.sub : ''
  const issuer = typeof claims.iss === 'string' ? claims.iss : ''
  const audiences = Array.isArray(claims.aud) ? claims.aud : claims.aud ? [claims.aud] : []
  const issuedAt = claims.iat
  const expiresAt = claims.exp
  const nowSeconds = Math.floor(now.getTime() / 1000)

  if (
    claims.email_verified !== true ||
    !z.string().email().safeParse(email).success ||
    !subject ||
    !GOOGLE_ISSUERS.has(issuer) ||
    !audiences.includes(config.googleClientId) ||
    typeof issuedAt !== 'number' ||
    typeof expiresAt !== 'number' ||
    expiresAt <= nowSeconds ||
    issuedAt > nowSeconds + CLOCK_SKEW_SECONDS ||
    nowSeconds - issuedAt > GOOGLE_ID_TOKEN_MAX_AGE_SECONDS ||
    (captured.accountId !== undefined && captured.accountId !== subject)
  ) {
    deny()
  }

  return { email, subject }
}

async function findEligiblePendingAdminInvitation(
  executor: DbOrTx,
  organizationId: string,
  email: string,
  now: Date
) {
  const [row] = await executor
    .select({
      id: invitation.id,
      kind: invitation.kind,
      email: invitation.email,
      organizationId: invitation.organizationId,
      membershipIntent: invitation.membershipIntent,
      role: invitation.role,
      status: invitation.status,
      expiresAt: invitation.expiresAt,
    })
    .from(invitation)
    .where(
      and(
        eq(invitation.organizationId, organizationId),
        eq(invitation.email, normalizeEmail(email)),
        eq(invitation.kind, 'organization'),
        eq(invitation.membershipIntent, 'internal'),
        eq(invitation.role, 'admin'),
        eq(invitation.status, 'pending'),
        gt(invitation.expiresAt, now)
      )
    )
    .limit(1)

  if (
    !row ||
    row.kind !== 'organization' ||
    row.organizationId !== organizationId ||
    normalizeEmail(row.email) !== normalizeEmail(email) ||
    row.membershipIntent !== 'internal' ||
    row.role !== 'admin' ||
    row.status !== 'pending' ||
    row.expiresAt.getTime() <= now.getTime()
  ) {
    return null
  }
  return row
}

export async function assertFlowOperatorUserCreationAllowed(
  candidate: { email: string; emailVerified?: boolean | null },
  context?: AuthHookContext | null,
  options?: {
    config?: FlowOperatorAdmissionConfig
    executor?: DbOrTx
    now?: Date
  }
): Promise<void> {
  const config = options?.config ?? getFlowOperatorAdmissionConfig()
  if (!config.enabled) return

  const email = normalizeEmail(candidate.email)
  if (context?.path !== GOOGLE_CALLBACK_PATH || candidate.emailVerified !== true) deny()

  if (config.mode === 'bootstrap') {
    if (email !== config.bootstrapEmail) deny()
    return
  }

  const executor = options?.executor ?? getAuthDatabase()
  const pending = await findEligiblePendingAdminInvitation(
    executor,
    config.organizationId,
    email,
    options?.now ?? new Date()
  )
  if (!pending) deny()
}

async function readMembership(
  executor: DbOrTx,
  userId: string
): Promise<{ organizationId: string; role: string } | null> {
  const [row] = await executor
    .select({ organizationId: member.organizationId, role: member.role })
    .from(member)
    .where(eq(member.userId, userId))
    .limit(1)
  return row ?? null
}

function isExactOperatorAdmin(
  membership: { organizationId: string; role?: string } | null,
  organizationId: string
): membership is { organizationId: string; role: string } {
  return (
    membership?.organizationId === organizationId &&
    typeof membership.role === 'string' &&
    isOrgAdminRole(membership.role)
  )
}

export async function enforceFlowOperatorSessionAdmission(
  input: {
    userId: string
    userEmail: string | null | undefined
    membership: { organizationId: string; role?: string } | null
    context?: AuthHookContext | null
  },
  options?: {
    config?: FlowOperatorAdmissionConfig
    executor?: DbOrTx
    now?: Date
  }
): Promise<{ organizationId: string; role: string } | null> {
  const config = options?.config ?? getFlowOperatorAdmissionConfig()
  if (!config.enabled) {
    return input.membership?.role
      ? { organizationId: input.membership.organizationId, role: input.membership.role }
      : null
  }

  const now = options?.now ?? new Date()
  const identity = readFreshGoogleIdentity(input.context, config, now)
  const canonicalEmail = input.userEmail ? normalizeEmail(input.userEmail) : ''
  if (!canonicalEmail || identity.email !== canonicalEmail) deny()

  if (config.mode === 'bootstrap') {
    if (identity.email !== config.bootstrapEmail || input.membership) deny()
    return null
  }

  if (input.membership) {
    if (!isExactOperatorAdmin(input.membership, config.organizationId)) deny()
    return input.membership
  }

  const executor = options?.executor ?? getAuthDatabase()
  const pending = await findEligiblePendingAdminInvitation(
    executor,
    config.organizationId,
    identity.email,
    now
  )
  if (!pending) deny()

  const accepted = await acceptInvitation({
    userId: input.userId,
    userEmail: identity.email,
    invitationId: pending.id,
    token: null,
    disclosedOutcome: 'will-join',
    disclosedWorkspaceIds: [],
  })
  if (!accepted.success) deny()

  const membership = await readMembership(executor, input.userId)
  if (!isExactOperatorAdmin(membership, config.organizationId)) deny()
  return membership
}
