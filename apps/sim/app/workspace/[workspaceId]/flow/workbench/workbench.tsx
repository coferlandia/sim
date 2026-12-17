'use client'

import Link from 'next/link'
import { useSession } from '@/lib/auth/client'
import { useFlowBlaWorkbench } from '@/hooks/queries/flow'

const card = 'rounded-xl border border-[var(--border)] bg-[var(--surface-1)] p-4 sm:p-6'
const button =
  'rounded-md border border-[var(--border)] px-3 py-2 text-sm text-[var(--text-primary)] transition-colors hover:bg-[var(--surface-2)] disabled:opacity-50'

export function Workbench({ workspaceId }: { workspaceId: string }) {
  const { data: session } = useSession()
  const userId = session?.user?.id
  if (!userId) return null

  return (
    <WorkbenchSession
      key={JSON.stringify([workspaceId, userId])}
      workspaceId={workspaceId}
      userId={userId}
    />
  )
}

function WorkbenchSession({
  workspaceId,
  userId,
}: {
  workspaceId: string
  userId: string
}) {
  const workbench = useFlowBlaWorkbench(workspaceId, userId)

  return (
    <main className='mx-auto flex w-full max-w-5xl flex-col gap-5 p-4 sm:p-8'>
      <header>
        <Link className='text-[var(--text-muted)] text-sm' href={`/workspace/${workspaceId}/flow`}>
          Back to Flow
        </Link>
        <h1 className='mt-2 font-semibold text-2xl text-[var(--text-primary)]'>BLA Workbench</h1>
        <p className='mt-1 text-[var(--text-muted)] text-sm'>
          Run the pinned product demo through Flow’s scripted fixture. This run has no external
          effects.
        </p>
      </header>

      <section className={card} aria-label='Scripted fixture'>
        <dl className='grid gap-4 sm:grid-cols-2'>
          <div>
            <dt className='text-[var(--text-muted)] text-xs'>Fixture</dt>
            <dd className='mt-1 font-mono text-[var(--text-primary)] text-sm'>product-demo</dd>
          </div>
          <div>
            <dt className='text-[var(--text-muted)] text-xs'>Mode</dt>
            <dd className='mt-1 text-[var(--text-primary)] text-sm'>Scripted, no effect</dd>
          </div>
        </dl>
        <button
          type='button'
          className={`${button} mt-5`}
          disabled={workbench.isPending}
          onClick={() => {
            workbench.reset()
            workbench.run()
          }}
        >
          {workbench.isPending ? 'Running scripted fixture…' : 'Run scripted fixture'}
        </button>
        {workbench.error && (
          <p className='mt-3 text-[var(--text-muted)] text-sm' role='alert'>
            The scripted Workbench run could not be completed. Retry after checking Flow status.
          </p>
        )}
      </section>

      {workbench.result && (
        <section className={card} aria-label='Workbench evidence'>
          <h2 className='font-medium text-[var(--text-primary)] text-lg'>Run evidence</h2>
          <dl className='mt-4 grid gap-4 sm:grid-cols-2'>
            <div>
              <dt className='text-[var(--text-muted)] text-xs'>Corpus semantic hash</dt>
              <dd className='mt-1 break-all font-mono text-[var(--text-primary)] text-xs'>
                {workbench.result.corpusSemanticHash}
              </dd>
            </div>
            <div>
              <dt className='text-[var(--text-muted)] text-xs'>Fixture package SHA-256</dt>
              <dd className='mt-1 break-all font-mono text-[var(--text-primary)] text-xs'>
                {workbench.result.packageSha256}
              </dd>
            </div>
            <div>
              <dt className='text-[var(--text-muted)] text-xs'>Fixture suite SHA-256</dt>
              <dd className='mt-1 break-all font-mono text-[var(--text-primary)] text-xs'>
                {workbench.result.suiteSha256}
              </dd>
            </div>
            <div>
              <dt className='text-[var(--text-muted)] text-xs'>Result</dt>
              <dd className='mt-1 text-[var(--text-primary)] text-sm'>
                {workbench.result.noEffect ? 'No effect confirmed' : 'Effect status unavailable'}
              </dd>
            </div>
          </dl>
          <h3 className='mt-6 font-medium text-[var(--text-primary)] text-sm'>Snapshots</h3>
          <ol className='mt-2 grid gap-2 sm:grid-cols-2'>
            {workbench.result.snapshots.map((snapshot, index) => (
              <li
                key={`${snapshot.boundary}-${index}`}
                className='rounded-lg border border-[var(--border)] p-3 text-sm'
              >
                <span className='font-medium text-[var(--text-primary)]'>Snapshot {index + 1}</span>
                <span className='ml-2 text-[var(--text-muted)]'>{snapshot.boundary}</span>
                <p className='mt-1 break-all font-mono text-[var(--text-muted)] text-xs'>
                  {snapshot.activeFlowId} · {snapshot.activeStepId} · {snapshot.activeStatus}
                </p>
              </li>
            ))}
          </ol>
          <h3 className='mt-6 font-medium text-[var(--text-primary)] text-sm'>Actions</h3>
          <ol className='mt-2 grid gap-2 sm:grid-cols-2'>
            {workbench.result.actions.map((action, index) => (
              <li
                key={`${action.semanticActionName}-${index}`}
                className='rounded-lg border border-[var(--border)] p-3 text-sm'
              >
                <span className='font-medium text-[var(--text-primary)]'>Action {index + 1}</span>
                <p className='mt-1 break-all font-mono text-[var(--text-muted)] text-xs'>
                  {action.semanticActionName} v{action.semanticActionVersion} ·{' '}
                  {action.executionMode} · {action.resultCode}
                </p>
              </li>
            ))}
          </ol>
        </section>
      )}
    </main>
  )
}
