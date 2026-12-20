import { createHash } from 'node:crypto'
import type { Edge } from '@xyflow/react'
import { type DbOrTx, loadWorkflowFromNormalizedTables } from '@/lib/workflows/persistence/utils'
import {
  buildWorkflowReferenceManifest,
  readReferenceValue,
} from '@/lib/workflows/references/manifest'
import { ENV_REF_PATTERN } from '@/lib/workflows/references/remap-references'
import type { WorkflowReferenceManifest } from '@/lib/workflows/references/types'
import {
  type ExportWorkflowState,
  sanitizeForExport,
} from '@/lib/workflows/sanitization/json-sanitizer'
import { parseWorkflowVariables } from '@/lib/workflows/variables/parse'

/** The subset of the workflow record the export payload reads. */
export interface ExportableWorkflowRecord {
  id: string
  name: string
  description: string | null
  workspaceId: string | null
  folderId: string | null
  variables: unknown
}

export interface WorkflowExportEdge {
  id: string
  source: string
  target: string
  sourceHandle: string | undefined
  targetHandle: string | undefined
  type?: string
  animated?: boolean
  style?: Record<string, unknown>
  data?: Record<string, unknown>
  label?: string
  labelStyle?: Record<string, unknown>
  labelShowBg?: boolean
  labelBgStyle?: Record<string, unknown>
  labelBgPadding?: [number, number]
  labelBgBorderRadius?: number
  markerStart?: string
  markerEnd?: string
}

export interface BuildWorkflowExportPayloadOptions {
  includeReferences?: boolean
  /** Join a consistent caller-owned read transaction; omit migration persistence for verifiers. */
  executor?: DbOrTx
  persistMigrations?: boolean
  /**
   * Keep workspace-scoped resource bindings (table, knowledge base, document,
   * folder, channel, and every other selector) so the payload round-trips into
   * the workspace it came from without re-entering them. Credentials, passwords,
   * and opaque table values are cleared regardless, so the default stays the
   * sharing-safe export and this only widens a same-workspace copy.
   */
  includeWorkspaceBindings?: boolean
}

export interface WorkflowExportPayload {
  version: '1.0'
  referenceManifest?: WorkflowReferenceManifest
  exportedAt: string
  workflow: {
    id: string
    name: string
    description: string | null
    workspaceId: string | null
    folderId: string | null
  }
  state: Omit<ExportWorkflowState['state'], 'edges'> & { edges: WorkflowExportEdge[] }
}

/** V2 uses the canonical folder path in its portable export metadata. */
export function workflowExportWithFolderPath(payload: WorkflowExportPayload, folderPath: string) {
  const { folderId: _folderId, ...workflow } = payload.workflow
  return { ...payload, workflow: { ...workflow, folderPath } }
}

/** Reconstructs the same portable import when an unchanged deployment is retried. */
export function workflowExportWithTimestamp<
  T extends { exportedAt: string; state: { metadata?: object } },
>(payload: T, timestamp: Date) {
  const exportedAt = timestamp.toISOString()
  return {
    ...payload,
    exportedAt,
    state: {
      ...payload.state,
      metadata: { ...payload.state.metadata, exportedAt },
    },
  }
}

function wellFormedUnicode(value: string): boolean {
  for (let index = 0; index < value.length; index++) {
    const codeUnit = value.charCodeAt(index)
    if (codeUnit >= 0xd800 && codeUnit <= 0xdbff) {
      const next = value.charCodeAt(index + 1)
      if (!(next >= 0xdc00 && next <= 0xdfff)) return false
      index++
    } else if (codeUnit >= 0xdc00 && codeUnit <= 0xdfff) {
      return false
    }
  }
  return true
}

function compareUnicodeCodePoints(left: string, right: string): number {
  const leftCharacters = Array.from(left)
  const rightCharacters = Array.from(right)
  const length = Math.min(leftCharacters.length, rightCharacters.length)
  for (let index = 0; index < length; index++) {
    const leftCodePoint = leftCharacters[index]?.codePointAt(0)
    const rightCodePoint = rightCharacters[index]?.codePointAt(0)
    if (leftCodePoint === undefined || rightCodePoint === undefined) return 0
    if (leftCodePoint !== rightCodePoint) return leftCodePoint - rightCodePoint
  }
  return leftCharacters.length - rightCharacters.length
}

