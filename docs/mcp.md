# MKanban MCP interface

Configure one global connection for all boards. With stdio, the host launches `mkanban mcp` on demand. Discovery, creation, and task operations work offline with the UI closed. Hosts using the mcpServers format accept the following configuration.

```json
{
  "mcpServers": {
    "mkanban": {
      "command": "mkanban",
      "args": ["mcp"]
    }
  }
}
```

### DeepSeek Harness

Keep an existing stdio entry, or configure the MCP client plugin in your profile as follows.

```yaml
- id: mcp-mkanban
  name: '@deepseek-ai/dsh-mcp-client'
  config:
    serverName: mkanban
    transport: stdio
    command: mkanban
    args: [mcp]
```

For a URL-based connection, run `mkanban mcp --http` and keep it running. Use the following entry in your Harness profile.

```yaml
- id: mcp-mkanban
  name: '@deepseek-ai/dsh-mcp-client'
  config:
    serverName: mkanban
    transport: streamable-http
    url: http://127.0.0.1:7332/mcp
```

The global listener works with every board and with the UI closed. An open UI also serves a board-specific URL under **Settings → MCP connection**, usually `http://127.0.0.1:7331/mcp`. Paste the full URL including `/mcp`. The root of the UI serves the web page. A loopback URL reaches the machine and network namespace running the Harness MCP client. For a container or a remote Harness, run MKanban alongside the client or provide a loopback port forward to it.

Run `mkanban skill install` to install or update the bundled skill under `$DSH_HOME/skills` (default `~/.dsh/skills`). Reconnect the host after upgrading. Enter `/plan-kanban Plan the feature in SPEC.md on the Website board`. The agent finds or creates the board and calls `mcp__mkanban__plan_apply` with its ID. It can reuse SRS and SDD documents, link tasks to individual REQ records, and inspect gaps with `traceability_get`. The same instructions are available through the `plan_project` prompt. [Harness skill discovery](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/skill/skill-filesystem/README.md) · [Harness MCP client](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/mcp/mcp-client/README.md)

### Selecting a board

1. Call `board_resolve({"reference":"Website"})` for an exact name or ID, or `board_list({"query":"web"})` to search. For a new named board, call `board_create({"name":"Website"})`. Each result includes `board_id`, `name`, `workspace` and `available`.
2. Keep the returned `board_id`. Send it on every workspace call. For example, call `workspace_status` with that ID, then `task_list` or `plan_apply` with the same ID. Concurrent agents can use different boards on the same connection. Changing a board's display name preserves its ID.
3. Use `mkanban --board "Website"` to open the live view from any directory. To work with an existing project board, register it in place once with `mkanban board register`. Register it again from its new directory if it moves.

Global MCP never uses the launcher directory to select a board. An unscoped write returns `BOARD_REQUIRED`. For compatibility, stdio accepts an explicit absolute `project_dir`. If the host declares roots, that directory must match one of them. A single advertised root containing a board permits reads including `workspace_status`, which returns its ID. Use the ID for writes. An explicitly configured `--workspace PATH`, `--board NAME` or UI MCP URL pins the whole connection. The pinned connection lists just that board and accepts workspace calls without a selector.

`workspace_status` reports the ID, workspace, selection method and mode. In `embedded` mode MKanban holds the workspace lock for the call and operates on local files. In `server` mode the UI owner executes the same operation and immediately notifies the browser. Both modes enforce revisions and reservations and record the actor and session. The `online` field reports UI server availability.

If a name matches several boards, `BOARD_AMBIGUOUS` returns the candidates. Select by ID. If multiple registered working copies carry the same ID, pin the intended checkout. An unavailable board returns `BOARD_UNAVAILABLE` and retains its registration. Only trusted local clients should connect.

## Tools

Inspect tools/list for the exact required fields, types and allowed values. Tool names below match the wire protocol.

