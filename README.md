# MKanban

MKanban coordinates coding agents through Markdown files in your project. A human can plan work on the Kanban board, schedule it in the Gantt view, register agents, and review submitted tasks. An agent can inspect the same files and reserve work from a terminal. Both interfaces use one local server for mutations. The application runs without accounts, model integrations or network services.

## Install and run

Use Node.js 22.12 or later and npm. From this source checkout:

```sh
npm ci
npm run build
npm link
```

From the directory containing the project you want to manage, run:

```sh
mkanban
```

The command initializes missing files in the current directory, binds the server to 127.0.0.1:7331 and opens a browser. Keep the process running while people and agents are making changes. To select an existing directory explicitly or run headless, use:

```sh
mkanban --workspace /path/to/project --port 8080 --no-open
```

To distribute a local npm archive, run `npm pack` in the source checkout. Install the resulting archive with `npm install -g ./mkanban-1.1.0.tgz`. The package ships the built interface, icons and fonts.

## First task

1. Open **Agents**, register a worker, and note its immutable ID. Skills describe the worker for humans.
2. On **Kanban**, choose **Add task** in **To Do**. Give it a title and optionally select a template. Write acceptance checks in its Markdown body. Select dependencies in the editor.
3. Run `mkanban task claim-next --agent WORKER --json` in the same workspace. Save the returned task ID and token. Use `mkanban task show ID --json` to retrieve the body, metadata and revision.
4. After implementing and testing the task, run `mkanban task submit ID --token TOKEN --test-results "Results of your tests"`. The supervisor can approve the task from its detail panel. This unlocks tasks waiting for its completion.

Use **Gantt** to view tasks with both dates. Drag a bar or its edge to change dates, or open the task to type precise values. Schedule warnings identify prerequisite dates that overlap. **Overview** reports counts, completion, points and agent workloads from the current files. **Settings** manages column order, WIP limits, lease duration, templates and appearance.

## Workspace and coordination

Each task lives at `.kanban/tasks/<id>.md`. Its YAML front matter holds the title, column ID, position, dates, references and reservation. Its Markdown body holds requirements, notes and acceptance criteria. Moving a card updates its fields in place. The ordered columns in `board.json` define the workflow. The agents in `agents.json` define assignees and concurrency limits.

One server owns the workspace. It serializes coordinated writes, checks file revisions, and enforces dependency, WIP and reservation rules. External file edits appear in the interface. A stale draft must be reconciled before saving. Use the CLI or REST API for moves, assignments, claims and edits shared between agents.

Version the board, agents, tasks, templates and generated agent guide. Runtime discovery and temporary files are ignored by the generated .kanban/.gitignore. For multiple Git worktrees, choose one canonical workspace and pass its path to every agent. Git operations can exchange history. Only the running coordination server arbitrates simultaneous claims.

## Development

Run `npm test` for the Vitest unit and integration suites. For browser testing, install Chromium with `npx playwright install chromium`, then run `npm run test:e2e`. To use a system browser, set `MKANBAN_CHROMIUM` to its executable path. Tests create private temporary projects.

For UI hot reload, start the CLI on its default port in a scratch project, run `npm run dev` in the source checkout, and use Vite at 127.0.0.1:5173. For production, Express serves the output of `npm run build`.

## Troubleshooting and limits

- **Port in use** — choose another local port. All clients for one project must use its single owner.
- **Workspace already owned** — check the hostname and PID in .kanban/runtime/owner.json. Stop the live owner normally. After a crash, verify the recorded server has stopped and exclude concurrent starts before manually removing the stale record.
- **Validation failure** — use `mkanban validate --json` or Settings diagnostics to locate the file. Repair malformed input on disk. Existing task files are preserved.
- **Conflict** — refresh the current task and reconcile revisions. An expired reservation requires explicit recovery. A supervisor can reassign the task after recovery.
- **Storage** — use a local filesystem supporting hard links and same-directory atomic rename. Direct filesystem writers bypass the server queue. Multi-file changes can partially succeed. Inspect reported results and retry. Large boards incur full snapshot reads.
- **Trust** — clients with access to the workspace can read and alter project files. Supervisor and worker roles describe a workflow. They do not authenticate users. Use MKanban on a trusted local machine.

## Reference

- [CLI commands and exit codes](docs/cli.md)
- [REST endpoints and events](docs/api.md)
- [Data format and configuration](docs/data-format.md)
- [Runtime architecture and guarantees](docs/architecture.md)
- [Agent workflow](docs/agent-workflow.md)

## Platform verification

The build, Chromium flows and global npm archive installation were exercised on Linux. Native Windows and macOS execution remain unverified. On either system, use the same npm commands from this guide, then start the installed CLI from a new temporary directory and check that its .kanban directory is created there. On Windows, use a local NTFS volume. On macOS, use a local APFS volume. Exit the server normally before deleting the temporary project.

## Model Context Protocol

Connect a local MCP client using `mkanban mcp --workspace /absolute/path/to/project` over standard input/output. Start the project's normal coordination server for mutations. MCP clients share reservations, revisions and limits with CLI and browser clients. See the [MCP configuration, tools, resources and examples](docs/mcp.md).
