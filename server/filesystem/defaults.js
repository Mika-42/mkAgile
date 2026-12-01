export function defaultBoard(name) {
  const columns = [
    ['backlog', 'Backlog', '#64748b', 'pending'],
    ['todo', 'To Do', '#3b82f6', 'pending'],
    ['in_progress', 'In Progress', '#f59e0b', 'active'],
    ['blocked', 'Blocked', '#ef4444', 'blocked'],
    ['review', 'Review', '#8b5cf6', 'review'],
    ['done', 'Done', '#22c55e', 'completed']
  ]
  return {
    schema_version: 1, name, description: '', default_claim_minutes: 60,
    columns: columns.map(([id, name, color, kind]) => ({
      id, name, color, kind, claimable: id === 'todo', wip_limit: kind === 'active' ? 3 : null
    }))
  }
}

const sections = {
  feature: ['Objective', 'Context', 'Requirements', 'Constraints', 'Implementation Notes', 'Acceptance Criteria', 'Test Plan', 'Agent Notes', 'Deliverables'],
  bug: ['Observed Behavior', 'Expected Behavior', 'Steps to Reproduce', 'Root Cause', 'Acceptance Criteria', 'Regression Tests', 'Agent Notes'],
  refactoring: ['Objective', 'Existing Design', 'Proposed Changes', 'Compatibility Constraints', 'Acceptance Criteria', 'Test Plan', 'Agent Notes']
}

export function defaultTemplates() {
  return Object.entries(sections).map(([type, headings]) => ({
    id: type, metadata: { type, priority: 'none' },
    body: headings.map(heading => '## ' + heading + '\n').join('\n')
  }))
}

export const agentInstructions = `# Working with MKanban

Use this directory as the project's canonical coordination board. When working
in a different Git worktree, pass the absolute canonical project directory
with the global option \`--workspace\` on every command. Git stores history.
The running server arbitrates reservations.

## Data and commands

Read tasks at \`.kanban/tasks/<id>.md\`. The filename matches the immutable
task ID. YAML front matter describes title, type, status (column ID),
priority, assignee, story points, dates, dependencies, tags, position,
timestamps, optional sprint, blocking reason and claim. The Markdown body
describes the work. The checkboxes under Acceptance Criteria track progress.
Consult board.json for column meanings and agents.json for registered IDs.

Use \`mkanban --help\` and \`mkanban task --help\` for command options. Add
\`--json\` for machine-readable output. Check the exit code and stderr on error.
The supervisor runs \`mkanban serve\` in the canonical workspace. Use its API or
CLI for coordinated mutations, including assignment and dependency changes.
Editing files directly bypasses concurrency checks.

## MCP clients

Connect using the stdio command mkanban mcp --workspace PATH. Read
mkanban://workspace/guide for these instructions and discover tool schemas
with tools/list. Use claim_next, task_renew and task_submit for the same
reservation lifecycle as the CLI. Keep the coordination server running.

## Claim, implement and review

1. Look up your registered ID with \`mkanban agent list --json\`.
2. Run \`mkanban task list --available --agent AGENT --json\`.
   A compatible assignment and completed dependencies are prerequisites.
3. Run \`mkanban task claim-next --agent AGENT --json\` or
   \`mkanban task claim ID --agent AGENT --json\`. Save the returned ID,
   token and expiry. Start work only after a successful claim. Respect
   conflicting claims, WIP limits and the agent's maximum concurrency.
4. Read the file, inspect the existing implementation, satisfy the acceptance
   criteria and run the specified tests. Record implementation notes and test
   results when submitting the task. Use the task API with its latest revision
   for other edits. Reconcile revision conflicts before retrying.
5. Renew before expiry using \`mkanban task renew ID --agent AGENT --token TOKEN\`.
   Never modify another session's claim. After expiry, contact the supervisor
   for explicit recovery. Use the new token only after a new successful claim.
6. If blocked, use \`mkanban task block ID --token TOKEN --reason "..."\`.
   To relinquish unstarted work use \`mkanban task release ID --token TOKEN\`.
7. Submit implemented and tested work with \`mkanban task submit ID --token TOKEN\`.
   Submission releases the claim. The supervisor reviews the result and approves
   or rejects with a reason. Approve your own work only with explicit supervisor
   authorization. Select another available task after submission.

To direct repository-level tools here, add a reference such as
“Read and follow .kanban/AGENTS.md for task coordination” to the repository's
AGENTS.md. MKanban generates instructions only in its own data directory.
`
