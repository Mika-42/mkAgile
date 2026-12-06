# Workspace history

Open **History** to follow changes as they happen. Expand an entry to see its time, actor, source, operation, affected entities and the values before and after each change. **Task history** in the card editor filters the same journal to one task. Deleted cards and columns remain searchable in the global view. The actor filter matches part of a name, ignoring case. Select **Include reads and attempts** to see read-only MCP tool calls, no-ops and failed operations.

The journal covers task creation, Markdown and metadata edits, moves and reorders, scheduling, assignments, reservations, review and deletion. It also covers board properties, the ordered column list, individual columns, agents and templates. Every file changed by one operation shares its operation ID. A column migration can therefore leave entries for the column and every moved task.

In **Records**, each ADR’s **Decision history** shows the author, time and field changes, including previous and current statuses, rationales, dependencies and Markdown. Other sections show **Document history**. Changes to the workspace guide appear under entity `guide`, ID `AGENTS`. Use entity `section` and its prefix for changes to a section, or `record` and a document ID to find deleted records. **Progress** reconstructs the board’s daily scope and completed work from the same file versions. The same filters work through MCP, REST and the CLI.

The **Projects** page includes **Project activity** for project creation, renaming, deletion and board organization. These entries are stored in the per-user catalog under `projects/` in `MKANBAN_HOME`. Read the same changes through `project_history` on global MCP or `GET /api/library/history`. Moving a board between projects preserves its board ID, Markdown location and board-specific journal.

## Attribution

| Source | Recorded identity |
| --- | --- |
| MCP | Per-call `as_actor`, or the worker named in a claim or renewal, or `--actor` / `MKANBAN_ACTOR`, or the MCP client name. Each connection has a session ID. |
| Browser | The name entered under **Settings** in that browser. Defaults to “Local user”. |
| CLI | The supplied `--actor` / `MKANBAN_ACTOR`, otherwise the operating-system username. |
| REST API | The caller's declared attribution or “API caller”. |
| External file edit | “Unknown file editor” with the time MKanban observed the change. |
| Import | “Existing workspace” for files already present when history was first enabled. |

These are identities declared by trusted local clients. On an existing board the first version is a baseline. External editors can write between observations. Only the net change since the preceding observation can be recovered, and an external author's name is unavailable from the file. Live edits are observed by the open server. With the UI closed, the next MCP workspace call or UI start reconciles current files. Direct MCP tool calls record each coordinated change even with the UI closed.

## Reading the journal

Use the browser, the MCP tool `history_list`, HTTP `GET /api/history`, or the CLI. This CLI example also works with the UI closed.

```sh
mkanban history --source mcp --by release-planner --calls --limit 20 --json
```

Filter one card with `--type task --entity-id TASK-…`. HTTP and MCP use `type`, `entity_id`, `source`, `actor`, `calls`, `before` and `limit`. The response contains newest-first `entries`, the current `head`, and an exclusive `next_before` cursor or null. Use the cursor to paginate while newer work arrives. Calls that reach a known workspace tool are attributed even if its arguments or domain checks fail. Tool discovery, MCP transport negotiation, resource browsing and browser refresh requests do not create tool-call records.

## Storage and recovery

Include `.kanban/history/` when versioning or copying the workspace. Each numbered JSON record stores its UTC timestamp, sequence, operation ID, source, actor and optional MCP session. A file change stores its relative path, the SHA-256 of the file, a redacted version and the preceding version's sequence. Field diffs are derived from those versions. A deleted file has a null hash. A call with no file change records its outcome and any stable error code. Raw tool inputs and reservation tokens are excluded. Prior versions retain deleted Markdown and other ordinary user-supplied content.

The owner prepares a temporary journal record before updating a canonical file. On a process interruption, the next owner compares hashes to publish the intended change, discard an unapplied intent or record an ambiguous file as an external observation. The application never rewrites committed journal entries. The journal lives on the same trusted local filesystem as the board, so anyone with filesystem write access can alter or remove it.
