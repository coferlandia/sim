/**
 * @vitest-environment jsdom
 */
import { act } from 'react'
import { flushMacrotask } from '@sim/testing'
import { createDeferred, type Deferred } from '@sim/testing/helpers/deferred'
import {
  apiClientRequestMock,
  apiClientRequestMockFns,
} from '@sim/testing/mocks/api-client-request.mock'
import { authClientMock, authClientMockFns } from '@sim/testing/mocks/auth-client.mock'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { createRoot } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/api/client/request', () => apiClientRequestMock)
vi.mock('@/lib/auth/client', () => authClientMock)

import type { FlowModelLabSnapshot } from '@/lib/flow/contracts'
import { ModelLab } from '@/app/workspace/[workspaceId]/flow/model-lab/model-lab'

const capabilityDefinitionId = '11111111-1111-4111-8111-111111111111'
const ids = [
  '44444444-4444-4444-8444-444444444444',
  '55555555-5555-4555-8555-555555555555',
  '66666666-6666-4666-8666-666666666666',
]
const incompatibleId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
const capability = {
  capability_definition_id: capabilityDefinitionId,
  key: 'fixture',
  name: 'Fixture',
  version: 1,
  required_model_features: [],
}
const snapshot: FlowModelLabSnapshot = {
  capability,
  scope: { type: 'system', tenant_id: null, workflow_id: null },
  profiles: [...ids, incompatibleId].map((id, index) => ({
    profile_id: id,
    profile_key: `fixture-${index}`,
    profile_name: `Fixture ${index}`,
    profile_version: 1,
    provider: 'fixture',
    model: `fixture-${index}`,
    display_name: `Profile ${index}`,
    production_eligible: index !== 2,
    compatible: id !== incompatibleId,
    evidence_badge: 'untested',
    provider_state: 'unknown',
    billing_mode: 'paid',
  })),
  explicit_route: null,
  effective_route: {
    route_id: '22222222-2222-4222-8222-222222222222',
    route_version_id: '33333333-3333-4333-8333-333333333333',
    version: 1,
    candidate_profile_ids: [ids[0]],
    contract_version: null,
    source: 'system_default',
  },
  history: [],
}
const request = apiClientRequestMockFns.mockRequestJson
afterEach(() => {
  request.mockReset()
  authClientMockFns.mockUseSession.mockReset()
})

