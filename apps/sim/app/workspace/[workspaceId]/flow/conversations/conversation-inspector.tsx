'use client'

import { useState } from 'react'
import { useQueryStates } from 'nuqs'
import { isApiClientError } from '@/lib/api/client/errors'
import { useSession } from '@/lib/auth/client'
import type {
  FlowConversationDetail,
  FlowConversationTurns,
  FlowDialogueCursor,
  FlowTurnCursor,
} from '@/lib/flow/contracts'
import {
  conversationInspectorParsers,
  conversationInspectorUrlKeys,
} from '@/app/workspace/[workspaceId]/flow/conversations/search-params'
import {
  useFlowConversationDetail,
  useFlowConversationList,
  useFlowConversationTurns,
} from '@/hooks/queries/flow-conversations'

type DialogueEvidence = FlowConversationDetail['dialogue']
type TurnEvidence = FlowConversationTurns['items'][number]

interface ConversationInspectorProps {
  workspaceId: string
}

interface ScopedInspectorProps {
  workspaceId: string
  userId: string
}

interface ConversationListProps extends ScopedInspectorProps {
  selectedDialogueId: string | null
  onSelect: (dialogueId: string) => void
}

interface ConversationDetailProps extends ScopedInspectorProps {
  dialogueId: string | null
}

interface EvidenceFieldProps {
  label: string
  value: string | number
  mono?: boolean
}

const boundaryLabels = {
  wait_user: 'Waiting for user',
  idle: 'Idle',
  external_wait: 'Waiting externally',
} as const

const publicationStatusLabels = {
  active: 'Active',
  retired: 'Retired',
} as const

function evidenceUnavailableMessage(error: unknown): string {
  if (isApiClientError(error) && error.status === 409) {
    return 'This workspace requires manual Flow reconciliation.'
  }
  if (
    isApiClientError(error) &&
    (error.status === 401 || error.status === 403 || error.status === 404)
  ) {
    return 'Conversation evidence is unavailable.'
  }
  return 'Flow conversation evidence is temporarily unavailable.'
}

function EvidenceField({ label, value, mono = false }: EvidenceFieldProps) {
  return (
    <div className='min-w-0'>
      <dt className='text-[var(--text-muted)] text-caption'>{label}</dt>
      <dd
        className={
          mono
            ? 'mt-1 break-all font-mono text-[var(--text-body)] text-small'
            : 'mt-1 break-words text-[var(--text-body)] text-small'
        }
      >
        {value}
      </dd>
    </div>
  )
}

function StateCard({
  message,
  actionLabel,
  onAction,
  busy = false,
}: {
  message: string
  actionLabel?: string
  onAction?: () => void
  busy?: boolean
}) {
  return (
    <div className='rounded-lg border border-[var(--border)] bg-[var(--surface-1)] p-4'>
      <p className='text-[var(--text-muted)] text-sm'>{message}</p>
      {actionLabel && onAction && (
        <button
          type='button'
          className='mt-3 rounded-md border border-[var(--border)] px-3 py-2 text-[var(--text-body)] text-small transition-colors hover:bg-[var(--surface-active)] disabled:opacity-50'
          disabled={busy}
          onClick={onAction}
        >
          {busy ? 'Retrying…' : actionLabel}
        </button>
      )}
    </div>
  )
}

