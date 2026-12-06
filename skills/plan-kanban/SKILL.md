---
name: plan-kanban
description: Find or create a named MKanban board and turn a project brief into persisted tasks, acceptance criteria and dependencies. Use this when asked to plan a project in MKanban.
user-invocable: true
---

# Plan a project in MKanban

Use the MKanban MCP tools directly. The user can open the live interface during or after planning. Planning works with the UI closed.

1. Read the brief and relevant project files in the host session. Use the board name or ID supplied by the user. For a new project with no board name, derive a recognizable name from the brief or repository. If the goal is missing, ask for it.
2. Discover the tools in the host. DeepSeek Harness exposes names such as `mcp__mkanban__board_resolve` and `mcp__mkanban__plan_apply`. On the global connection, call `board_resolve` with the name or ID. Use `board_list` to see candidates. When the user names a project in the library, use `project_list` to find its `project_id` and pass that ID on `board_resolve` and `board_create`. If a board for the project needs creating and the lookup returns `BOARD_NOT_FOUND`, call `board_create` with the chosen name. On a connection pinned to one board, use `workspace_status` to confirm that board matches the request. If several boards match or an existing board is unavailable, confirm the intended board before making changes.
3. Keep the returned `board_id` and send it on every workspace call, including `workspace_status`, `task_list`, `plan_apply` and `history_list`. Check diagnostics and existing tasks. Consult project_graph and record_section_list for related documents and blockers. Reuse existing prerequisite IDs where appropriate. The code checkout and the board can live in different places.
4. Break down the brief into deliverables, integration work and verification. Give each task a clear title, an objective and testable checkboxes under “## Acceptance Criteria”. Choose a stable `plan_id` and task keys. Call `plan_apply` with the board ID, tasks, `depends_on` for prerequisite keys and `dependencies` for existing task IDs. When the brief supplies milestones or estimates, include start_date, due_date and story_points. Link an ADR or architecture document with references using its typed key from project_graph. Supply your worker name as `as_actor` and use the board's default initial column unless another is requested.
5. On a partial write or lost result, inspect the board and retry with the same plan_id and keys. Existing planned tasks keep their local edits. To revise one intentionally, read its latest revision and use task_update.
6. Verify the returned mapping. Report the board name, board ID and created or reused tasks. The user can open it from any terminal with `mkanban --board "<board name>"`. Claim and implement work only when requested.
