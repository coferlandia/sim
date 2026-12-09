import { getEnv } from '@/lib/core/config/env'
import { isAuthDisabled } from '@/lib/core/config/env-flags'
import { flowOpaqueIdSchema } from '@/lib/flow/contracts'
import { FlowStudioUnavailableError } from '@/lib/flow/errors'

interface DisabledFlowStudioConfig {
  enabled: false
}

interface EnabledFlowStudioConfig {
  enabled: true
  organizationId: string
  adminToken: string
  baseUrl: string
}

type FlowStudioConfig = DisabledFlowStudioConfig | EnabledFlowStudioConfig

interface FlowStudioConfigSource {
  enabled: string | boolean | number | undefined
  operatorOrganizationId: string | undefined
  adminToken: string | undefined
  baseUrl: string | undefined
  authDisabled: boolean
}

function parseEnabled(value: FlowStudioConfigSource['enabled']): boolean {
  if (value === undefined || value === '') return false
  if (typeof value === 'boolean') return value
  if (typeof value === 'number') {
    if (value === 1) return true
    if (value === 0) return false
    throw new FlowStudioUnavailableError()
  }

  const normalized = value.trim().toLowerCase()
  if (['true', '1', 'yes', 'on'].includes(normalized)) return true
  if (['false', '0', 'no', 'off'].includes(normalized)) return false
  throw new FlowStudioUnavailableError()
}

function requireNonBlank(value: string | undefined): string {
  const normalized = value?.trim()
  if (!normalized) throw new FlowStudioUnavailableError()
  return normalized
}

function requireAdminToken(value: string | undefined): string {
  if (!value || /[^!-~]/.test(value)) throw new FlowStudioUnavailableError()
  return value
}

function requireOpaqueId(value: string | undefined): string {
  const parsed = flowOpaqueIdSchema.safeParse(value)
  if (!parsed.success) throw new FlowStudioUnavailableError()
  return parsed.data
}

function requireBaseUrl(value: string | undefined): string {
  const raw = requireNonBlank(value)

  let parsed: URL
  try {
    parsed = new URL(raw)
  } catch {
    throw new FlowStudioUnavailableError()
  }

  if (
    (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') ||
    !parsed.hostname ||
    parsed.username ||
    parsed.password ||
    parsed.pathname !== '/' ||
    parsed.search ||
    parsed.hash
  ) {
    throw new FlowStudioUnavailableError()
  }

  return `${parsed.origin}/`
}

/**
 * Parses the complete operator-owned Flow Studio configuration.
 *
 * Disabled is the only permissive default. Once explicitly enabled, every
 * missing or malformed authority value is a configuration failure rather than
 * a silent fallback to disabled.
 */
export function resolveFlowStudioConfig(source: FlowStudioConfigSource): FlowStudioConfig {
  if (!parseEnabled(source.enabled)) return { enabled: false }
  if (source.authDisabled) throw new FlowStudioUnavailableError()

  return {
    enabled: true,
    organizationId: requireOpaqueId(source.operatorOrganizationId),
    adminToken: requireAdminToken(source.adminToken),
    baseUrl: requireBaseUrl(source.baseUrl),
  }
}

export function getFlowStudioConfig(): FlowStudioConfig {
  return resolveFlowStudioConfig({
    enabled: getEnv('FLOW_STUDIO_ENABLED'),
    operatorOrganizationId: getEnv('FLOW_OPERATOR_ORG_ID'),
    adminToken: getEnv('FLOW_STUDIO_ADMIN_TOKEN'),
    baseUrl: getEnv('FLOW_STUDIO_BASE_URL'),
    authDisabled: isAuthDisabled,
  })
}

export function getFlowStudioEnabledConfig(): EnabledFlowStudioConfig {
  const config = getFlowStudioConfig()
  if (!config.enabled) throw new FlowStudioUnavailableError()
  return config
}
