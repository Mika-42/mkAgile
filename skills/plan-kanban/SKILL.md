---
name: plan-kanban
description: Turn a project brief and the current repository into a persisted MKanban board with actionable tasks, acceptance criteria and dependencies. Use this when asked to plan a project in MKanban.
user-invocable: true
---

# Plan a project in MKanban

Use MKanban MCP tools to build the actual board in the current project. The first call initializes it automatically. Both embedded and server modes support writes. The user can open the interface later.

1. Read the user's brief and inspect relevant project files with the host's read tools. If the goal is missing, ask for it. Determine the current project directory from the host session or its working-directory tool. The agent can obtain this itself.
2. Discover the MKanban tools in the host. DeepSeek Harness exposes names such as `mcp__mkanban__workspace_status` and `mcp__mkanban__plan_apply`. When the host loads tools on demand, use its tool loader. Pass the current project directory as `project_dir` on each tool call when sharing one connection across projects. Call workspace_status, verify its workspace and check diagnostics. Use task_list and task_get to identify existing work. Reuse an existing task by its immutable ID when it satisfies a prerequisite.
3. Derive a complete, actionable breakdown covering the deliverables, verification and integration required by the brief. Provide a clear title and a Markdown body with the objective and testable checkboxes under “## Acceptance Criteria”. Identify independent work and finish-to-start dependencies.
4. Choose a stable plan_id and a stable key for each task. Call plan_apply with the tasks, linking keys using depends_on and existing task IDs using dependencies. Supply as_actor with your real logical worker name when available. Choose an initial column from the board or use its default. Submit this plan before reporting completion.
5. On a partial write or lost result, inspect the board and retry with the same plan_id and keys. Existing planned tasks keep their local edits. To revise one intentionally, read its latest revision and use task_update.
6. Verify the returned mapping and report the created and reused task IDs to the user. Planning ends with the persisted board. Claim and implement work only when requested.
