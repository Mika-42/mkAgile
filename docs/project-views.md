# Project network, Gantt and progress

## Link a card to a document

In the Kanban card editor or record editor, choose an item under **Project links** and save. **View incoming and outgoing links** opens its network inspector. Selecting a neighbor follows the connection. Filter the map by document type or connection and use **Export JSON** to download the whole current board.

Through MCP, resolve the board once with `board_resolve` and pass its `board_id` on each call. Call `record_create` with `{"section":"SAD","title":"Scheduler architecture"}`. Use the returned ID on the card. For example, if it returned SAD-0001, an agent can call `task_create` with these additional arguments.

```json
{
  "title": "Implement the scheduler",
  "references": ["record:SAD-0001"],
  "start_date": "2026-12-07",
  "due_date": "2026-12-11",
  "story_points": 5
}
```

To add another link later, read the current card with `task_get` and call `task_update` with its revision and the full new reference list. The same operations work through `record_get` and `record_update`. Incoming links are derived and can be found through `project_graph`.

## Read the graph

The MCP tool `project_graph`, the board’s `GET /api/graph` and the UI export share one JSON representation. Version 1 includes `board_id`, `name`, `nodes`, `edges` and `unresolved`. It covers cards, records of every section, task templates and the workspace guide in `.kanban/`. Each node has a unique typed key, type, local ID, title and path relative to that directory. Cards include actual column, workflow kind, availability, blocker, warnings, dates and progress. Records include section, status and rationale.

An edge points from a document to its prerequisite or reference. For example:

```json
{"source":"task:TASK-example","target":"record:SAD-0001","relation":"references","origins":["metadata"]}
```

| Link | How to create it | Effect |
| --- | --- | --- |
| Task prerequisite | Add a task ID to a card’s `dependencies` | Readiness and Gantt arrows follow that dependency. |
| Record prerequisite | Add a record ID to a document’s `dependencies` | Connects decisions and other records across sections. Each record retains its explicit status. |
| Project reference | Add a typed key to `references` | Cross-links cards, records, templates or `guide:AGENTS`. A target with incoming explicit links can be deleted after those links are removed. |
| Markdown reference | Write `[[record:SAD-0001]]`, `[[ADR-0001]]` or a relative Markdown link such as `[Architecture](../records/SAD-0001.md)` | Adds a navigational link. Code blocks and inline code are excluded. Plain IDs resolve when unambiguous. |

`origins` can include both `metadata` and `markdown` when the same reference occurs in two places. Missing typed targets and missing local document links appear in `unresolved`. Editing the source file updates the graph. External URLs are outside the board graph.

## Schedule and track work

Set a card’s start date and due date in Kanban, through `task_schedule`, or in a task definition passed to `plan_apply`. A card with both dates appears in Gantt and `gantt_get.scheduled`. Dragging a Gantt bar updates the same card. Clear a date to return it to the unscheduled list.

**Progress** plots the daily burn-up (total scope and completed work) and burn-down (remaining work). Choose tasks or story points, select a date range and expand **Daily values** to inspect exact numbers. The same series is available through `progress_get`, for example `{"unit":"points","from":"2026-12-01","to":"2026-12-31"}`.

Each UTC day uses its last observed board and task versions. A column’s kind determines completed or cancelled work for that day. Changes to scope, estimates, moves, reopening and deletions affect the day they were observed. Cancelled work is excluded from scope. Unestimated cards contribute one task and zero points. The report starts at the board’s first observation and runs through today or the requested end date. A board imported today starts with its observed baseline. The live views refresh when a person or agent updates the board.