function ConversationList({
  workspaceId,
  userId,
  selectedDialogueId,
  onSelect,
}: ConversationListProps) {
  const [before, setBefore] = useState<FlowDialogueCursor | null>(null)
  const [history, setHistory] = useState<(FlowDialogueCursor | null)[]>([])
  const query = useFlowConversationList({ workspaceId, userId, before })

  const refresh = () => {
    setHistory([])
    if (before) {
      setBefore(null)
      return
    }
    void query.refetch()
  }

  if (query.isPending || query.isFetching) {
    return <StateCard message='Loading conversations…' />
  }

  if (query.isError) {
    return (
      <StateCard
        message={evidenceUnavailableMessage(query.error)}
        actionLabel='Retry'
        onAction={refresh}
        busy={query.isFetching}
      />
    )
  }

  const data = query.data
  if (!data) return <StateCard message='Conversation evidence is unavailable.' />
  if (data.status === 'unconfigured') {
    return <StateCard message='Flow is not configured for this workspace.' />
  }
  if (data.items.length === 0) {
    return (
      <div className='flex flex-col gap-3'>
        <StateCard message='No conversations available.' />
        {history.length > 0 && (
          <button
            type='button'
            className='self-start rounded-md border border-[var(--border)] px-3 py-2 text-small transition-colors hover:bg-[var(--surface-active)]'
            onClick={() => {
              const previous = history.at(-1) ?? null
              setHistory((entries) => entries.slice(0, -1))
              setBefore(previous)
            }}
          >
            Previous page
          </button>
        )}
      </div>
    )
  }

  return (
    <section aria-label='Conversations' className='flex h-full min-h-0 flex-col gap-3'>
      <div className='flex items-center justify-between gap-3'>
        <div>
          <h2 className='text-[var(--text-body)] text-md'>Conversations</h2>
          <p className='mt-0.5 text-[var(--text-muted)] text-caption'>
            Immutable structural evidence, newest first.
          </p>
        </div>
        <button
          type='button'
          className='rounded-md border border-[var(--border)] px-3 py-2 text-small transition-colors hover:bg-[var(--surface-active)]'
          onClick={refresh}
        >
          Refresh
        </button>
      </div>

      <ol className='flex min-h-0 flex-col gap-2 lg:flex-1 lg:overflow-y-auto lg:pr-1'>
        {data.items.map((item) => {
          const selected = item.dialogueId === selectedDialogueId
          return (
            <li key={item.dialogueId}>
              <button
                type='button'
                aria-current={selected ? 'true' : undefined}
                className={
                  selected
                    ? 'w-full rounded-lg border border-[var(--border)] bg-[var(--surface-active)] p-3 text-left'
                    : 'w-full rounded-lg border border-[var(--border)] bg-[var(--surface-1)] p-3 text-left transition-colors hover:bg-[var(--surface-active)]'
                }
                onClick={() => onSelect(item.dialogueId)}
              >
                <span className='block break-all font-mono text-[var(--text-body)] text-caption'>
                  {item.dialogueId}
                </span>
                <span className='mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[var(--text-muted)] text-caption'>
                  <span>{publicationStatusLabels[item.publicationStatus]}</span>
                  <span>{boundaryLabels[item.boundary]}</span>
                  <time dateTime={item.updatedAt}>{item.updatedAt}</time>
                </span>
              </button>
            </li>
          )
        })}
      </ol>

      <nav aria-label='Conversation pages' className='flex items-center justify-between gap-2'>
        <button
          type='button'
          className='rounded-md border border-[var(--border)] px-3 py-2 text-small transition-colors hover:bg-[var(--surface-active)] disabled:opacity-50'
          disabled={history.length === 0}
          onClick={() => {
            const previous = history.at(-1) ?? null
            setHistory((entries) => entries.slice(0, -1))
            setBefore(previous)
          }}
        >
          Previous page
        </button>
        <button
          type='button'
          className='rounded-md border border-[var(--border)] px-3 py-2 text-small transition-colors hover:bg-[var(--surface-active)] disabled:opacity-50'
          disabled={!data.nextBefore}
          onClick={() => {
            if (!data.nextBefore) return
            setHistory((entries) => [...entries, before])
            setBefore(data.nextBefore)
          }}
        >
          Next page
        </button>
      </nav>
    </section>
  )
}

function DialogueEvidence({ dialogue }: { dialogue: DialogueEvidence }) {
  return (
    <dl className='grid gap-4 sm:grid-cols-2'>
      <EvidenceField label='Dialogue ID' value={dialogue.dialogueId} mono />
      <EvidenceField label='Publication ID' value={dialogue.publicationId} mono />
      <EvidenceField label='Workflow ID' value={dialogue.workflowId} mono />
      <EvidenceField label='Publication version' value={dialogue.publicationVersion} />
      <EvidenceField
        label='Publication status'
        value={publicationStatusLabels[dialogue.publicationStatus]}
      />
      <EvidenceField label='Application ID' value={dialogue.applicationId} mono />
      <EvidenceField label='Package version' value={dialogue.packageVersion} />
      <EvidenceField label='Model route version ID' value={dialogue.modelRouteVersionId} mono />
      <EvidenceField label='Model capability version' value={dialogue.modelCapabilityVersion} />
      <EvidenceField label='Runtime version' value={dialogue.runtimeVersion} />
      <EvidenceField label='Schema version' value={dialogue.schemaVersion} />
      <EvidenceField label='Boundary' value={boundaryLabels[dialogue.boundary]} />
      <EvidenceField label='State revision' value={dialogue.stateRevision} mono />
      <EvidenceField label='Created at' value={dialogue.createdAt} mono />
      <EvidenceField label='Updated at' value={dialogue.updatedAt} mono />
      <div className='sm:col-span-2'>
        <EvidenceField
          label='Application contract hash'
          value={dialogue.applicationContractHash}
          mono
        />
      </div>
      <div className='sm:col-span-2'>
        <EvidenceField label='Corpus semantic hash' value={dialogue.corpusSemanticHash} mono />
      </div>
    </dl>
  )
}

