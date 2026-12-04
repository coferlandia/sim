# Flow distribution architecture

Flow is a specialized distribution of Sim. Its development preserves the ability
to incorporate upstream improvements, fixes and architecture evolution with a
small, explicit and reviewable fork delta.

## Responsibilities

Sim owns generic workflow authoring and execution, workspaces, resource
authorization, credentials, integrations and native deployments. Flow adds
specialized semantic capabilities and operator experience while retaining those
native authorities. The separate Flow runtime owns BLA definitions and semantic
state, governed model execution and its domain contracts.

## Upstream-first development

1. Study the current certified Sim source and relevant native capabilities before
   designing an extension. Reuse existing architecture, APIs, use cases,
   authorization, UI components, state, testing and configuration conventions.
2. Keep Flow-owned modules cohesive and additive. Use native extension points
   wherever available; keep necessary changes to upstream files narrow and
   explicitly justified. Give every integration seam an owner and regression
   coverage.
3. Follow the native repository instructions, including area-specific rules and
   application-operation boundaries. Native authorization remains authoritative
   for Sim resources. A new Flow route or module must not bypass it.
4. Keep Flow-owned documentation, configuration, dependencies, assets and tests
   clearly identifiable. Preserve upstream licenses, notices and attribution.
   Review public distribution boundaries before adding source or examples.
5. Prefer simple implementations. Adapt to verified upstream interface changes
   during synchronization rather than adding speculative abstractions. Evaluate
   convergence when upstream supplies an equivalent capability.
6. Treat the reviewed fork-delta policy in the Flow control repository as the
   trusted change contract. Classify source changes against the exact upstream
   and fork commits; update the policy through independent review when the
   authorized surface changes. A candidate cannot authorize its own delta.
7. Preserve canonical upstream publication and deployment protections. Validate
   fork changes on the trusted private control plane; never expose privileged
   self-hosted runners to untrusted public contributions.

## Review checklist

For each change, establish:
- native capability or pattern considered, and why the extension is needed;
- exact Flow-owned files and upstream integration points;
- contracts, resource scope and authorization affected;
- native and Flow regression evidence;
- impact on future upstream synchronization and artifact identity.

Resolve critical and important findings before integration. Use the
[upstream synchronization contract](UPSTREAM_SYNC.md) for source updates.
