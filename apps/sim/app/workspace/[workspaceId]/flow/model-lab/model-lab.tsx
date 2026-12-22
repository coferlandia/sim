'use client'

import { useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { useSession } from '@/lib/auth/client'
import type { FlowModelLabSnapshot } from '@/lib/flow/contracts'
import {
  useFlowModelLabCapabilities,
  useFlowModelLabMutation,
  useFlowModelLabSnapshot,
} from '@/hooks/queries/flow-model-lab'

const control =
  'rounded-md border border-[var(--border)] bg-[var(--surface-1)] px-3 py-2 text-sm text-[var(--text-primary)] disabled:opacity-50'
const card = 'rounded-xl border border-[var(--border)] bg-[var(--surface-1)] p-4 sm:p-6'

export function ModelLab({ workspaceId }: { workspaceId: string }) {
  const { data: session } = useSession()
  const userId = session?.user?.id
  const sessionId = session?.session?.id
  if (!userId || !sessionId) return null
  return (
    <ModelLabSession
      key={JSON.stringify([userId, sessionId])}
      {...{ workspaceId, userId, sessionId }}
    />
  )
}

function ModelLabSession({
  workspaceId,
  userId,
  sessionId,
}: {
  workspaceId: string
  userId: string
  sessionId: string
}) {
  const catalog = useFlowModelLabCapabilities({ userId, sessionId })
  const [selected, setSelected] = useState('')
  const [blocked, setBlocked] = useState(false)
  const selectedCapability = catalog.data?.find(
    (item) => item.capability_definition_id === selected
  )
  useEffect(() => {
    if (!blocked && catalog.data && !selectedCapability) {
      setSelected(catalog.data[0]?.capability_definition_id ?? '')
    }
  }, [blocked, catalog.data, selectedCapability])
  return (
    <main className='mx-auto flex w-full max-w-5xl flex-col gap-5 p-4 sm:p-8'>
      <header>
        <Link className='text-[var(--text-muted)] text-sm' href={`/workspace/${workspaceId}/flow`}>
          Back to Flow
        </Link>
        <h1 className='mt-2 font-semibold text-2xl text-[var(--text-primary)]'>
          Model Lab — global system routes
        </h1>
        <p className='text-[var(--text-muted)] text-sm'>
          Changes affect the configured Flow system, not just this workspace.
        </p>
      </header>
      {catalog.isFetching ? (
        <p role='status'>Loading capabilities…</p>
      ) : catalog.isError ? (
        <section className={card}>
          <p role='alert'>Model Lab is unavailable.</p>
          <button className={control} onClick={() => void catalog.refetch()}>
            Retry
          </button>
        </section>
      ) : selectedCapability ? (
        <>
          <label className='flex flex-col gap-2'>
            Capability
            <select
              className={`${control} w-full min-w-0 max-w-full truncate`}
              value={selectedCapability.capability_definition_id}
              disabled={blocked}
              onChange={(event) => setSelected(event.target.value)}
            >
              {catalog.data?.map((item) => (
                <option key={item.capability_definition_id} value={item.capability_definition_id}>
                  {item.name} ({item.key}) v{item.version}
                </option>
              ))}
            </select>
          </label>
        </>
      ) : catalog.data?.length === 0 ? (
        <p>No capabilities available.</p>
      ) : null}
      {selected && (
        <CapabilityLab
          key={selected}
          {...{ userId, sessionId }}
          capabilityDefinitionId={selected}
          catalogReady={Boolean(selectedCapability)}
          onBlocked={setBlocked}
        />
      )}
    </main>
  )
}

interface RouteDraft {
  routeIdentity: string
  ids: string[]
  enable: boolean
  rollback: string
}

function CapabilityLab({
  userId,
  sessionId,
  capabilityDefinitionId,
  catalogReady,
  onBlocked,
}: {
  userId: string
  sessionId: string
  capabilityDefinitionId: string
  catalogReady: boolean
  onBlocked: (value: boolean) => void
}) {
  const query = useFlowModelLabSnapshot({ userId, sessionId, capabilityDefinitionId })
  const mutation = useFlowModelLabMutation()
  const [needsCheck, setNeedsCheck] = useState(false)
  const [notice, setNotice] = useState('')
  const [draft, setDraft] = useState<RouteDraft | null>(null)
  const locked = useRef(false)
  const snapshot = catalogReady ? query.data : undefined
  // Keep only local edits while fresh server evidence is concealed.
  if (snapshot) {
    const routeIdentity = JSON.stringify([
      snapshot.explicit_route?.route_version_id,
      snapshot.effective_route?.route_version_id,
    ])
    if (!draft || draft.routeIdentity !== routeIdentity) {
      const currentIds = snapshot.explicit_route?.candidate_profile_ids ?? []
      setDraft({
        routeIdentity,
        ids: [...currentIds, '', '', ''].slice(0, 3),
        enable: false,
        rollback: '',
      })
    } else {
      const ids = draft.ids.map((id) =>
        snapshot.profiles.some((profile) => profile.profile_id === id && profile.compatible)
          ? id
          : ''
      )
      const rollback =
        snapshot.explicit_route &&
        draft.rollback !== snapshot.explicit_route.route_version_id &&
        snapshot.history.some((version) => version.route_version_id === draft.rollback)
          ? draft.rollback
          : ''
      if (ids.some((id, index) => id !== draft.ids[index]) || rollback !== draft.rollback) {
        setDraft({ ...draft, ids, rollback })
      }
    }
  }
  async function checkStatus() {
    setNotice('')
    const checked = await query.refetch()
    if (!checked.isError) {
      setNeedsCheck(false)
      onBlocked(false)
    }
  }
  async function change(input: Parameters<typeof mutation.mutateAsync>[0]) {
    if (
      locked.current ||
      needsCheck ||
      !catalogReady ||
      !query.data ||
      query.isFetching ||
      query.isError
    )
      return
    if (
      !window.confirm(
        input.kind === 'save'
          ? 'Save this global system route?'
          : 'Restore this version as a new global system route version?'
      )
    )
      return
    locked.current = true
    onBlocked(true)
    setNotice('')
    try {
      await mutation.mutateAsync(input)
      setNeedsCheck(true)
      const checked = await query.refetch()
      if (!checked.isError) {
        setNeedsCheck(false)
        onBlocked(false)
        setNotice('Global route updated.')
      }
    } catch {
      setNeedsCheck(true)
      setNotice('The change could not be confirmed. Check status before another change.')
      // Re-read authoritative state without retrying the mutation. Keep the explicit
      // status check requirement until the operator acknowledges the refreshed state.
      await query.refetch()
    } finally {
      locked.current = false
    }
  }
  if (!catalogReady) return null
  return (
    <div className='flex flex-col gap-4'>
      {notice && <p role='status'>{notice}</p>}
      {needsCheck && (
        <button
          className={control}
          disabled={mutation.isPending || query.isFetching}
          onClick={() => void checkStatus()}
        >
          Check status
        </button>
      )}
      {query.isFetching ? (
        <p role='status'>Loading route…</p>
      ) : query.isError || !query.data ? (
        <section className={card}>
          <p role='alert'>Route is unavailable.</p>
          <button className={control} onClick={() => void checkStatus()}>
            Retry
          </button>
        </section>
      ) : snapshot && draft ? (
        <RouteEditor
          snapshot={snapshot}
          draft={draft}
          onDraftChange={setDraft}
          disabled={mutation.isPending || needsCheck}
          onSave={(candidateProfileIds, enableSelectedForProduction) =>
            void change({
              kind: 'save',
              body: { capabilityDefinitionId, candidateProfileIds, enableSelectedForProduction },
            })
          }
          onRollback={(sourceVersionId) =>
            void change({ kind: 'rollback', body: { capabilityDefinitionId, sourceVersionId } })
          }
        />
      ) : null}
    </div>
  )
}

function RouteEditor({
  snapshot,
  draft,
  onDraftChange,
  disabled,
  onSave,
  onRollback,
}: {
  snapshot: FlowModelLabSnapshot
  draft: RouteDraft
  onDraftChange: (draft: RouteDraft) => void
  disabled: boolean
  onSave: (candidateProfileIds: string[], enableSelectedForProduction: boolean) => void
  onRollback: (sourceVersionId: string) => void
}) {
  const { ids, enable, rollback } = draft
  const profileFor = (id: string) => snapshot.profiles.find((profile) => profile.profile_id === id)
  const populated = ids.filter(Boolean)
  const contiguous = ids.join('|').replace(/\|+$/, '').split('|').every(Boolean)
  const valid =
    populated.length >= 1 &&
    contiguous &&
    ids.every((id) => {
      if (!id) return true
      const profile = profileFor(id)
      return Boolean(profile?.compatible && (profile.production_eligible || enable))
    }) &&
    new Set(populated).size === populated.length
  const policy = snapshot.capability.attempt_policy
  return (
    <div className='grid gap-4 lg:grid-cols-2'>
      <section className={card}>
        <h2 className='font-semibold text-[var(--text-primary)]'>Effective route</h2>
        {snapshot.effective_route ? (
          <>
            <p>
              {snapshot.explicit_route
                ? 'Explicit system capability route'
                : 'Inherited system route'}{' '}
              — version {snapshot.effective_route.version}
            </p>
            <ol className='mt-2 list-decimal pl-6'>
              {snapshot.effective_route.candidate_profile_ids.map((id, index) => (
                <li key={`${index}:${id}`}>{profileFor(id)?.display_name ?? id}</li>
              ))}
            </ol>
          </>
        ) : (
          <p>No effective route.</p>
        )}
        <p className='mt-3 text-[var(--text-muted)] text-sm'>
          {policy
            ? `Attempt cap: ${policy.max_total_attempts}; semantic repairs: ${policy.semantic_repair_limit}; timeout: ${policy.timeout_seconds}s; lease: ${policy.attempt_lease_seconds}s.`
            : 'Effective attempt policy is not available from this receiver.'}{' '}
          Configured candidates do not guarantee fallback attempts.
        </p>
      </section>
      <section className={card}>
        <h2 className='font-semibold text-[var(--text-primary)]'>
          Configure one to three ordered candidates
        </h2>
        <fieldset disabled={disabled} className='mt-3 flex flex-col gap-3'>
          {['Primary', 'Fallback 1', 'Fallback 2'].map((label, index) => (
            <label key={label} className='flex flex-col gap-1'>
              {label}
              <select
                className={`${control} w-full min-w-0 max-w-full truncate`}
                value={ids[index] ?? ''}
                disabled={index > 0 && !ids[index - 1]}
                onChange={(event) => {
                  const nextIds = [...ids]
                  nextIds[index] = event.target.value
                  if (!event.target.value) nextIds.fill('', index + 1)
                  onDraftChange({ ...draft, ids: nextIds })
                }}
              >
                <option value=''>Select profile</option>
                {snapshot.profiles.map((profile) => (
                  <option
                    key={profile.profile_id}
                    value={profile.profile_id}
                    disabled={
                      !profile.compatible ||
                      (!profile.production_eligible && !enable) ||
                      ids.some((id, i) => i !== index && id === profile.profile_id)
                    }
                  >
                    {profile.display_name} ({profile.provider}/{profile.model}) —{' '}
                    {profile.evidence_badge}
                    {profile.production_eligible ? '' : ', not production eligible'}
                    {profile.compatible ? '' : ', incompatible'}
                  </option>
                ))}
              </select>
            </label>
          ))}
          <label className='flex items-center gap-2 text-sm'>
            <input
              type='checkbox'
              checked={enable}
              onChange={(event) => onDraftChange({ ...draft, enable: event.target.checked })}
            />
            Enable selected profiles for production globally
          </label>
          <button
            type='button'
            className={control}
            disabled={!valid || disabled}
            onClick={() => onSave(populated, enable)}
          >
            Save global route
          </button>
        </fieldset>
      </section>
      <section className={card}>
        <h2 className='font-semibold text-[var(--text-primary)]'>Immutable explicit history</h2>
        {!snapshot.explicit_route || snapshot.history.length === 0 ? (
          <p>No explicit version history. Inherited routes cannot be rolled back here.</p>
        ) : (
          <>
            <ul className='mt-3 flex flex-col gap-2 text-sm'>
              {snapshot.history.map((version) => (
                <li
                  key={version.route_version_id}
                  className='break-all rounded-md border border-[var(--border)] p-2'
                >
                  <label className='flex items-start gap-2'>
                    <input
                      type='radio'
                      name='rollback-version'
                      checked={rollback === version.route_version_id}
                      disabled={
                        disabled ||
                        version.route_version_id === snapshot.explicit_route?.route_version_id
                      }
                      onChange={() =>
                        onDraftChange({ ...draft, rollback: version.route_version_id })
                      }
                    />
                    <span>
                      v{version.version} — {version.published_at}
                      <br />
                      {version.route_version_id}
                      <br />
                      {version.candidate_profile_ids.join(' → ')}
                    </span>
                  </label>
                </li>
              ))}
            </ul>
            <button
              className={`${control} mt-3`}
              disabled={
                disabled || !rollback || rollback === snapshot.explicit_route.route_version_id
              }
              onClick={() => onRollback(rollback)}
            >
              Restore selected version
            </button>
          </>
        )}
      </section>
      <section className={card}>
        <h2 className='font-semibold text-[var(--text-primary)]'>Profile evidence</h2>
        <p className='text-[var(--text-muted)] text-sm'>
          Recorded operational evidence is not semantic quality or live provider health.
        </p>
        <ul className='mt-3 flex flex-col gap-2 text-sm'>
          {snapshot.profiles.map((profile) => (
            <li className='break-all' key={profile.profile_id}>
              {profile.display_name} — {profile.profile_key} v{profile.profile_version} —{' '}
              {profile.evidence_badge}; discovery: {profile.provider_state}; {profile.billing_mode};{' '}
              {profile.compatible ? 'compatible' : 'incompatible'};{' '}
              {profile.production_eligible ? 'production eligible' : 'not production eligible'}
            </li>
          ))}
        </ul>
      </section>
    </div>
  )
}