function TurnCard({ turn }: { turn: TurnEvidence }) {
  return (
    <li className='rounded-lg border border-[var(--border)] bg-[var(--surface-1)] p-3'>
      <div className='flex flex-wrap items-center justify-between gap-2'>
        <span className='text-[var(--text-body)] text-small'>{boundaryLabels[turn.boundary]}</span>
        <time className='font-mono text-[var(--text-muted)] text-caption' dateTime={turn.createdAt}>
          {turn.createdAt}
        </time>
      </div>
      <dl className='mt-3 grid gap-3 sm:grid-cols-2'>
        <EvidenceField label='Turn ID' value={turn.turnId} mono />
        <EvidenceField label='Trace ID' value={turn.traceId} mono />
        <EvidenceField label='Publication ID' value={turn.publicationId} mono />
        <EvidenceField label='Revision before' value={turn.stateRevisionBefore} mono />
        <EvidenceField label='Revision after' value={turn.stateRevisionAfter} mono />
      </dl>
      <section className='mt-4 border-[var(--border)] border-t pt-3'>
        <h4 className='font-medium text-[var(--text-body)] text-small'>Model execution evidence</h4>
        {!turn.modelEvidence ? (
          <p className='mt-2 text-[var(--text-muted)] text-caption'>
            Unavailable for legacy or unmatched execution records.
          </p>
        ) : (
          <>
            <dl className='mt-3 grid gap-3 sm:grid-cols-2'>
              <EvidenceField label='Execution ID' value={turn.modelEvidence.executionId} mono />
              <EvidenceField label='Execution status' value={turn.modelEvidence.status} />
              <EvidenceField
                label='Native execution ID (attested)'
                value={turn.modelEvidence.nativeExecutionIdAttested ?? 'Unavailable'}
                mono
              />
              <EvidenceField
                label='Persisted attempt count'
                value={turn.modelEvidence.attemptCount}
              />
            </dl>
            {turn.modelEvidence.attempts.length === 0 ? (
              <p className='mt-3 text-[var(--text-muted)] text-caption'>
                No persisted attempts are available for this execution.
              </p>
            ) : (
              <ol className='mt-3 grid gap-2 sm:grid-cols-2'>
                {turn.modelEvidence.attempts.map((attempt) => (
                  <li
                    key={attempt.attemptIndex}
                    className='rounded-md border border-[var(--border)] p-3'
                  >
                    <h5 className='font-medium text-[var(--text-body)] text-caption'>
                      Attempt {attempt.attemptIndex}: {attempt.status}
                    </h5>
                    <dl className='mt-2 grid gap-2'>
                      <EvidenceField label='Provider' value={attempt.provider} />
                      <EvidenceField label='Model' value={attempt.model} />
                      <EvidenceField
                        label='Reported cost'
                        value={attempt.reportedCost ?? 'Unknown'}
                      />
                      <EvidenceField
                        label='Estimated cost'
                        value={attempt.estimatedCost ?? 'Unknown'}
                      />
                      <EvidenceField
                        label='Estimate basis'
                        value={attempt.estimatedCostBasis ?? 'Unknown'}
                      />
                    </dl>
                  </li>
                ))}
              </ol>
            )}
          </>
        )}
      </section>
    </li>
  )
}

function TurnTimeline({
  workspaceId,
  userId,
  dialogueId,
  detailReady,
}: ScopedInspectorProps & { dialogueId: string; detailReady: boolean }) {
  const [after, setAfter] = useState<FlowTurnCursor | null>(null)
  const [history, setHistory] = useState<(FlowTurnCursor | null)[]>([])
  const query = useFlowConversationTurns({
    workspaceId,
    userId,
    dialogueId,
    detailReady,
    after,
  })

  const refresh = () => {
    setHistory([])
    if (after) {
      setAfter(null)
      return
    }
    void query.refetch()
  }

  if (query.isPending || query.isFetching) {
    return <StateCard message='Loading turn timeline…' />
  }
  if (query.isError) {
    return (
      <StateCard
        message={evidenceUnavailableMessage(query.error)}
        actionLabel='Retry turns'
        onAction={refresh}
        busy={query.isFetching}
      />
    )
  }

  const data = query.data
  if (!data) return <StateCard message='Turn evidence is unavailable.' />

  return (
    <section aria-label='Turn timeline' className='mt-6'>
      <div className='flex items-center justify-between gap-3'>
        <div>
          <h3 className='text-[var(--text-body)] text-md'>Turn timeline</h3>
          <p className='mt-0.5 text-[var(--text-muted)] text-caption'>
            Structural boundaries in recorded order.
          </p>
        </div>
        <button
          type='button'
          className='rounded-md border border-[var(--border)] px-3 py-2 text-small transition-colors hover:bg-[var(--surface-active)]'
          onClick={refresh}
        >
          Refresh turns
        </button>
      </div>

      {data.items.length === 0 ? (
        <div className='mt-3'>
          <StateCard message='No turns recorded for this conversation.' />
        </div>
      ) : (
        <ol className='mt-3 flex flex-col gap-2'>
          {data.items.map((turn) => (
            <TurnCard key={turn.turnId} turn={turn} />
          ))}
        </ol>
      )}

      <nav aria-label='Turn pages' className='mt-3 flex items-center justify-between gap-2'>
        <button
          type='button'
          className='rounded-md border border-[var(--border)] px-3 py-2 text-small transition-colors hover:bg-[var(--surface-active)] disabled:opacity-50'
          disabled={history.length === 0}
          onClick={() => {
            const previous = history.at(-1) ?? null
            setHistory((entries) => entries.slice(0, -1))
            setAfter(previous)
          }}
        >
          Previous turns
        </button>
        <button
          type='button'
          className='rounded-md border border-[var(--border)] px-3 py-2 text-small transition-colors hover:bg-[var(--surface-active)] disabled:opacity-50'
          disabled={!data.nextAfter}
          onClick={() => {
            if (!data.nextAfter) return
            setHistory((entries) => [...entries, after])
            setAfter(data.nextAfter)
          }}
        >
          Next turns
        </button>
      </nav>
    </section>
  )
}

