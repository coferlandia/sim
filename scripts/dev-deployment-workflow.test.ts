import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import { describe, expect, it } from 'vitest'

const ci = readFileSync(new URL('../.github/workflows/ci.yml', import.meta.url), 'utf8')
const desktopRelease = readFileSync(
  new URL('../.github/workflows/desktop-release.yml', import.meta.url),
  'utf8'
)
const docs = readFileSync(new URL('../.github/workflows/docs.yml', import.meta.url), 'utf8')
const migrate = readFileSync(new URL('../.github/workflows/migrate.yml', import.meta.url), 'utf8')
const publishCli = readFileSync(
  new URL('../.github/workflows/publish-sim-cli.yml', import.meta.url),
  'utf8'
)
const publishSetup = readFileSync(
  new URL('../.github/workflows/publish-sim-setup.yml', import.meta.url),
  'utf8'
)
const tasks = readFileSync(new URL('../.github/workflows/trigger-dev.yml', import.meta.url), 'utf8')
const diskGc = readFileSync(new URL('../.github/workflows/disk-gc.yml', import.meta.url), 'utf8')
const docsNegotiation = readFileSync(
  new URL('../.github/workflows/docs-negotiation.yml', import.meta.url),
  'utf8'
)
const helm = readFileSync(new URL('../.github/workflows/helm.yml', import.meta.url), 'utf8')

type EligibilityOptions = {
  branch?: string
  eventName?: string
  repository?: string
  inputs?: Record<string, unknown>
  results?: Record<string, string>
  outputs?: Record<string, Record<string, string>>
  cancelled?: boolean
  success?: boolean
}

/** Evaluate the checked-in job condition for concrete GitHub job outcomes and repositories. */
function eligible(
  workflow: string,
  job: string,
  {
    branch = 'main',
    eventName = 'push',
    repository = 'simstudioai/sim',
    inputs = {},
    results = {},
    outputs = {},
    cancelled = false,
    success,
  }: EligibilityOptions = {}
) {
  const body = workflow.split(`\n  ${job}:\n`)[1]?.split(/^ {2}[\w-]+:/m)[0]
  if (!body) throw new Error(`Missing job: ${job}`)

  const multiline = body.match(/ {4}if: >-\n((?: {6}.*\n)+)/)?.[1]
  const inline = body.match(/^ {4}if:\s*(.+)$/m)?.[1]
  let expression = multiline?.replace(/^ {6}/gm, '').trim() ?? inline?.trim() ?? 'true'
  expression = expression.replace(/^\$\{\{\s*/, '').replace(/\s*\}\}$/, '')

  const defaultNeeds = {
    'push-checks': { result: 'success', outputs: {} },
    migrate: { result: 'success', outputs: {} },
    'image-amd64': { result: 'success', outputs: {} },
    'migrate-dev': { result: 'success', outputs: {} },
    'image-dev': { result: 'success', outputs: {} },
    'trigger-upload': { result: 'success', outputs: {} },
    promote: { result: 'success', outputs: { promoted: 'true' } },
    'trigger-promote': { result: 'success', outputs: { cutover: 'success' } },
    'image-arm64': { result: 'success', outputs: {} },
    version: { result: 'success', outputs: { is_release: 'true', version: 'v0.9.71' } },
    ghcr: { result: 'success', outputs: {} },
    'attest-subjects': { result: 'success', outputs: { count: '1' } },
    attest: { result: 'success', outputs: {} },
    'docs-changes': { result: 'success', outputs: { docs_changed: 'true' } },
    release: { result: 'success', outputs: {} },
    'desktop-signing': { result: 'success', outputs: { configured: 'true' } },
    'desktop-changes': { result: 'success', outputs: { changed: 'true' } },
  }
  const needs = Object.fromEntries(
    Object.entries(defaultNeeds).map(([name, value]) => [
      name,
      {
        ...value,
        result: results[name] ?? value.result,
        outputs: { ...value.outputs, ...(outputs[name] ?? {}) },
      },
    ])
  )
  for (const [name, result] of Object.entries(results)) {
    if (!needs[name]) needs[name] = { result, outputs: outputs[name] ?? {} }
  }

  const inlineNeeds = body.match(/^ {4}needs:\s*\[([^\]]+)\]/m)?.[1]
  const scalarNeed = body.match(/^ {4}needs:\s*([\w-]+)\s*$/m)?.[1]
  const requiredNeeds =
    inlineNeeds
      ?.split(',')
      .map((name) => name.trim())
      .filter(Boolean) ?? (scalarNeed ? [scalarNeed] : [])
  const implicitSuccess = requiredNeeds.every(
    (name) => (needs[name]?.result ?? 'success') === 'success'
  )
  if (!/\b(?:always|cancelled|failure|success)\s*\(/.test(expression)) {
    expression = `success() && (${expression})`
  }

  const effectiveSuccess = success ?? implicitSuccess
  return runInNewContext(expression.replace(/needs\.([\w-]+)/g, 'needs["$1"]'), {
    github: {
      event_name: eventName,
      ref: `refs/heads/${branch}`,
      repository,
    },
    inputs,
    needs,
    cancelled: () => cancelled,
    success: () => effectiveSuccess,
    failure: () => !cancelled && !effectiveSuccess,
    always: () => true,
  })
}