function flowCanonicalJson(value: unknown, omitExportedAt: boolean): string | null {
  if (value === null) return 'null'
  if (typeof value === 'boolean') return value ? 'true' : 'false'
  if (typeof value === 'string') {
    return wellFormedUnicode(value) ? JSON.stringify(value) : null
  }
  if (typeof value === 'number') {
    if (!Number.isFinite(value) || Object.is(value, -0)) return null
    if (Number.isInteger(value)) return Number.isSafeInteger(value) ? String(value) : null
    // Python uses exponent notation below 1e-4. Admit short, fixed decimals only.
    const serialized = String(value)
    return Math.abs(value) >= 1e-4 &&
      serialized.replace(/[-.]/g, '').replace(/^0+/, '').length <= 15
      ? serialized
      : null
  }
  if (Array.isArray(value)) {
    const serialized = Array.from(value, (item) => flowCanonicalJson(item, omitExportedAt))
    return serialized.some((item) => item === null) ? null : `[${serialized.join(',')}]`
  }
  if (!value || typeof value !== 'object') return null
  const prototype = Object.getPrototypeOf(value)
  if (prototype !== Object.prototype && prototype !== null) return null
  const keys = Object.keys(value)
  if (keys.some((key) => !wellFormedUnicode(key))) return null
  const entries = keys
    .filter(
      (key) =>
        !omitExportedAt ||
        (key !== 'exportedAt' && (value as Record<string, unknown>)[key] !== undefined)
    )
    .sort(compareUnicodeCodePoints)
    .map((key) => {
      const serializedKey = JSON.stringify(key)
      const serializedValue = flowCanonicalJson(
        (value as Record<string, unknown>)[key],
        omitExportedAt
      )
      return serializedKey === undefined || serializedValue === null
        ? null
        : `${serializedKey}:${serializedValue}`
    })
  return entries.some((entry) => entry === null) ? null : `{${entries.join(',')}}`
}

function hasUnsupportedJsonNumberSpelling(json: string): boolean {
  let inString = false
  let escaped = false
  for (let index = 0; index < json.length; index++) {
    const character = json.charAt(index)
    if (inString) {
      if (escaped) escaped = false
      else if (character === '\\') escaped = true
      else if (character === '"') inString = false
      continue
    }
    if (character === '"') {
      inString = true
      continue
    }
    if (character !== '-' && (character < '0' || character > '9')) continue
    const match = /^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/.exec(json.slice(index))
    const token = match?.[0]
    if (!token) continue
    if (token !== String(Number(token))) return true
    index += token.length - 1
  }
  return false
}

/**
 * Computes the compact, UTF-8 SHA-256 representation used by Flow's canonical JSON digest.
 * Unsupported JavaScript number spellings fail closed instead of producing a cross-runtime alias.
 */
export function flowCanonicalDigest(
  value: unknown,
  options?: { omitExportedAt?: boolean }
): string | null {
  const canonical = flowCanonicalJson(value, options?.omitExportedAt === true)
  if (canonical === null) return null
  return createHash('sha256').update(canonical, 'utf8').digest('hex')
}

/** Hashes the content of a portable export using Flow's canonical digest rules. */
export function workflowExportFingerprint(value: unknown): string | null {
  let payload = value
  if (typeof payload === 'string') {
    if (hasUnsupportedJsonNumberSpelling(payload)) return null
    try {
      payload = JSON.parse(payload)
    } catch {
      return null
    }
  }
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return null
  const record = payload as Record<string, unknown>
  const wrapped = record.data
  if (wrapped && typeof wrapped === 'object' && !Array.isArray(wrapped)) payload = wrapped
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return null
  const exportPayload = payload as Record<string, unknown>
  const sourceWorkflow = exportPayload.workflow
  const state = exportPayload.state
  if (
    exportPayload.version !== '1.0' ||
    !sourceWorkflow ||
    typeof sourceWorkflow !== 'object' ||
    Array.isArray(sourceWorkflow) ||
    !state ||
    typeof state !== 'object' ||
    Array.isArray(state) ||
    !('blocks' in state) ||
    !('edges' in state)
  )
    return null
  return flowCanonicalDigest(exportPayload, { omitExportedAt: true })
}

/**
 * Projects a persisted ReactFlow edge onto the wire shape declared by the
 * response contract. Field-by-field rather than a spread because ReactFlow's
 * `Edge` is looser than the contract in three places: handles are `null` when
 * unset (the contract and the importer both model absent as `undefined`),
 * `label` is a `ReactNode`, and the marker fields accept an `EdgeMarker`
 * object. Non-serializable values in those slots are dropped rather than
 * emitted as `{}`.
 */
function toExportedEdge(edge: Edge): WorkflowExportEdge {
  return {
    id: edge.id,
    source: edge.source,
    target: edge.target,
    sourceHandle: edge.sourceHandle ?? undefined,
    targetHandle: edge.targetHandle ?? undefined,
    type: edge.type,
    animated: edge.animated,
    style: edge.style as Record<string, unknown> | undefined,
    data: edge.data,
    label: typeof edge.label === 'string' ? edge.label : undefined,
    labelStyle: edge.labelStyle as Record<string, unknown> | undefined,
    labelShowBg: edge.labelShowBg,
    labelBgStyle: edge.labelBgStyle as Record<string, unknown> | undefined,
    labelBgPadding: edge.labelBgPadding,
    labelBgBorderRadius: edge.labelBgBorderRadius,
    markerStart: typeof edge.markerStart === 'string' ? edge.markerStart : undefined,
    markerEnd: typeof edge.markerEnd === 'string' ? edge.markerEnd : undefined,
  }
}