function ConversationDetail({ workspaceId, userId, dialogueId }: ConversationDetailProps) {
  const detail = useFlowConversationDetail({ workspaceId, userId, dialogueId })

  if (!dialogueId) {
    return <StateCard message='Select a conversation to inspect its immutable evidence.' />
  }
  if (detail.isPending || detail.isFetching) {
    return <StateCard message='Loading conversation evidence…' />
  }
  if (detail.isError) {
    return (
      <StateCard
        message={evidenceUnavailableMessage(detail.error)}
        actionLabel='Retry'
        onAction={() => void detail.refetch()}
        busy={detail.isFetching}
      />
    )
  }

  const data = detail.data
  if (!data || data.dialogue.dialogueId !== dialogueId) {
    return <StateCard message='Conversation evidence is unavailable.' />
  }

  return (
    <article className='rounded-xl border border-[var(--border)] bg-[var(--surface-1)] p-4 sm:p-5'>
      <div className='flex flex-wrap items-start justify-between gap-3'>
        <div>
          <h2 className='text-[var(--text-body)] text-lg'>Conversation evidence</h2>
          <p className='mt-1 text-[var(--text-muted)] text-caption'>
            Exact stored identifiers, revisions, and UTC timestamps.
          </p>
        </div>
        <button
          type='button'
          className='rounded-md border border-[var(--border)] px-3 py-2 text-small transition-colors hover:bg-[var(--surface-active)]'
          onClick={() => void detail.refetch()}
        >
          Refresh detail
        </button>
      </div>
      <div className='mt-5'>
        <DialogueEvidence dialogue={data.dialogue} />
      </div>
      <TurnTimeline
        key={dialogueId}
        workspaceId={workspaceId}
        userId={userId}
        dialogueId={dialogueId}
        detailReady
      />
    </article>
  )
}

function ScopedInspector({ workspaceId, userId }: ScopedInspectorProps) {
  const [{ dialogue }, setParams] = useQueryStates(
    conversationInspectorParsers,
    conversationInspectorUrlKeys
  )

  return (
    <main className='mx-auto flex size-full max-w-[1400px] flex-col overflow-y-auto p-4 sm:p-6 lg:overflow-hidden'>
      <header className='shrink-0'>
        <h1 className='text-2xl text-[var(--text-body)]'>Conversation Inspector</h1>
        <p className='mt-1 text-[var(--text-muted)] text-sm'>
          Inspect immutable Flow conversation and turn evidence for this workspace.
        </p>
      </header>

      <div
        data-layout='conversation-inspector'
        className='mt-5 grid min-h-0 flex-1 gap-4 lg:grid-cols-[minmax(280px,0.8fr)_minmax(0,1.2fr)]'
      >
        <div className='min-h-0'>
          <ConversationList
            key={dialogue ?? 'no-selection'}
            workspaceId={workspaceId}
            userId={userId}
            selectedDialogueId={dialogue}
            onSelect={(dialogueId) => void setParams({ dialogue: dialogueId })}
          />
        </div>
        <div className='min-h-0 lg:overflow-y-auto'>
          <ConversationDetail
            key={dialogue ?? 'no-selection'}
            workspaceId={workspaceId}
            userId={userId}
            dialogueId={dialogue}
          />
        </div>
      </div>
    </main>
  )
}

export function ConversationInspector({ workspaceId }: ConversationInspectorProps) {
  const { data: session } = useSession()
  const userId = session?.user?.id
  if (!userId) return null

  return (
    <ScopedInspector key={`${workspaceId}:${userId}`} workspaceId={workspaceId} userId={userId} />
  )
}
