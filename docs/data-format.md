# Workspace data

All project data lives in .kanban under the canonical workspace. JSON and Markdown are UTF-8. The tasks and templates directories contain Markdown files. Runtime records are process-specific. AGENTS.md describes the workspace protocol. MKanban leaves the root project instructions alone.

A minimal task file named TASK-example.md:

```markdown
---
id: TASK-example
title: Document installation
type: documentation
status: todo
priority: medium
position: 1000
dependencies: []
tags: [docs]
created_at: "2026-11-30T09:00:00Z"
updated_at: "2026-11-30T09:00:00Z"
---
## Acceptance Criteria

- [ ] Verify the documented commands in a clean project.
```

Generated IDs use TASK- followed by a UUID. Identifiers contain letters, digits, underscores and hyphens and start with a letter or digit. The filename stem must match the ID. Dates use YYYY-MM-DD. Timestamps use UTC. Optional fields include assignee, story_points, start_date, due_date, sprint, blocked_reason and claim. Dates and points may be null. The assignee references an agent ID. Dependencies reference task IDs. Supported types are feature, bug, refactoring, documentation, test, research and chore. Priorities are none, low, medium, high and critical.

A claim contains agent_id, token, claimed_at and expires_at. Treat the token as specific to that reservation. File bytes determine the SHA-256 revision. Body and revision are reserved transport fields. Metadata-only edits preserve the Markdown body and extension fields. Within a column, cards sort by numeric position and then ID.

board.json has schema_version 1, name, description, default_claim_minutes and an ordered columns array. Each column has an immutable id, name, hex color, wip_limit (positive integer or null), kind and claimable flag. Kinds are pending, active, blocked, review, completed and cancelled. Retain at least one pending, active and completed column. Configure review and blocked columns for the corresponding agent operations, and a claimable pending column for returning work.

agents.json contains an agents array. Each entry has an immutable id, name, description, skills array, six-digit hex color and positive max_concurrent_tasks. Resolve assignments and claims before removing an agent.

templates/<id>.md may contain YAML defaults and Markdown body text. On creation the server generates the new task's identity, timestamps, position and empty claim. User fields override defaults.