describe('Native Model Lab global editor', () => {
  it('preserves inherited route evidence and requires explicit global enabling and confirmation for an ordered save', async () => {
    ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
    authClientMockFns.mockUseSession.mockReturnValue({
      data: { user: { id: 'operator' }, session: { id: 'session' } },
    })
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
    const historical = {
      route_version_id: '77777777-7777-4777-8777-777777777777',
      version: 1,
      candidate_profile_ids: [...ids],
      contract_version: null,
      published_at: '2026-12-01T00:00:00Z',
    }
    const saved = {
      ...historical,
      route_version_id: '88888888-8888-4888-8888-888888888888',
      version: 2,
      candidate_profile_ids: [ids[1], ids[0], ids[2]],
    }
    const explicitRoute = {
      route_id: '99999999-9999-4999-8999-999999999999',
      route_version_id: saved.route_version_id,
      version: saved.version,
      candidate_profile_ids: saved.candidate_profile_ids,
      contract_version: null,
    }
    let currentSnapshot = snapshot
    let pendingSnapshot: Deferred<FlowModelLabSnapshot> | undefined
    request.mockImplementation(async (contract) => {
      if (contract.path.endsWith('/capabilities'))
        return [{ ...capability, description: null, owner: 'fixture' }]
      if (contract.path.endsWith('/snapshot')) return pendingSnapshot?.promise ?? currentSnapshot
      if (contract.path.endsWith('/save')) throw new Error('response lost')
      if (contract.path.endsWith('/rollback')) {
        const restored = {
          ...historical,
          route_version_id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
          version: 3,
        }
        const route = {
          ...explicitRoute,
          route_version_id: restored.route_version_id,
          version: restored.version,
          candidate_profile_ids: restored.candidate_profile_ids,
        }
        currentSnapshot = {
          ...currentSnapshot,
          explicit_route: route,
          effective_route: { ...route, source: 'system_capability' },
          history: [restored, saved, historical],
        }
        return { ...restored, source_version_id: historical.route_version_id }
      }
      throw new Error('unexpected request')
    })
    const container = document.createElement('div')
    const root = createRoot(container)
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    })
    const flush = async () => {
      await act(async () => {
        await flushMacrotask()
        await flushMacrotask()
      })
    }
    const button = (label: string) =>
      [...container.querySelectorAll('button')].find((element) => element.textContent === label)
    function choose(select: HTMLSelectElement, value: string) {
      act(() => {
        select.value = value
        select.dispatchEvent(new Event('change', { bubbles: true }))
      })
    }
    try {
      act(() =>
        root.render(
          <QueryClientProvider client={client}>
            <ModelLab workspaceId='workspace-presentation-only' />
          </QueryClientProvider>
        )
      )
      await flush()
      await flush()
      expect(container.textContent).toContain('Inherited system route')
      expect(container.textContent).toContain(
        'Configured candidates do not guarantee fallback attempts.'
      )
      expect(button('Restore selected version')).toBeUndefined()
      const [, primary, fallback1, fallback2] = [...container.querySelectorAll('select')]
      expect(primary.value).toBe('')
      expect(button('Save global route')?.disabled).toBe(true)
      choose(primary, ids[0])
      expect(button('Save global route')?.disabled).toBe(false)
      expect(primary.className).toContain('min-w-0')
      expect(primary.className).toContain('max-w-full')
      expect(fallback2.disabled).toBe(true)
      expect(fallback2.querySelector(`option[value="${ids[2]}"]`)).toHaveProperty('disabled', true)
      choose(primary, ids[1])
      expect(fallback1.querySelector(`option[value="${ids[1]}"]`)).toHaveProperty('disabled', true)
      choose(fallback1, ids[0])
      expect(button('Save global route')?.disabled).toBe(false)
      const checkbox = container.querySelector<HTMLInputElement>('input[type="checkbox"]')
      expect(checkbox).not.toBeNull()
      act(() => checkbox?.click())
      expect(fallback2.querySelector(`option[value="${incompatibleId}"]`)).toHaveProperty(
        'disabled',
        true
      )
      choose(fallback2, ids[2])
      expect(button('Save global route')?.disabled).toBe(false)
      choose(fallback1, '')
      expect(fallback2.value).toBe('')
      expect(fallback2.disabled).toBe(true)
      expect(button('Save global route')?.disabled).toBe(false)
      choose(fallback1, ids[0])
      choose(fallback2, ids[2])
      // Refetch hides server projections, but must preserve the local draft.
      pendingSnapshot = createDeferred<FlowModelLabSnapshot>()
      const readsBeforeRefresh = request.mock.calls.filter(([contract]) =>
        contract.path.endsWith('/snapshot')
      ).length
      act(() => {
        void client.invalidateQueries({ queryKey: ['flow', 'model-lab'] })
      })
      await flush()
      expect(
        request.mock.calls.filter(([contract]) => contract.path.endsWith('/snapshot'))
      ).toHaveLength(readsBeforeRefresh + 1)
      expect(button('Save global route')).toBeUndefined()
      expect(container.querySelector('input[type="checkbox"]')).toBeNull()
      const completedRefresh = pendingSnapshot
      pendingSnapshot = undefined
      await act(async () => {
        completedRefresh.resolve(currentSnapshot)
      })
      await flush()
      const [, refreshedPrimary, refreshedFallback1, refreshedFallback2] = [
        ...container.querySelectorAll('select'),
      ]
      expect(refreshedPrimary.value).toBe(ids[1])
      expect(refreshedFallback1.value).toBe(ids[0])
      expect(refreshedFallback2.value).toBe(ids[2])
      expect(container.querySelector<HTMLInputElement>('input[type="checkbox"]')?.checked).toBe(
        true
      )
      expect(button('Save global route')?.disabled).toBe(false)
      act(() => button('Save global route')?.click())
      expect(confirm).toHaveBeenCalledTimes(1)
      expect(
        request.mock.calls.filter(([contract]) => contract.path.endsWith('/save'))
      ).toHaveLength(0)
      confirm.mockReturnValue(true)
      act(() => button('Save global route')?.click())
      await flush()
      await flush()
      const writes = request.mock.calls.filter(([contract]) => contract.path.endsWith('/save'))
      expect(writes).toHaveLength(1)
      expect(writes[0][1].body).toEqual({
        capabilityDefinitionId,
        candidateProfileIds: [ids[1], ids[0], ids[2]],
        enableSelectedForProduction: true,
      })
      expect(button('Check status')).toBeDefined()
      expect(button('Save global route')?.disabled).toBe(true)

      currentSnapshot = {
        ...snapshot,
        profiles: snapshot.profiles.map((profile) => ({ ...profile, production_eligible: true })),
        explicit_route: explicitRoute,
        effective_route: { ...explicitRoute, source: 'system_capability' },
        history: [saved, historical],
      }
      const snapshotReads = request.mock.calls.filter(([contract]) =>
        contract.path.endsWith('/snapshot')
      ).length
      act(() => button('Check status')?.click())
      await flush()
      await flush()
      expect(
        request.mock.calls.filter(([contract]) => contract.path.endsWith('/snapshot'))
      ).toHaveLength(snapshotReads + 1)
      expect(button('Check status')).toBeUndefined()
      expect(container.textContent).toContain('Explicit system capability route')
      expect(button('Save global route')?.disabled).toBe(false)
      const [currentVersion, historicalVersion] = [
        ...container.querySelectorAll<HTMLInputElement>('input[name="rollback-version"]'),
      ]
      expect(currentVersion.disabled).toBe(true)
      expect(button('Restore selected version')?.disabled).toBe(true)
      act(() => historicalVersion.click())
      pendingSnapshot = createDeferred<FlowModelLabSnapshot>()
      act(() => {
        void client.invalidateQueries({ queryKey: ['flow', 'model-lab'] })
      })
      await flush()
      expect(button('Restore selected version')).toBeUndefined()
      const completedHistoryRefresh = pendingSnapshot
      pendingSnapshot = undefined
      await act(async () => {
        completedHistoryRefresh.resolve(currentSnapshot)
      })
      await flush()
      expect(
        container.querySelector<HTMLInputElement>('input[name="rollback-version"]:checked')
          ?.parentElement?.textContent
      ).toContain(historical.route_version_id)
      expect(button('Restore selected version')?.disabled).toBe(false)
      confirm.mockReturnValue(false)
      act(() => button('Restore selected version')?.click())
      expect(confirm).toHaveBeenLastCalledWith(
        'Restore this version as a new global system route version?'
      )
      expect(
        request.mock.calls.filter(([contract]) => contract.path.endsWith('/rollback'))
      ).toHaveLength(0)
      confirm.mockReturnValue(true)
      act(() => button('Restore selected version')?.click())
      await flush()
      await flush()
      const rollbacks = request.mock.calls.filter(([contract]) =>
        contract.path.endsWith('/rollback')
      )
      expect(rollbacks).toHaveLength(1)
      expect(rollbacks[0][1].body).toEqual({
        capabilityDefinitionId,
        sourceVersionId: historical.route_version_id,
      })
      expect(container.textContent).toContain('version 3')
      expect(container.querySelector('input[name="rollback-version"]:checked')).toBeNull()
      expect(container.querySelector<HTMLInputElement>('input[type="checkbox"]')?.checked).toBe(
        false
      )
      expect(
        [...container.querySelectorAll('select')].slice(1).map((select) => select.value)
      ).toEqual(ids)
      expect(container.textContent).toContain('Global route updated.')
      expect(button('Check status')).toBeUndefined()
      expect(
        request.mock.calls.filter(([contract]) => contract.path.endsWith('/save'))
      ).toHaveLength(1)
    } finally {
      act(() => root.unmount())
      client.clear()
    }
  })
})
