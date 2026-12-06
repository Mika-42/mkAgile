# REST and events

Use the local UI server's /api prefix and application/json request bodies. A single-resource response returns the entity. Lists use an object named for the resource. Create returns 201, successful deletion 204. IDs in paths identify workspace entities. Browser origins must match the local server. Clients can set X-MKanban-Board to the expected board ID or X-MKanban-Workspace to its URL-encoded canonical path. MCP clients connect to the separate Streamable HTTP endpoint at `/mcp`. [MCP configuration](mcp.md)

| Method | Path under /api | Body or result |
| --- | --- | --- |
| GET | /library | All projects and registered boards, including ungrouped, archived and unavailable boards |
| GET | /library/history | Catalog changes with actor, timestamp and before/after fields. Accepts limit and before. |
| POST | /library/projects | Create a project using its name |
| PATCH, DELETE | /library/projects/:id | Rename a project or delete its grouping and retain its boards |
| POST | /library/boards | Find or create a board with name and project_id. Use null for an ungrouped board. |
| PATCH | /library/boards/:id | Set name, or supply project_id or archived to change the board’s placement |
| GET, POST, PATCH, DELETE | /b/:boardId/… | Access the selected board’s ordinary REST routes and events through the library origin |
| GET | /workspace, /workspace/diagnostics, /state | Workspace path, board_id and mcp_url, diagnostics list, or full derived snapshot respectively |
| GET, PATCH | /board | Board configuration. Patch name, description, default_claim_minutes or ordered columns |
| GET, POST | /board/columns | Ordered columns or create a column. The server generates an ID when omitted. |
| POST | /board/columns/:id/move | Move before `before_id`, or append if omitted or null |
| GET, PATCH, DELETE | /board/columns/:id | Edit properties or delete. Optional move_to explicitly migrates tasks |
| GET, POST | /tasks | List or create. Create requires title or a template supplying one |
| GET | /tasks/available?agent=ID | Available tasks compatible with this worker |
| GET, PATCH, DELETE | /tasks/:id | Read or supply revision with editable fields for PATCH, revision for DELETE |
| GET, POST | /sections | List section definitions or add one with id, name and optional description |
| PATCH, DELETE | /sections/:id | Rename a section, edit its description or remove an empty custom section |
| GET, POST | /records | List records, optionally filtering by section, or create a record with section, title and optional fields. ADR requires a rationale. |
| GET | /gantt | Scheduled and unscheduled tasks with their dates, dependencies and revisions |
| GET | /guide | Workspace guide Markdown in the body field |
| GET | /graph | Directed graph with typed nodes, edges and unresolved connections |
| GET | /progress | Daily UTC scope, completed and remaining work. Optional unit (tasks or points), from and to |
| GET, PATCH, DELETE | /records/:id | Read the document with its dependencies and dependents. Edits and deletions require the last-read revision. Changing an ADR status requires a rationale. |
| POST | /tasks/:id/move | revision, status, optional before_id |
| GET | /dependencies, /tasks/:id/dependencies, /tasks/:id/dependents | Graph or neighboring IDs |
| POST | /tasks/:id/claim, /tasks/claim-next | agent. Returns task fields, token and expires_at |
| POST | /tasks/:id/renew | agent and token |
| POST | /tasks/:id/release, /tasks/:id/submit, /tasks/:id/block | token. Submit accepts notes and test_results. Block requires reason |
| POST | /tasks/:id/approve, /tasks/:id/reject | Review decision. Reject requires reason |
| POST | /tasks/:id/recover, /tasks/:id/resolve | Return an expired reservation or blocked task to claimable pending work |
| GET, POST | /agents | List or create. Create requires id and name |
| GET, PATCH, DELETE | /agents/:id | Inspect, update or remove a worker |
| GET | /agents/:id/tasks | Assigned tasks |
| GET, POST | /templates | List or create using id, metadata and body |
| GET, PATCH, DELETE | /templates/:id | Read, edit or remove a template |
| GET | /events | SSE stream of snapshot invalidations |
| GET | /history | Cursor-paginated changes. Query type, entity_id, actor, source, before, limit and calls |
| POST | /mcp/:tool | Dispatch the adapter's named workspace tool with its JSON arguments and return its result |

For example, POST /api/tasks with `{"title":"Review release notes","status":"todo"}`. To update, GET the task, then PATCH with `{"revision":"<hash you read>","priority":"high"}`. Metadata-only changes preserve the body. GET /tasks accepts status and agent query parameters. GET /state includes each task's availability, claim expiration flag, warnings, criteria counts and progress. General reads redact claim tokens.

An SSE message has a types array. Fetch current state on a workspace notification and on reconnection. A history.updated notification invalidates the activity feed. A history-only event can represent a read or a failed attempt. Coordinated HTTP mutations can declare X-MKanban-Actor (URL encoded), X-MKanban-Source and X-MKanban-Session for local attribution. A malformed task can be diagnosed through /workspace/diagnostics. Use HTTP status and error.code for control flow.

```json
{"error":{"code":"REVISION_CONFLICT","message":"The task has changed. Read it again before updating.","details":{}}}
```

400 indicates an invalid request, 404 a missing resource, 409 a coordination or revision conflict, 422 invalid metadata or relationships, and 503 unavailable workspace data. Local origin violations return 403, oversized bodies 413 and unsupported request body types 415.
