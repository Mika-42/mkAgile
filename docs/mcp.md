# MKanban MCP interface

Start the local coordinator with `mkanban serve --workspace /absolute/path/to/project --no-open`. Configure your MCP host to launch a separate stdio adapter for that same directory. With a global install, a typical client configuration is:

```json
{
  "mcpServers": {
    "mkanban": {
      "command": "mkanban",
      "args": ["mcp", "--workspace", "/absolute/path/to/project"]
    }
  }
}
```

For a source installation use the Node executable as command and put the absolute path to bin/mkanban.js before mcp in args. This also works for clients on Windows that require an executable instead of an npm command shim. An absolute workspace is recommended because clients often launch subprocesses in their own working directories.

The adapter speaks MCP over stdin/stdout using the official JavaScript SDK. The workspace stays fixed for the session. Data reads work offline on an initialized workspace. Every mutation discovers the live owner and calls the same HTTP API as the CLI. A coordinator restart can change its port without requiring a new MCP connection. Multiple adapters can share one coordinator. Only trusted local clients should connect: registered agent IDs identify workers, and supervisor operations are available on the same connection.

## Tools

Inspect tools/list for the exact required fields, types and allowed values. Tool names below match the wire protocol.

| Tools | Use |
| --- | --- |
| workspace_status, board_update | Inspect configuration, counts, connectivity and diagnostics. Change project name, description, lease duration or ordered column IDs. |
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

1. Call workspace_status with an empty object. Check online before starting a write workflow.
2. Call claim_next with `{"agent":"writer"}`. Keep the returned id, token and expires_at. A task assigned to a different worker cannot be claimed.
3. Read task_get with that id. Change the task body with task_update using id, revision, body, agent and token. Supply the entire replacement Markdown body. Other fields can be omitted. To remove an assignment or schedule date, set that field to null.
4. Call task_submit with id, token, notes and test_results. The supervisor reads the task and decides whether to approve or reject it.

Tools return a structuredContent object and its JSON text representation. Operation errors have isError set and include error.code and error.message. A REVISION_CONFLICT requires reading and reconciling the task. NO_AVAILABLE_TASK means no compatible claim is available. SERVER_UNAVAILABLE requires starting the workspace owner. After a connection failure during a write, read the current state before retrying.

## Resources and prompts

The URI prefix is mkanban://workspace/. Fixed resources are board, agents, templates, dependencies, diagnostics (JSON) and guide (the actual workspace AGENTS.md as Markdown). Resource templates tasks/{id}, agents/{id} and templates/{id} return individual JSON records. Use resources/list or resources/templates/list for discovery. Task details include the body, revision, derived flags and redacted claim. Read again for current data.

The work_on_task prompt accepts a registered agent ID under the argument agent. It presents the reservation, implementation and review sequence. A prompt request itself does not mutate a task or execute an agent. The browser theme is a browser-local preference.
