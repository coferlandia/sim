import { describe, expect, it } from 'vitest'
import {
  flowCanonicalDigest,
  workflowExportFingerprint,
  workflowExportWithTimestamp,
} from '@/lib/workflows/operations/export-workflow'
import { workflowOperationFingerprint } from '@/lib/workspaces/operations/receipts'

const exportPayload = {
  version: '1.0',
  exportedAt: '2026-01-01T00:00:00.000Z',
  workflow: {
    id: 'library-workflow',
    name: 'Library workflow',
    description: null,
    workspaceId: 'library-workspace',
    folderId: null,
  },
  state: {
    blocks: {},
    edges: [],
    loops: {},
    parallels: {},
    metadata: { name: 'Library workflow', exportedAt: '2026-01-01T00:00:00.000Z' },
  },
}

describe('workflowExportFingerprint', () => {
  it('uses one stable timestamp for portable import retries', () => {
    const stableTimestamp = new Date('2026-12-19T00:00:00.000Z')
    const first = workflowExportWithTimestamp(
      {
        ...exportPayload,
        exportedAt: 'first',
        state: {
          ...exportPayload.state,
          metadata: { name: 'Library workflow', exportedAt: 'first' },
        },
      },
      stableTimestamp
    )
    const second = workflowExportWithTimestamp(
      {
        ...exportPayload,
        exportedAt: 'second',
        state: {
          ...exportPayload.state,
          metadata: { name: 'Library workflow', exportedAt: 'second' },
        },
      },
      stableTimestamp
    )

    expect(first).toEqual(second)
    expect(first.exportedAt).toBe(stableTimestamp.toISOString())
    expect(first.state.metadata.exportedAt).toBe(stableTimestamp.toISOString())
  })

  it('normalizes a canonical export and its API data envelope the same way', () => {
    const fingerprint = workflowExportFingerprint(exportPayload)
    expect(fingerprint).toMatch(/^[a-f0-9]{64}$/)
    expect(workflowExportFingerprint({ data: exportPayload })).toBe(fingerprint)
    expect(workflowExportFingerprint(JSON.stringify(exportPayload))).toBe(fingerprint)
    expect(workflowExportFingerprint({ ...exportPayload, optional: undefined })).toBe(fingerprint)
  })

  it('excludes generated timestamps but includes source content', () => {
    const baseline = workflowExportFingerprint(exportPayload)
    expect(
      workflowExportFingerprint({
        ...exportPayload,
        exportedAt: '2026-02-01T00:00:00.000Z',
        state: {
          ...exportPayload.state,
          metadata: { ...exportPayload.state.metadata, exportedAt: '2026-02-01T00:00:00.000Z' },
        },
      })
    ).toBe(baseline)
    expect(
      workflowExportFingerprint({
        ...exportPayload,
        state: { ...exportPayload.state, blocks: { added: { id: 'added' } } },
      })
    ).not.toBe(baseline)
  })

  it('rejects state-only and malformed imports as canonical source exports', () => {
    expect(workflowExportFingerprint({ state: { blocks: {}, edges: [] } })).toBeNull()
    expect(workflowExportFingerprint('{bad json')).toBeNull()
  })

  it('matches Flow ordering for numeric object keys without reusing the native request hash', () => {
    const mapping = { mappings: [{ '2': 'two', '10': 'ten' }], dependentValues: [] }
    expect(flowCanonicalDigest(mapping)).toBe(
      'cfcb01e6c420fa980ed3c5dda0dd75d48152aa726798c1f2eecb0ee1419bc613'
    )
    expect(flowCanonicalDigest(mapping)).not.toBe(workflowOperationFingerprint(mapping))
  })

  it('fails closed on numeric spellings that differ across runtimes', () => {
    const stringExport = (amount: string) =>
      `{"version":"1.0","workflow":{},"state":{"blocks":{},"edges":[],"value":${amount}}}`
    expect(workflowExportFingerprint(stringExport('1e-7'))).toBeNull()
    expect(workflowExportFingerprint(stringExport('1.0'))).toBeNull()
    expect(flowCanonicalDigest({ value: 1e-7 })).toBeNull()
    expect(workflowExportFingerprint(stringExport('0.00001'))).toBeNull()
    expect(workflowExportFingerprint(stringExport('-0'))).toBeNull()
    expect(workflowExportFingerprint({ ...exportPayload, value: Number.NaN })).toBeNull()
    expect(
      workflowExportFingerprint({ ...exportPayload, value: Number.POSITIVE_INFINITY })
    ).toBeNull()
  })

  it('matches the Python compact sorted JSON digest for admitted numbers', () => {
    expect(
      flowCanonicalDigest({ fraction: 0.0001, negative: -12.25, integer: 9007199254740991 })
    ).toBe('8b8479cf373ded077fd09fc12abbc28677c46460af271b0b1c6f89c4044e02ae')
  })

  it('excludes nested exportedAt fields from the Flow source digest', () => {
    const baseline = flowCanonicalDigest(
      { graph: { name: 'workflow', exportedAt: 'now' } },
      { omitExportedAt: true }
    )
    expect(
      flowCanonicalDigest(
        { graph: { name: 'workflow', exportedAt: 'later' } },
        { omitExportedAt: true }
      )
    ).toBe(baseline)
    expect(
      flowCanonicalDigest(
        { graph: { name: 'workflow', exportedAt: 'now' } },
        {
          omitExportedAt: true,
        }
      )
    ).toBe(flowCanonicalDigest({ graph: { name: 'workflow' } }))
  })
})
