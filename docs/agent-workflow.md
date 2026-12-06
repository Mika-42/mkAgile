# Agent workflow

Find the intended board by name or ID with `board_resolve`. Reuse its stable ID when working from another checkout. The project's root instructions can reference the board name, ID or its .kanban/AGENTS.md.

To plan a project with DeepSeek Harness, run `mkanban skill install`, then invoke `/plan-kanban` with the brief and a board name. In MCP hosts that support prompts, `plan_project` accepts the same brief. The agent finds the board or creates it with `board_create`, checks existing tasks, and calls `plan_apply` with the returned board_id. Reuse stable plan and task keys on retry. The board and dependencies are persisted on the first run, even while the UI is closed. The skill discovers enabled ALM modules, records individual requirements and test cases, and links planned tasks to their requirements. Use the same plan ID and keys to resume. [Lifecycle workflow and permissions](lifecycle.md)

For ongoing work, pass `board_id` on `workspace_status`, `agent_list`, `task_list`, `claim_next`, `task_get`, `task_update`, `task_renew` and `task_submit`. Set `as_actor` to a consistent worker name and retain the claim token. Consult `history_list` with the same board ID to trace an operation across tasks. [Tool reference](mcp.md)

The following CLI workflow uses an open local server.

1. Inspect available work with `mkanban task list --available --agent WORKER --json`.
2. Claim one task atomically with `mkanban task claim-next --agent WORKER --json`. Save its id, token and expires_at. Assignment alone does not reserve work.
3. Read the Markdown, inspect the code, implement the requirements and run the requested checks. Renew before expiry. A failed claim, expired lease or conflicting token requires resolving ownership before continuing.
4. To edit the body, read its current revision, change a separate Markdown body file, then use `mkanban task edit ID --revision HASH --body-file notes.md --agent WORKER --token TOKEN`. Reconcile any revision conflict with the current contents.
5. Submit work with notes and test results. Report a blocker using the block operation and a reason, or release the reservation to return work to the queue.
6. The supervisor approves or rejects submitted work. On a board with independent approval, a different developer claims the author’s task, a reviewer records the outcome with `task_review` and a fourth participant approves with `task_approve`. Rejection records feedback. Resolve a blocker or recover an expired lease explicitly before claiming again. Recovery leaves the assignment in place until a supervisor changes it.

A claim proves a reservation. Reviewers inspect code, deliverables and test evidence independently. Prefer MCP or CLI writes to retain per-operation attribution and reservation checks. Direct editors can read the Markdown at any time.