const promotion = tasks.split('      - name: Promote current dev preview')[1]
const shell = promotion?.match(/ {8}run: \|\n((?: {10}.*\n)+)/)?.[1]
if (!shell) throw new Error('Missing dev task promotion step')
const script = shell.replace(/^ {10}/gm, '')

/** Run the real promotion shell with fake GitHub and Trigger commands. */
function promote(env: Record<string, string> = {}) {
  return spawnSync(
    'bash',
    [
      '-e',
      '-c',
      `gh() { printf '%s\\n' "$HEAD_SHA"; return "$GH_EXIT"; }
bunx() { printf 'PROMOTE %s\\n' "$*"; return "$TRIGGER_EXIT"; }
${script}`,
    ],
    {
      encoding: 'utf8',
      env: {
        PATH: process.env.PATH,
        GITHUB_REPOSITORY: 'example/sim',
        GITHUB_SHA: 'current',
        HEAD_SHA: 'current',
        VERSION: '20260922.1',
        GH_EXIT: '0',
        TRIGGER_EXIT: '0',
        ...env,
      },
    }
  )
}

describe('fork publication and deployment isolation', () => {
  const canonical = 'simstudioai/sim'
  const fork = 'coferlandia/sim'
  const effectfulCiJobs = [
    ['migrate', 'main'],
    ['migrate-dev', 'dev'],
    ['image-dev', 'dev'],
    ['trigger-upload', 'main'],
    ['image-amd64', 'main'],
    ['promote', 'main'],
    ['trigger-promote', 'main'],
    ['landing-seo-live', 'main'],
    ['indexnow', 'main'],
    ['image-arm64', 'main'],
    ['ghcr', 'main'],
    ['attest', 'main'],
    ['docs', 'main'],
    ['release', 'main'],
    ['desktop-release', 'main'],
    ['prerelease-create', 'main'],
    ['prerelease-build', 'main'],
    ['prerelease-publish', 'main'],
    ['prerelease-prune', 'main'],
  ] as const

  it.each(effectfulCiJobs)('blocks ci job %s in a fork', (job, branch) => {
    expect(eligible(ci, job, { branch, repository: fork })).toBe(false)
  })

  it.each(effectfulCiJobs)(
    'keeps ci job %s eligible in the canonical repository',
    (job, branch) => {
      expect(eligible(ci, job, { branch, repository: canonical })).toBe(true)
    }
  )

  it('models implicit success and configurable dependency outputs', () => {
    expect(
      eligible(ci, 'prerelease-build', {
        repository: canonical,
        results: { 'prerelease-create': 'failure' },
      })
    ).toBe(false)
    expect(
      eligible(ci, 'prerelease-build', {
        repository: canonical,
        results: { 'prerelease-create': 'success', 'desktop-signing': 'success' },
      })
    ).toBe(true)
    expect(
      eligible(ci, 'desktop-signing', {
        repository: canonical,
        outputs: {
          version: { is_release: 'false' },
          'desktop-changes': { changed: 'false' },
        },
      })
    ).toBe(false)
    expect(
      eligible(ci, 'desktop-signing', {
        repository: canonical,
        outputs: {
          version: { is_release: 'false' },
          'desktop-changes': { changed: 'true' },
        },
      })
    ).toBe(true)
  })

  it('keeps unsigned desktop builds available in a fork but blocks signing and publication', () => {
    expect(eligible(desktopRelease, 'build', { repository: fork, inputs: { sign: false } })).toBe(
      true
    )
    expect(eligible(desktopRelease, 'build', { repository: fork, inputs: { sign: true } })).toBe(
      false
    )
    expect(
      eligible(desktopRelease, 'publish', { repository: fork, inputs: { publish: true } })
    ).toBe(false)
    expect(
      eligible(desktopRelease, 'publish', { repository: canonical, inputs: { publish: true } })
    ).toBe(true)
  })

  it('keeps local docs benchmarks available in forks but blocks production probes', () => {
    expect(
      eligible(docsNegotiation, 'benchmark', {
        eventName: 'workflow_dispatch',
        repository: fork,
        inputs: { benchmark: true, benchmark_production: false },
      })
    ).toBe(true)
    expect(
      eligible(docsNegotiation, 'benchmark', {
        eventName: 'workflow_dispatch',
        repository: fork,
        inputs: { benchmark: true, benchmark_production: true },
      })
    ).toBe(false)
    expect(
      eligible(docsNegotiation, 'benchmark', {
        eventName: 'workflow_dispatch',
        repository: canonical,
        inputs: { benchmark: true, benchmark_production: true },
      })
    ).toBe(true)
  })

  it('blocks reusable publication, migration, deployment and maintenance jobs in a fork', () => {
    const cases = [
      [migrate, 'migrate', {}],
      [publishCli, 'publish', {}],
      [publishSetup, 'publish', {}],
      [tasks, 'deploy', {}],
      [diskGc, 'gc', {}],
      [
        docs,
        'embeddings',
        { eventName: 'workflow_dispatch', inputs: { publish: true }, branch: 'main' },
      ],
      [helm, 'release-version', { branch: 'main' }],
      [helm, 'publish', { branch: 'main' }],
      [helm, 'publish-http', { branch: 'main' }],
    ] as const

    for (const [workflow, job, options] of cases) {
      expect(eligible(workflow, job, { ...options, repository: fork })).toBe(false)
      expect(eligible(workflow, job, { ...options, repository: canonical })).toBe(true)
    }
  })
})

describe('dev deployment independence', () => {
  it('promotes dev images with the skipped Trigger jobs and no cutover waiter', () => {
    expect(eligible(ci, 'trigger-upload', { branch: 'dev' })).toBe(false)
    expect(eligible(ci, 'trigger-promote', { branch: 'dev' })).toBe(false)
    expect(
      eligible(ci, 'promote', { branch: 'dev', results: { 'trigger-upload': 'skipped' } })
    ).toBe(true)
  })

  it('blocks dev image promotion in a fork', () => {
    expect(
      eligible(ci, 'promote', {
        branch: 'dev',
        results: { 'trigger-upload': 'skipped' },
        repository: 'coferlandia/sim',
      })
    ).toBe(false)
  })

  it('does not roll tasks back when an older push is retried', () => {
    const result = promote({ HEAD_SHA: 'newer' })
    expect(result.status).toBe(0)
    expect(result.stdout).not.toContain('PROMOTE ')
  })

  it('fails closed if the current branch cannot be read', () => {
    const result = promote({ GH_EXIT: '42' })
    expect(result.status).toBe(42)
    expect(result.stdout).not.toContain('PROMOTE ')
  })
})
