# Command line

Run commands inside the coordination project, or pass the global option `--workspace PATH`. The directory must exist. `--json` requests one JSON result on stdout. Errors go to stderr. Successful commands exit 0, conflicts exit 3 and other errors exit 1. Use `--help` on any command for its options.

| Command | Purpose |
| --- | --- |
| mkanban [serve] [--port PORT] [--no-open] | Initialize and start the loopback server |
| init | Initialize missing workspace files |
| mcp | Expose local project tools on stdio, including writes with the UI closed |
| skill / skill install [--directory ROOT] | Locate the planning skill or install it once for all DeepSeek Harness projects |
| history [--type TYPE] [--entity-id ID] [--source SOURCE] [--by NAME] [--calls] | Read a page of history with or without a running server |
| status / validate | Summarize project or return diagnostics |
| task list [--available] [--agent ID] [--status COLUMN] | List matching tasks |
| task show ID | Read the body, metadata and revision |
| task create --title TITLE [--template ID] [--status COLUMN] [--body-file FILE] | Create a task |
| task move ID --status COLUMN [--before ID] | Change position or column |
| task assign ID --agent AGENT | Set the intended worker |
| task edit ID --revision HASH --body-file FILE | Save a Markdown body |
| task delete ID [--revision HASH] | Delete an unreferenced, unclaimed task |
| task claim ID --agent AGENT / task claim-next --agent AGENT | Reserve a task and receive its ID, token and expiration |
| task renew ID --token TOKEN [--agent AGENT] | Extend a live lease |
| task release ID --token TOKEN | Release the reservation |
| task submit ID --token TOKEN [--notes TEXT] [--test-results TEXT] | Send work to review |
| task block ID --token TOKEN --reason TEXT | Record a blocker and release the claim |
| task resolve ID / task recover ID | Clear blocking reason or recover expired lease |
| task approve ID / task reject ID --reason TEXT | Decide a review |
| agent list / agent show ID / agent status ID | Inspect workers and their workload |
| agent add --id ID --name NAME | Register a worker |

Move, assign and delete accept an explicit revision. If omitted the CLI reads the current one before writing. Edit requires the revision you originally read. CLI task and agent mutations use the UI server. The MCP command handles all of its own tools with the UI open or closed. If a write times out, inspect current state before retrying. For a structured list, use `mkanban task list --available --json` and read the tasks array. Claim-next ranks by priority, due date, position and ID.

Use `--actor NAME` or `MKANBAN_ACTOR` to set the author of coordinated changes. History accepts `--limit` and `--before` for pagination. The plain `skill` command prints the bundled SKILL.md path. `skill install` honors `DSH_HOME` and preserves a customized skill already present at the destination.
