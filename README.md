# MKanban

MKanban keeps a Kanban board and its change history in your project. An agent can turn a brief into a board, reserve work and edit tasks over local MCP, with the browser closed and without an internet connection. Open the interface at any time to see the same tasks, follow live changes and review who changed each property.

## Install and run

Use Node.js 22.12 or later and npm. From this source checkout:

```sh
npm ci
npm run build
npm link
```

For DeepSeek Harness, install the planning skill once. Keep the existing stdio connection configured with command `mkanban` and argument `mcp`.

```sh
mkanban skill install
```

In the project session, enter `/plan-kanban Plan the release from the brief in README.md`. The agent inspects the project and saves tasks, acceptance criteria and dependencies. Its first workspace call initializes the board. The same setup works across projects. See the [MCP guide](docs/mcp.md).

To see the board or watch the agent working, run this in the project directory.

```sh
mkanban
```

The command opens the browser and serves the live interface on 127.0.0.1:7331 by default. Opening it again reuses the running workspace. Closing the server returns MCP to embedded operation. To select another directory or port, use the global options.

```sh
mkanban --workspace /path/to/project --port 8080 --no-open
```

To distribute a local npm archive, run `npm pack` in the source checkout. Install it with `npm install -g ./mkanban-1.2.0.tgz`. The package ships the built interface, fonts and planning skill. After upgrading, reconnect the MCP server in the host and restart any UI process from the previous version once.

## First task

1. Open **Agents**, register a worker, and note its immutable ID. Skills describe the worker for humans.
2. On **Kanban**, choose **Add task** in **To Do**. Give it a title and optionally select a template. Write acceptance checks in its Markdown body. Select dependencies in the editor.
3. Run `mkanban task claim-next --agent WORKER --json` in the same workspace. Save the returned task ID and token. Use `mkanban task show ID --json` to retrieve the body, metadata and revision.
4. After implementing and testing the task, run `mkanban task submit ID --token TOKEN --test-results "Results of your tests"`. The supervisor can approve the task from its detail panel. This unlocks tasks waiting for its completion.

On the board, choose **Add column** after the last column, enter a name and press Enter. You can type the next column name immediately. **New column** in the toolbar opens the same field on a wide board.

Use **Gantt** to view tasks with both dates. Drag a bar or its edge to change dates, or open the task to type precise values. Schedule warnings identify prerequisite dates that overlap. **Overview** reports counts, completion, points and agent workloads from the current files. **Settings** manages column order, WIP limits, lease duration, templates and appearance.

## Workspace and coordination

Each task lives at `.kanban/tasks/<id>.md`. Its YAML front matter holds the title, column ID, position, dates, references and reservation. Its Markdown body holds requirements, notes and acceptance criteria. Moving a card updates its fields in place. The ordered columns in `board.json` define the workflow. The agents in `agents.json` define assignees and concurrency limits.

One process at a time owns coordinated writes. The open UI server accepts them on loopback. With the UI closed, the MCP tool acquires ownership for the duration of the call and operates directly on the same files. Both paths check revisions, dependencies, WIP and reservation limits. Use **History** for the workspace journal or open **Task history** on a card for its property changes. [History and attribution](docs/history.md)

Version the board, agents, tasks, templates, history directory and generated agent guide. The generated .kanban/.gitignore excludes runtime discovery and temporary files. When several Git worktrees share a single board, point participating agents at its canonical directory. Their shared workspace lock arbitrates claims.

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
