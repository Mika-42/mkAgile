# MKanban

MKanban keeps named Kanban boards and their history in local Markdown and JSON files. An agent can find a board by name and turn a brief into tasks with its browser closed and its network offline. Open the board to watch changes live or review who changed each property.

**Records** groups project management, engineering, quality, standards and knowledge. **Lifecycle** builds traceability, risk, release, resource, compliance and impact views from those files. Projects can share standards, select modules and capture document baselines. The same operations are available through MCP. [Lifecycle guide](docs/lifecycle.md)

## Install and run

Use Node.js 22.12 or later and npm. From this source checkout:

```sh
npm ci
npm run build
npm link
```

For DeepSeek Harness, configure one stdio connection with command `mkanban` and argument `mcp`. The host starts it from any directory. Install the planning skill, or run the same command to update a previously bundled copy.

```sh
mkanban skill install
```

In a project session, enter `/plan-kanban Plan the release from SPEC.md on the Website board and link tasks to requirements`. The agent finds or creates **Website**, then saves tasks, acceptance criteria, dependencies and requirement links against its stable board ID. It distinguishes an SRS specification from each testable requirement, and an SDD design from the tasks that implement it. The same connection serves all your boards. [MCP guide and DeepSeek configuration](docs/mcp.md)

These commands find and open the board from any terminal.

```sh
mkanban board list
mkanban --board "Website"
```

For an existing project with a `.kanban` directory, run `mkanban board register` once inside it. Registration keeps its tasks and history in place. Opening a project with `mkanban` also registers it. New boards created by name live in the user's MKanban data directory.

The browser opens on 127.0.0.1:7331 by default. **Settings → MCP connection** gives the Streamable HTTP URL for that board. For a single URL across all boards, run `mkanban mcp --http` and use `http://127.0.0.1:7332/mcp` while that command is running. Stdio works independently of both listeners. To select another directory or UI port, use the global options.

```sh
mkanban --workspace /path/to/project --port 8080 --no-open
```

To distribute a local npm archive, run `npm pack` in the source checkout. Install it with `npm install -g ./mkanban-1.6.0.tgz`. The package ships the built interface, fonts and planning skill. After upgrading, run `mkanban skill install`, reconnect MCP in the host and restart any UI or HTTP listener from the previous version. Use version 1.6 or later for boards using lifecycle entities, controlled approvals or board credentials.

## Projects and boards

Open **Projects** in the sidebar of any board, or start the library from any directory.

```sh
mkanban projects
```

Choose **New project**, then **+ Board** in its section. A project can contain multiple boards. Boards registered in earlier versions appear under **Ungrouped boards**. Click a board to open its Kanban in the same browser tab. MKanban connects to the current board server or starts it locally on demand.

Use the menu beside a project to rename or delete it. Deleting a project returns its active boards to **Ungrouped boards** and keeps their contents and history. Each board has a menu to rename it, move it between projects or archive it. Restore archived boards at the bottom of the library. **Project activity** shows changes to grouping, project names and archive state. Renaming a board also appears in its own **History**.

![Five Kanban boards grouped into two projects in the MKanban library](docs/images/project-library.png)

## First task

1. Open **Agents**, register a worker, and note its immutable ID. Skills describe the worker for humans.
2. On **Kanban**, choose **Add task** in **To Do**. Give it a title and optionally select a template. Write acceptance checks in its Markdown body. Select dependencies in the editor.
3. Run `mkanban task claim-next --agent WORKER --json` in the same workspace. Save the returned task ID and token. Use `mkanban task show ID --json` to retrieve the body, metadata and revision.
4. After implementing and testing the task, run `mkanban task submit ID --token TOKEN --test-results "Results of your tests"`. The supervisor can approve the task from its detail panel. When independent approval is enabled, a separate reviewer records a review before the final approval. This unlocks tasks waiting for its completion.

On the board, choose **Add column** after the last column, enter a name and press Enter. Press Enter to add another column. Drag a column by its header to reorder the board. **New column** in the toolbar opens the same field on a wide board.

