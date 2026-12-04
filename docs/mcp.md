# MKanban MCP interface

Install MKanban and configure the host to launch `mkanban mcp` over stdio. The first workspace call initializes the project. Every tool works with the UI closed. Here is a configuration for hosts using the mcpServers format.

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

Run `mkanban skill install` once. It places the bundled skill under the Harness user's skills directory (`$DSH_HOME/skills`, default `~/.dsh/skills`). Open a project session and enter `/plan-kanban Plan the feature described in SPEC.md`. The host agent reads the brief, breaks it into tasks and calls the namespaced `mcp__mkanban__plan_apply` tool. The filesystem skill works with hosts that expose MCP tools without prompt templates. [Harness skill discovery](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/skill/skill-filesystem/README.md) · [Harness MCP client](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/mcp/mcp-client/README.md)

### Project selection and availability

The adapter checks the host's roots on every call. A single advertised local root selects that project. With several roots, the agent can pass a matching absolute `project_dir` for that tool call. Hosts with no roots use the launch directory by default. For a long-lived host shared across projects, the planning skill obtains the current project directory from its session and supplies `project_dir` on each call. There is no mutable “current project” shared between agents. An explicitly configured `--workspace PATH` pins the connection.

Call `workspace_status` to see the selected path and mode. Mode `embedded` means MCP holds the workspace lock during the operation and reads or writes local files directly. Mode `server` means the open UI owns the lock and the adapter calls the same service on loopback. Both paths enforce the same domain rules and record the actor and session. The `online` flag reports UI server availability. Resources use the advertised root, pinned or launch directory, and tools additionally support per-call project selection. Only trusted local clients should connect.

## Tools

Inspect tools/list for the exact required fields, types and allowed values. Tool names below match the wire protocol.

| Tools | Use |
| --- | --- |
| workspace_status, board_update | Inspect configuration, counts, connectivity and diagnostics. Change project name, description, lease duration or ordered column IDs. |
| plan_apply | Create a persisted plan of up to 200 tasks per call, with stable keys and prerequisites. Retry or extend a plan using the same plan_id. |
| history_list | Query changes or include read-only tool calls and failed attempts using calls=true. Filter by entity, source, actor and cursor. |
| column_create, column_update, column_delete | Manage columns, colors, kinds, WIP and claimability. Supply move_to for a deliberate migration before deletion. |
| task_list, task_get | Search and filter work. List supports offset/limit and agent-aware availability. Get returns the Markdown body and revision. |
| task_create, task_update, task_move, task_delete | Create from fields or a template, edit content, set dependencies, assign, schedule, reorder or delete. Updates, moves and deletes require the revision you read. |
| dependencies_get | Read graph edges, blocked state and warnings for one task or the workspace. |
| claim_next, task_claim, task_renew, task_release | Select work atomically or reserve one task. Retain the returned token. Renew with both agent and token before expiration. |
| task_submit, task_block | Send work to review with notes and test_results, or release a blocked task with its reason. |
| task_approve, task_reject, task_recover, task_resolve | Supervisor workflow for review, feedback, expired leases and blockers. |
| agent_list, agent_get, agent_create, agent_update, agent_delete | Manage worker identities, skills, colors and concurrent reservation limits. |
| template_list, template_get, template_create, template_update, template_delete | Manage Markdown bodies and metadata defaults. |

## Example conversation with tools

1. Call workspace_status and check the returned project path. Both modes support the following operations.
2. Call claim_next with `{"agent":"writer"}`. Keep the returned id, token and expires_at. A task assigned to a different worker cannot be claimed.
3. Read task_get with that id. Change the task body with task_update using id, revision, body, agent and token. Supply the entire replacement Markdown body. Other fields can be omitted. To remove an assignment or schedule date, set that field to null.
4. Call task_submit with id, token, notes and test_results. The supervisor reads the task and decides whether to approve or reject it.

Tools return a structuredContent object and its JSON text representation. Operation errors have isError set and include error.code and error.message. A REVISION_CONFLICT requires reading and reconciling the task. NO_AVAILABLE_TASK means no compatible claim is available. WORKSPACE_BUSY identifies an existing owner that could not be contacted or acquired in time. COORDINATOR_UPGRADE_REQUIRED asks for a one-time restart of a running pre-upgrade UI. After a lost write response, inspect the task or history before retrying.

### Planning example

An agent can send this input to `plan_apply` in a new project.

```json
{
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

The URI prefix is mkanban://workspace/. Fixed resources are board, agents, templates, dependencies, diagnostics (JSON) and guide (the actual workspace AGENTS.md as Markdown). Resource templates tasks/{id}, agents/{id} and templates/{id} return individual JSON records. Use resources/list or resources/templates/list for discovery. Task details include the body, revision, derived flags and redacted claim. Read again for current data.

Hosts that support MCP prompts can invoke `plan_project` with a `brief`, or `work_on_task` with a registered `agent` ID. The host executes the workflow returned by the prompt. `mkanban skill` prints the bundled planning instructions for other skill loaders. Use `as_actor` for a stable worker name across tool calls. See [history and attribution](history.md).
