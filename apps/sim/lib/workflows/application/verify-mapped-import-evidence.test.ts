import { describe, expect, it } from 'vitest'
import { workflowExportFingerprint } from '@/lib/workflows/operations/export-workflow'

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
  it('normalizes a canonical export and its API data envelope the same way', () => {
    const fingerprint = workflowExportFingerprint(exportPayload)
    expect(fingerprint).toMatch(/^[a-f0-9]{64}$/)
    expect(workflowExportFingerprint({ data: exportPayload })).toBe(fingerprint)
    expect(workflowExportFingerprint(JSON.stringify(exportPayload))).toBe(fingerprint)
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
})