Use **Gantt** to view tasks with both dates. Drag a bar or its edge to change dates, or open the task to type precise values. Schedule warnings identify prerequisite dates that overlap. **Overview** reports counts, completion, points and agent workloads from the current files. **Settings** manages column order, WIP limits, lease duration, templates and appearance.

**Records** includes architecture decisions (ADR), software architecture documents (SAD), software design documents (SDD) and software requirements specifications (SRS). Each section numbers its documents independently. You can also create a custom section. Use **Project links** on a card or document to connect it to another item. [Record sections and examples](docs/records.md)

**Network** shows connections among the board’s Markdown files. Select a node to explore its incoming and outgoing links, or export the same JSON an agent receives from `project_graph`. **Progress** charts daily scope, completed and remaining work in tasks or story points. [Project network and progress](docs/project-views.md)

## Workspace and coordination

Each task lives at `.kanban/tasks/<id>.md`. Its YAML front matter holds the title, column ID, position, dates, references and reservation. Its Markdown body holds requirements, notes and acceptance criteria. Moving a card updates its fields in place. The ordered columns in `board.json` define the workflow. The agents in `agents.json` define assignees and concurrency limits.

One process at a time owns coordinated writes. The open UI server accepts them on loopback. With the UI closed, the MCP tool acquires ownership for the duration of the call and operates directly on the same files. Both paths check revisions, dependencies, WIP and reservation limits. Use **History** for the workspace journal or open **Task history** on a card for its property changes. [History and attribution](docs/history.md)

Version the board, its `identity.json`, agents, tasks, templates, records, history directory and generated agent guide. The generated .kanban/.gitignore excludes runtime discovery and temporary files. Agents working in several Git worktrees can use one registered board ID. Its workspace lock arbitrates claims.

## Development

Run `npm test` for the Vitest unit and integration suites. For browser testing, install Chromium with `npx playwright install chromium`, then run `npm run test:e2e`. To use a system browser, set `MKANBAN_CHROMIUM` to its executable path. Tests create private temporary projects.

For UI hot reload, start the CLI on its default port in a scratch project, run `npm run dev` in the source checkout, and use Vite at 127.0.0.1:5173. For production, Express serves the output of `npm run build`.

## Troubleshooting and limits

- **Port in use** — choose another local port. All clients for one project must use its single owner.
- **Workspace already owned** — inspect the hostname and PID in .kanban/runtime/owner.json. A short embedded call releases ownership automatically. A confirmed dead owner in the same Linux boot and PID namespace is recovered automatically. For older or unverifiable records, verify the recorded process has stopped and exclude concurrent starts before removing that record.
- **Validation failure** — use `mkanban validate --json` or Settings diagnostics to locate the file. Repair malformed input on disk. Existing task files are preserved.
- **Conflict** — refresh the current task and reconcile revisions. An expired reservation requires explicit recovery. A supervisor can reassign the task after recovery.
- **Storage** — use a local filesystem supporting hard links and same-directory atomic rename. Direct filesystem writes bypass coordination. MKanban can record the difference it observes and the time it sees it. A multi-file operation may succeed partially. Inspect its history and retry a plan with the same keys.
- **Trust** — clients with access to the workspace can read and alter project files. Supervisor and worker roles describe a workflow. They do not authenticate users. Use MKanban on a trusted local machine.

## Reference

- [CLI commands and exit codes](docs/cli.md)
- [REST endpoints and events](docs/api.md)
- [Data format and configuration](docs/data-format.md)
- [Runtime architecture and guarantees](docs/architecture.md)
- [Agent workflow](docs/agent-workflow.md)
- [MCP configuration, tools and planning](docs/mcp.md)
- [Workspace and per-task history](docs/history.md)

## Platform verification

The build, Chromium flows and global npm archive installation were exercised on Linux. Native Windows and macOS execution remain unverified. On either system, use the same npm commands from this guide, then start the installed CLI from a new temporary directory and check that its .kanban directory is created there. On Windows, use a local NTFS volume. On macOS, use a local APFS volume. Exit the server normally before deleting the temporary project.
