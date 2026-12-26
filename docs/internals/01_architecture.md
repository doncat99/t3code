# Architecture

T3 Code keeps execution in the environment that owns the workspace. Web, desktop, and mobile
clients control it over authenticated RPC. A remote client must never substitute its own filesystem,
provider credentials, or machine state for the environment's. The desktop app bundles a server,
but its renderer follows the same boundary.

## Ownership boundaries

- **Server (`apps/server`).** Owns provider processes, terminals, Git, checkpoints, durable state,
  and project files.
- **Client runtime (`packages/client-runtime`).** Owns shared connection management and domain
  state across web, desktop, and mobile so reconnect and multi-environment behavior do not diverge.
  Clients supply platform services and UI. See [connection runtime](./09_connection-runtime.md) and
  [remote environments](./05_remote.md).
- **Contracts (`packages/contracts`).** The typed wire boundary between independently versioned
  clients and servers. Subscriptions send only the state a client needs. Authentication of a socket
  does not authorize every method on it; see [environment auth](./04_environment-auth.md).
- **Providers (`packages/provider-*`).** Provider-specific protocols and quirks stay behind an
  adapter. Orchestration and clients read capabilities, never provider names. See
  [providers](./03_providers.md).

## Settings ownership

Client preferences live in the current client; environment defaults and project overrides live on
their owning server. An unavailable settings target must never fall back to another environment.
**All environments** is an explicit bulk edit of currently connected servers, not a durable global
default or sync promise.

## Durable intent and side effects

Orchestration state is decided as events, and persisted projections are the source of truth once
applied. The [orchestrator](../../apps/server/src/orchestration-v2/Orchestrator.ts) serializes
commands and decides events without doing I/O.
[EventSink](../../apps/server/src/orchestration-v2/EventSink.ts) commits events, persisted
projections, command receipts, and outbox effects in one database transaction, then notifies
subscribers.

The [effect worker](../../apps/server/src/orchestration-v2/EffectWorker.ts) runs side effects after
commit and feeds results back as commands. A command acknowledgement therefore means intent
committed, not that provider, checkpoint, or follow-up work finished. Never put external I/O in
command decisions or the database transaction. Effects tied to a lost provider process are retired
on recovery rather than replayed. Effects run in separate worker lanes by kind so a hung provider
call cannot hold up a Stop or cleanup, but one thread's effects still run in order across lanes.

The event log retains only a bounded replay window, so projections cannot be rebuilt from scratch
from the log. Retained events must remain decodable across upgrades: schema changes affect stored
history at startup, not just live RPC traffic.

Projected steps (tool calls, their output, reasoning) are not permanent either. Where the Labs
setting `deleteOldToolCalls` is on,
[step retention](../../apps/server/src/orchestration-v2/StepRetention.ts) deletes them in the
background, without an event: the text a person or a later provider needs is in the messages. A
feature must not depend on an old step or its output, and a reader must not treat a missing one as
an error. Output that has to last belongs in a message, an attachment, or a row flagged
`inline_work_output`. The same pass drops a finished step's execution node, because it repeats the
step's item, so follow a step to its attempt through the item.

## Turn completion and checkpoints

A provider turn ending and follow-up work settling (checkpoints, diffs, PR sync) are separate
milestones. Late finalization must not keep the client showing provider work as active or extend
recorded provider duration.

A run is `completed` when its provider turn ends; the turn-end checkpoint is captured afterwards as
an outbox effect, ordered behind the thread's earlier effects. Until that capture commits, readers treat the missing
checkpoint as pending, and command decisions still see the run as `waiting`, so steers, queued
turns, rollback and restore line up behind the capture.

Checkpoints use hidden Git refs so workspace snapshots never add commits to the user's branch.
Reverting a checkpoint must coordinate workspace state with the provider conversation: if the
provider cannot roll back its conversation, reject the revert before touching the filesystem.

Thread settlement is server-owned. Clients render persisted settlement state rather than deriving it
from local clocks or PR caches.

## Desktop process isolation

Native modules never load on the Electron main process startup path. Native capabilities that can
crash or stall (such as accessibility or window-capture helpers) run in isolated child processes or
workers with deadlines, never as top-level imports in main.

See the [glossary](./00_glossary.md) for shared terms and the
[development runbook](../operations/00_development.md) for setup and checks.

## Durable identity and filesystem relocation

Provider sessions and usage sources must retain business identity across content-preserving relocation, restore or remount. Device/inode/timestamp/path state can identify a file handle during an operation or invalidate a disposable scan cache; it cannot define durable source ownership, import completion or readability of completed results. A persisted scan cursor is a hint that may require bounded replay, not a credential or permission to duplicate usage. Git's index stat fields remain part of the Git format.

