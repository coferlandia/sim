# Upstream synchronization contract

## Inputs and authorities

The fork remote is origin (coferlandia/sim); the upstream remote is upstream
(simstudioai/sim). Verify actual remote URLs before fetching. Use a clean,
isolated checkout and a reviewed stable upstream tag resolved to its exact
commit. Record the currently accepted Flow source pin, fork target head,
upstream target commit, official upstream CI evidence, and intended candidate.
The accepted runtime pin is distinct from the fork's latest head.

## Study and reconciliation

Fetch the fork and selected upstream refs without force. Compare the full
history from the actual merge base, not just a truncated API response:

    git merge-base origin/main UPSTREAM_SHA
    git log --left-right --cherry-mark --oneline origin/main...UPSTREAM_SHA
    git diff --name-status --no-renames MERGE_BASE origin/main
    git diff --name-status --no-renames MERGE_BASE UPSTREAM_SHA
    git merge-tree --write-tree origin/main UPSTREAM_SHA

Replace UPSTREAM_SHA and MERGE_BASE with the recorded exact commit IDs.
Review affected native contracts, each Flow-owned extension and every
conflict. Re-evaluate workflow publication, signing, migration, scheduled
maintenance and other external-effect jobs against current upstream semantics.
Preserve canonical-repository guards and safe validation; add protections for
new effectful jobs where necessary.

Approve the file-level reconciliation plan before editing. Integrate upstream
with history preserved; keep upstream implementations and resolve conflicts
at the smallest justified Flow integration seam. Preserve upstream licenses
and notices. Evaluate native replacements for equivalent Flow extensions.

## Candidate verification

Review the complete candidate delta:

    git diff --raw --no-abbrev --no-renames UPSTREAM_SHA CANDIDATE_SHA
    git merge-base --is-ancestor UPSTREAM_SHA CANDIDATE_SHA
    git diff --check UPSTREAM_SHA CANDIDATE_SHA

Replace CANDIDATE_SHA with the exact reviewed commit ID. Classify every
addition/modification, its mode and its purpose. Record the reviewed delta
profile in the private Flow control repository before candidate qualification.
Keep historic accepted profiles and publisher protections. Candidate-provided
policy is not approval authority.

Use current native Sim verification gates and the private Flow exact-candidate
validation workflow. Run relevant native tests, Flow contract/regression
tests, migration and runtime compatibility checks when applicable, and an
independent review. Validate source, target base, policy and candidate
identities again immediately before integration. Record exact integrated SHA,
tree equivalence if a merge commit is used, CI receipts and review result.

## Runtime acceptance and release

Advance accepted source pins and immutable image provenance only when the
corresponding runtime compatibility is certified. Keep release manifests
coherent with the exact source and artifact digests; do not move runtime pins
implicitly when the fork head moves. Preserve historical release records and
document compatible rollback boundaries. Development issues close on verified
integration; release, deployment and real external-effect operations have
separate authorization.

Repeat this process for future upstream changes and update this contract when
verified native architecture or verification requirements evolve.
