# Architecture decision journal

Open **Records** on a board to search its architecture decisions by ID, title, rationale or notes. **New decision** creates an ADR with a permanent board-local number such as `ADR-0001`. Its status can be **Pending**, **Adopted** or **Rejected**. Explain the current status when creating a decision and each time its status changes. For a pending decision, the rationale can describe the question that still needs answering.

The rationale appears beside the decision in a callout. Put longer context, alternatives and consequences in the Markdown notes. **Depends on** links to prerequisites and **Required by** links back to the decisions that reference this one. A pending prerequisite is a valid reference. Each decision's status is chosen explicitly. References must exist on this board and the graph must be acyclic.

Open **Decision history** to see who changed a field, when, and its before and after values. To remove an ADR, first remove incoming links, then use **Edit decision → Delete decision**. Deleted numbers remain reserved and their changes remain available through **History**.

![An adopted ADR showing its rationale, prerequisite and dependent decision](images/decision-journal.png)

## Files

The first decision creates `.kanban/records/`. One file per ADR gives each decision its own revision and lets people review or merge changes to different decisions independently. The journal index and reverse links are built from the files. A typical `.kanban/records/ADR-0002.md` looks like this.

```markdown
---
id: ADR-0002
title: Index boards by name
status: adopted
rationale: Agents can identify a board from a brief without knowing its path.
dependencies: [ADR-0001]
created_at: '2026-12-01T10:00:00.000Z'
updated_at: '2026-12-02T09:30:00.000Z'
---
## Context
An agent can work in a different checkout from the board.

## Consequences
Renaming a board preserves its stable identifier.
```

Commit the records and the existing history directory with the board. Once a board has ADR history, use MKanban 1.4 or newer to open it. Earlier versions cannot read the new history entry type. Direct Markdown edits are attributed to the unknown file editor when MKanban observes them.

## Working with agents

1. Use `board_resolve` to get the intended `board_id`. Pass it on each tool call on the global connection.
2. Use `record_list` to find existing decisions and `record_get` for the full body, revision and both directions of the dependency graph.
3. Use `record_create` with a title and rationale. Include `status`, `body`, `dependencies` and your `as_actor` name as appropriate. The server allocates and returns the ADR number.
4. Use `record_update` with the ID and the revision you read. Omitted fields keep their values. Supplying `dependencies` replaces the full list. Include `rationale` when you supply a different status. On `REVISION_CONFLICT`, read the current decision and reconcile your edit.
5. To see the decision trail, call `history_list` with `type` set to `record` and `entity_id` set to the ADR ID. The journal works with the UI closed through stdio or the global MCP HTTP endpoint. An open UI receives the changes live.