Keep one owner for content admission and stable provider/session/source IDs. Require both unchanged-content relocation/restart reuse and changed-content rejection, preserving imported sessions and usage attribution. `AgentSessionScanner` now uses content admission instead of persisted file-state comparisons as detailed below. Usage source identity now uses configured provider instances and reader source roles, with the desktop host scope joining its Windows and WSL servers. Do not weaken file-handle/lock safety or rescan entire transcripts on each user query.

### Fork governance checkpoint — 2026-12-07

The import and Usage contract increments were explicitly approved:

- SQLite migration head `131→132` is implemented in source and isolated tests, not applied to live profiles. It normalizes only `provider_session_runtime.runtime_payload_json.importedTranscripts`: retains provider/instance/session ownership and a path locator, removes persisted stat validity fields, and records historical admission as `contentDigest: null`. Because that null record cannot prove which bytes produced the imported history, the importer admits a digest only when the existing live `v1_import` thread has no runs and its persisted role/text history exactly matches the current parsed transcript. Otherwise it skips the source and preserves both history and the null digest. Invalid payloads fail atomically before normalization. Imported chat content, edits, unrelated runtime fields and session IDs survive unavailable source files.
- Current import admission streams a SHA-256 digest over effective transcript inputs, including inherited Codex prefixes but excluding unused parent suffixes. Matching bytes with a relocated/replaced file reuse history. Pi locator refresh updates the existing runtime cursor and provider-thread native reference without replaying history. Changed content has a distinct typed scanner outcome. The existing importer/lock accepts only a lossless role/text history-prefix continuation without runs or omitted messages, retaining stored message fields. This is semantic history-prefix validation, not proof of raw-byte append. Rewrite, truncation and edited/live histories preserve stored results and reject the import. The bounded 200-message rolling-window continuation remains an explicit gap: truncated windows reject rather than overwrite old history; do not claim complete continuation migration.
- Usage contract `6→7` is approved and implemented without changing scan-cache version `18` or SQLite version `132`. Source identity combines the desktop's persisted host scope when present, the configured provider instance or account, and the reader-owned source role. The Windows and WSL servers receive the same host scope through desktop bootstrap, while separate provider instances and source roles remain distinct. Other servers retain their existing durable usage host ID. New installations persist a random ID, independent of hostname or filesystem state. Missing identity is initialized atomically, and unreadable or empty identity reports an error instead of merging usage under a hostname. Usage JSON and SQLite remain separate atomic owners.
- Contract 6 summaries have no logical source ID. Their buckets are attached only when `sourcePath` uniquely identifies a source, or when the provider has exactly one source. Ambiguous legacy buckets remain in the environment total without guessed source ownership. Since device/inode identity is intentionally discarded, old summaries cannot prove that the same physical directory was read by two environments, so cross-environment deduplication for those unattributed legacy sources is not claimed. Fresh contract 7 scans carry logical source IDs and deduplicate across Windows/WSL through the shared desktop scope.

The speech-model verification marker was also found to be a persisted stat credential, not merely an in-memory cache: `.verified` previously allowed size/mtime/device/inode to bypass SHA-256 after a restart. The current source stops reading/writing that marker and keeps admission state only in the `SpeechModelStore` process. Each new store hashes the model on first use; status polling remains a cheap availability check, not content admission. Existing marker files are ignored, not rewritten during startup; explicit model removal retains cleanup of that obsolete sidecar. No product, SQLite, usage or scan-cache version is incremented by this disposable-cache fix.

Retain media exact-file access grants and descriptor checks (`assets/MediaFile.ts`, `assets/AssetAccess.ts`): these are expiring operation-scoped authorization, not durable artifact ownership. Retain preview capture identities held only in `PreviewManager.savedArtifacts`, ownership locks, token-broker temporary-directory cleanup, workflow read cursors, directory-replacement watchers and Git index stat fields. They prevent reading or deleting another file, reconnect disposable watches, or implement the standard Git format; removing them would weaken safety rather than repair business identity.

Focused regression evidence is supporting evidence only. Scanner/importer tests cover unchanged-byte relocation, content rewrites, normal lossless continuation and Pi locator refresh. The migration-after-mutation regression preserves history and leaves the digest null until persisted role/text history exactly matches the parsed source. Migration tests cover atomic failure, field preservation and idempotence. Usage service tests cover source replacement, source-slot identity under desktop host scope and summaries retained across service reconstruction; merge tests cover contract 6 bucket attribution and ambiguous legacy bucket retention. The desktop configuration test is the owner for verifying that Windows and WSL receive the same persisted host scope. These focused tests do not establish a real Windows/WSL filesystem scan or packaged process restart. The speech test covers unchanged-byte relocation/store reconstruction and same-size, restored-mtime corruption with an obsolete marker. Neither service reconstruction nor these focused tests constitute packaged process-restart acceptance, an applied live-profile migration or complete import delivery.