| Tools | Use |
| --- | --- |
| board_list, board_resolve, board_create | Search the local catalog, resolve an exact name or ID, or create a named centrally stored board. Creation is available on global connections. |
| project_list, project_create, project_update, project_delete | On a global connection, list the library, create or rename a project, or delete its grouping. Deleting a project keeps its boards. |
| board_set_project, board_archive, board_restore | On a global connection, move a board by project_id (null ungroups it), or archive and restore its catalog entry. |
| project_history | Read catalog activity and before/after values using before/limit pagination. Board history continues to cover changes to a board’s name and content. |
| workspace_status, board_update | Inspect configuration, counts, connectivity and diagnostics. Change project name, description, lease duration or ordered column IDs. |
| plan_apply | Create a persisted plan of up to 200 tasks per call, with stable keys and prerequisites. Retry or extend a plan using the same plan_id. |
| Lifecycle, document control and portfolio | Read or manage requirements, risks, verification, releases, permissions, shared standards, workflows and baselines. [Complete lifecycle tool table](lifecycle.md) |
| record_section_list, record_section_create, record_section_update, record_section_delete | Discover the five categories, built-in and custom sections, statuses and counts. Add a prefix, rename a section, or remove an empty custom section. |
| record_list, record_get | Filter documents by section, status and text. Read Markdown, references, revision, prerequisites and dependents. |
| record_create, record_update, record_delete | Create or edit any section’s documents, link them to cards and records, or delete an unreferenced document. ADR status changes require a rationale. Use the last-read revision for edits and deletion. |
| history_list | Query changes or include read-only tool calls and failed attempts using calls=true. Filter by entity, source, actor and cursor. |
| column_list, column_get, column_create, column_update, column_move, column_delete | Inspect ordered columns. Manage names, colors, kinds, WIP and claimability. Supply before_id to move a column before another, or omit it to move to the end. Supply move_to for a deliberate migration before deletion. |
| task_list, task_get | Search and filter work. List supports offset/limit and agent-aware availability. Get returns the Markdown body and revision. |
| task_create, task_update, task_move, task_delete | Create from fields or a template, edit content, set dependencies, assign, schedule, reorder or delete. Updates, moves and deletes require the revision you read. |
| project_graph | Export directed JSON for every managed Markdown document. Each node has a typed key, path and properties. Each edge has a source, target, relation and origins. |
| gantt_get, task_schedule | Read scheduled and unscheduled cards or update a task’s start and due dates at its last-read revision. |
| project_overview, progress_get | Read current board totals or the daily UTC series for scope, completed and remaining work. Progress accepts unit (tasks or points) and optional inclusive from/to dates. |
| workspace_guide | Read the board’s Markdown instructions. |
| dependencies_get | Read graph edges, blocked state and warnings for one task or the workspace. |
| claim_next, task_claim, task_renew, task_release | Select work atomically or reserve one task. Retain the returned token. Renew with both agent and token before expiration. |
| task_submit, task_block | Send work to review with notes and test_results, or release a blocked task with its reason. |
| task_review, task_approve, task_reject, task_recover, task_resolve | Record the review rationale, approve, request changes, recover an expired lease or clear a blocker. Independent approval requires four distinct participants across creation, development, review and approval. |
| agent_list, agent_get, agent_create, agent_update, agent_delete | Manage worker identities, skills, colors and concurrent reservation limits. |
| template_list, template_get, template_create, template_update, template_delete | Manage Markdown bodies and metadata defaults. |

On the global connection, `board_create`, `board_list` and `board_resolve` accept an optional `project_id`. Each project can have its own board named Planning. Use `project_list` to discover project IDs and the returned `board_id` for operations on a board. Archives retain their files and are listed in `project_list`. Restore one before addressing it through the global catalog. Board-pinned MCP connections remain scoped to their board.

## Example conversation with tools

1. Resolve the requested board by name. Include its returned board_id in each call below. Call workspace_status to verify its name and mode.
2. Call claim_next with the board_id and `agent` set to `writer`. Keep the returned id, token and expires_at. A task assigned to a different worker cannot be claimed.
3. Read task_get with that id. Change the task body with task_update using id, revision, body, agent and token. Supply the entire replacement Markdown body. Other fields can be omitted. To remove an assignment or schedule date, set that field to null.
4. Call task_submit with id, token, notes and test_results. With independent approval enabled, a reviewer calls task_review with a rationale. A separate approver calls task_approve. A reviewer can send the work back with task_reject.

Tools return a structuredContent object and its JSON text representation. Operation errors have isError set and include error.code and error.message. A REVISION_CONFLICT requires reading and reconciling the task. NO_AVAILABLE_TASK means no compatible claim is available. WORKSPACE_BUSY identifies an existing owner that could not be contacted or acquired in time. COORDINATOR_UPGRADE_REQUIRED asks for a one-time restart of a running pre-upgrade UI. After a lost write response, inspect the task or history before retrying.

### Planning example

An agent can send this input to `plan_apply` after substituting its real board ID.

```json
{
  "board_id": "board-4b383313-2764-4d18-bcd9-430febd73f6d",
  "plan_id": "release",
  "as_actor": "release-planner",
  "tasks": [
    {"key":"build","title":"Build the package","body":"## Acceptance Criteria\n- [ ] The package builds locally."},
    {"key":"verify","title":"Verify installation","body":"## Acceptance Criteria\n- [ ] The installed CLI starts.","depends_on":["build"]}
  ]
}
```

The result maps each key to a real task ID and reports created and existing counts. New tasks default to a claimable pending column. `depends_on` references keys from this plan and `dependencies` references existing task IDs. An existing task with the same plan and key keeps its edits. Split a large plan across calls with the same plan ID, sending prerequisites first. If an operation reports PARTIAL_PLAN, retry with the same keys.

## Resources and prompts

Read `mkanban://boards` for catalog discovery. With a pinned workspace or a single declared local board root, `mkanban://workspace/` exposes board, agents, templates, dependencies, diagnostics (JSON) and guide (the workspace AGENTS.md). Resource templates tasks/{id}, agents/{id} and templates/{id} return individual JSON records. On a shared global connection, tools such as `task_get` accept an explicit board_id. Task details include the body, revision, derived flags and redacted claim.

The selected workspace also exposes JSON resources `mkanban://workspace/graph`, `mkanban://workspace/sections`, `mkanban://workspace/gantt`, `mkanban://workspace/records` and `mkanban://workspace/records/{id}`. Use `history_list` with `type: "record"` and the ADR’s `entity_id` for its earlier versions. [Decision journal examples](records.md)

Hosts that support MCP prompts can invoke `plan_project` with a `brief`, or `work_on_task` with a registered `agent` ID. The host executes the workflow returned by the prompt. `mkanban skill` prints the bundled planning instructions for other skill loaders. Use `as_actor` for a stable worker name across tool calls. See [history and attribution](history.md).
