# Agent workflow

Choose the canonical coordination workspace and the registered agent ID assigned by the supervisor. Keep the same workspace when your implementation is in a different checkout. Reference .kanban/AGENTS.md from the project's root instructions to make that choice discoverable.

To plan a project with DeepSeek Harness, install the bundled skill once with `mkanban skill install`, then invoke `/plan-kanban` with the brief in the project session. In MCP hosts that support prompts, `plan_project` accepts the same brief. Either route guides the agent through reading relevant files, checking existing tasks and calling `plan_apply`. Reuse stable plan and task keys on retry. The board and dependencies are persisted on the first run, even while the UI is closed.

For ongoing work over MCP, use `workspace_status`, `agent_list`, `task_list`, `claim_next`, `task_get`, `task_update`, `task_renew` and `task_submit`. Set `as_actor` to a consistent worker name and retain the claim token. Hosts that share connections across projects can pass `project_dir` for each call. Consult `history_list` to trace an operation across tasks. [Tool reference](mcp.md)

The following CLI workflow uses an open local server.

1. Inspect available work with `mkanban task list --available --agent WORKER --json`.
2. Claim one task atomically with `mkanban task claim-next --agent WORKER --json`. Save its id, token and expires_at. Assignment alone does not reserve work.
3. Read the Markdown, inspect the code, implement the requirements and run the requested checks. Renew before expiry. A failed claim, expired lease or conflicting token requires resolving ownership before continuing.
4. To edit the body, read its current revision, change a separate Markdown body file, then use `mkanban task edit ID --revision HASH --body-file notes.md --agent WORKER --token TOKEN`. Reconcile any revision conflict with the current contents.
5. Submit work with notes and test results. Report a blocker using the block operation and a reason, or release the reservation to return work to the queue.
6. The supervisor approves or rejects work under review. Rejection records feedback. Resolve a blocker or recover an expired lease explicitly before claiming again. Recovery leaves the assignment in place until a supervisor changes it.

A claim proves a reservation. Reviewers inspect code, deliverables and test evidence independently. Prefer MCP or CLI writes to retain per-operation attribution and reservation checks. Direct editors can read the Markdown at any time.