/** Resource IDs travel in metadata; environment references require a retained expression. */
function buildExportReferenceManifest(
  sourceBlocks: ExportWorkflowState['state']['blocks'],
  sanitizedBlocks: ExportWorkflowState['state']['blocks']
): WorkflowReferenceManifest {
  const manifest = buildWorkflowReferenceManifest(sourceBlocks)
  return {
    ...manifest,
    references: manifest.references.flatMap((reference) => {
      if (reference.kind !== 'env-var') return [reference]
      const occurrences = reference.occurrences.filter((occurrence) => {
        const block = Object.hasOwn(sanitizedBlocks, occurrence.blockId)
          ? sanitizedBlocks[occurrence.blockId]
          : undefined
        const field =
          block && Object.hasOwn(block.subBlocks, occurrence.subBlockKey)
            ? block.subBlocks[occurrence.subBlockKey]
            : undefined
        const value = readReferenceValue(field?.value, occurrence.valuePath)
        if (typeof value !== 'string') return false
        for (const match of value.matchAll(ENV_REF_PATTERN)) {
          if (match[1] === reference.sourceId) return true
        }
        return false
      })
      return occurrences.length ? [{ ...reference, occurrences }] : []
    }),
  }
}

/**
 * Loads the workflow's normalized state, sanitizes it, and assembles the
 * portable export envelope. Returns `null` when the workflow has no persisted
 * normalized state (the caller renders its own 404).
 *
 * Server-only assembly of the public workflow-export payload, shared by the v1
 * and v2 export routes so both surfaces emit byte-identical envelopes.
 *
 * Unlike the admin export (`/api/v1/admin/workflows/[id]/export`), which emits
 * the raw state for backup/restore, this runs the payload through
 * `sanitizeForExport`, which nulls five classes of sub-block value:
 * - `password: true` fields, unless the value is a whole `{{ENV_VAR}}`
 *   reference, which is preserved so the import resolves it in the target
 *   workspace;
 * - `oauth-input` credentials;
 * - sensitive nested `tool-input` params and params without authoritative metadata;
 * - opaque credential-bearing values such as arbitrary table cells;
 * - **workspace-scoped bindings** — selector fields and id-keyed fields that
 *   point at rows that do not exist in another workspace, cleared rather than
 *   carried across as dangling ids.
 *
 * The last two classes mean an export is **not** a byte-for-byte clone even when
 * re-imported into the same workspace: those bindings and every table come back
 * empty and must be re-entered. This matches the in-app export. The one
 * relaxation is `includeWorkspaceBindings`, which keeps the workspace-scoped
 * bindings — and only those — for a same-workspace round trip; the import
 * reports whichever required bindings still arrive empty as warnings.
 *
 * Workflow **variables** are emitted as stored: they are plaintext workflow
 * configuration readable by anyone with workspace read (the same permission the
 * export routes require); secrets belong in environment variables, which travel
 * as unresolved `{{ENV_VAR}}` references.
 */
export async function buildWorkflowExportPayload(
  workflowData: ExportableWorkflowRecord,
  options: BuildWorkflowExportPayloadOptions = {}
): Promise<WorkflowExportPayload | null> {
  const normalizedData = await loadWorkflowFromNormalizedTables(workflowData.id, options.executor, {
    persistMigrations: options.persistMigrations,
  })
  if (!normalizedData) return null

  const sanitized = sanitizeForExport(
    {
      blocks: normalizedData.blocks,
      edges: normalizedData.edges,
      loops: normalizedData.loops,
      parallels: normalizedData.parallels,
      metadata: {
        name: workflowData.name,
        description: workflowData.description ?? undefined,
      },
      variables: parseWorkflowVariables(workflowData.variables),
    },
    {
      includeReferences: options.includeReferences,
      preserveWorkspaceBindings: options.includeWorkspaceBindings === true,
    }
  )

  return {
    version: '1.0',
    ...(options.includeReferences
      ? {
          referenceManifest: buildExportReferenceManifest(
            normalizedData.blocks,
            sanitized.state.blocks
          ),
        }
      : {}),
    exportedAt: sanitized.exportedAt,
    workflow: {
      id: workflowData.id,
      name: workflowData.name,
      description: workflowData.description,
      workspaceId: workflowData.workspaceId,
      folderId: workflowData.folderId,
    },
    state: {
      ...sanitized.state,
      edges: sanitized.state.edges.map(toExportedEdge),
      metadata: {
        ...sanitized.state.metadata,
        name: workflowData.name,
        description: workflowData.description ?? undefined,
        exportedAt: sanitized.exportedAt,
      },
    },
  }
}
