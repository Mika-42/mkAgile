---
name: plan-kanban
description: Find or create an MKanban board, persist an actionable ALM plan, and trace tasks to requirements, design, tests, risks and releases through MCP.
user-invocable: true
---

# Plan a project in MKanban

Use the local MKanban MCP connection. The host can run `mkanban mcp` from any directory while the web interface is closed. DeepSeek Harness may expose tools as `mcp__mkanban__board_resolve` and `mcp__mkanban__plan_apply`.

## Select the board

1. Read the brief and relevant project files. Use the supplied board name or ID. For a new board without a name, derive one from the project. Ask for the objective if the brief has none.
2. On the global connection, look up a named project with `project_list`. If the brief calls for a new project, use `project_create` once. Call `board_resolve` with the board reference and the selected `project_id` when applicable. On `BOARD_NOT_FOUND`, use `board_create` with the chosen name and project. Use `board_list` to resolve ambiguity before writing. On a pinned connection, confirm the board using `workspace_status`.
3. Send that `board_id` on every workspace call. Read diagnostics, `task_list` and `alm_catalog`. The catalog lists enabled modules, the five record categories and each section’s structured fields. For older boards served by an earlier release, discover the available tools with `tools/list`. Use only the enabled modules. Protected boards use the host-provided board credential. Protected project or portfolio operations use the separate catalog credential. Keep credentials and reservation tokens out of Markdown, comments and reports.

## Build and persist the plan

1. Search `record_list` by section and title. Reuse an existing item when it represents the same work. Use an SRS for the requirements document, REQ for each independently verifiable requirement, SAD for architecture, SDD for detailed design, and ADR for a decision with its rationale. A TC defines one test case. A TR records an actual test outcome.
2. Use `record_create` for documents or entities called for by the brief. Pass the section, title, Markdown body and any structured `attributes` discovered in `alm_catalog`. Keep the returned IDs. On an uncertain result, look up the record before retrying. Record numbers are assigned by the board.
3. Break work into atomic tasks with an objective, testable Markdown checkboxes under `## Acceptance Criteria`, a priority, an estimate in `story_points` and explicit prerequisites. State assumptions behind estimates. Preserve any supplied dates. Keep column, lifecycle status, sprint, epic, feature and release as independent fields.
4. Save the tasks with `plan_apply`, a stable `plan_id` and stable task keys. Use `depends_on` for keys in this plan and `dependencies` for existing task IDs. Set `relations` to connect implementation tasks and tests to existing records. Replace the illustrative record ID below with the one returned by this board.

```json
{
  "plan_id": "offline-export",
  "tasks": [
    {
      "key": "write-export",
      "title": "Export a board as Markdown",
      "body": "## Acceptance Criteria\n- [ ] Export succeeds with the network disconnected.",
      "priority": "high",
      "story_points": 3,
      "relations": [{ "type": "implements", "target": "record:REQ-0001" }]
    },
    {
      "key": "check-export",
      "title": "Verify the offline export",
      "body": "## Acceptance Criteria\n- [ ] Compare the exported cards and links with the source board.",
      "type": "test",
      "priority": "high",
      "story_points": 2,
      "depends_on": ["write-export"]
    }
  ]
}
```

5. Pass the board ID with the example payload. On `PARTIAL_PLAN` or a lost result, inspect the board and retry with the same plan ID and keys. Read the latest revision before using `task_update` or `record_update`. Use `change_reason` to explain substantive edits. On `REVISION_CONFLICT`, reconcile the current version first.

## Trace and verify

- For each verification case, link the TC to the requirement with `verifies`. Link a TR to its TC with `verifies` and record the observed outcome and evidence. Use `traceability_get` to check implementation, test coverage and verification separately.
- For risk work, link mitigating tasks to a RISK with `mitigates` and inspect `risk_register`. For compliance work, find the shared standard with `standard_list` and reference its stable key from a COMPL record. Attach evidence using an EVID or TR record.
- Use `context_build` on a task key to retrieve relevant documents and dependencies. Use `impact_analyze` before changing a linked requirement or design. `gantt_get`, `release_list`, `progress_get` and `dashboard_get` report the current plan and its delivery indicators.
- When implementation is requested, reserve the task using `task_claim` or `claim_next`, retain the lease token and call `task_submit` with the results. When independent approval is enabled, the creator hands the task to a different developer. A reviewer calls `task_review` with a rationale, then a different approver calls `task_approve`. Use the credential for your own role and leave the next step for its owner. When document approval is requested, use `document_submit`, `document_review` and `document_approve` with the current revision, reason and the appropriate independent identities. Use `document_compare` and `baseline_create` when a review or release needs a pinned version.
- Report the board name and ID, tasks created or reused, and outstanding coverage or approval gaps. The user can open the same board with `mkanban --board "<board name>"` or find it via `mkanban projects`.
