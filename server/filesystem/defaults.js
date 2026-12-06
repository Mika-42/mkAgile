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

// SHA-256 of previously shipped guides. Preserve locally edited guides.
export const previousGuideRevisions = new Set([
  '1a74fed111ccf3ae0e0f791b487d2be3aedf57cc907e9f14f41de1bf805b740d',
  'ee517471bd6e1eb07e7be8c21ad3bdf7074998ab626fe493b9639d6e2d74c931',
  '63b8efedbd57970401f611e5b245594fb40cbfa2e61ac4b13cea5c0405eee202',
  '026dec0bc010ae77bb772e2b267054663c108506148f02c5364a074b7d8a540d',
  '99422890557ccb8865d07ac0551701d09bfe4366be1339770152594af6314742',
  '8ed7744857e1c92c571a7e60620a6d5bc99e628e4c8877fbfdbbe974e492f5ca',
  '610171a5ae797b949acd1f2303961f86400f5c83483809baf8895ce86401daff'
])

export const agentInstructions = `# Working with MKanban

Use this project's board for task coordination. Connect the host to the stdio
command \`mkanban mcp\`. Use board_resolve with the requested board name or
the board_id in .kanban/identity.json. Pass the returned board_id on each
workspace call. Planning, writes and claims work with the UI closed.
Humans can run \`mkanban --board "<board name>"\` for a live view.

## Data and commands

Read tasks at \`.kanban/tasks/<id>.md\`. The filename matches the immutable
task ID. YAML front matter describes title, type, status (column ID),
priority, assignee, story points, dates, dependencies, tags, position,
timestamps, optional sprint, blocking reason and claim. The Markdown body
describes the work. The checkboxes under Acceptance Criteria track progress.
Consult board.json for column meanings and agents.json for registered IDs.

Use \`mkanban --help\` and \`mkanban task --help\` for command options. Add
\`--json\` for machine-readable output. Check the exit code and stderr on error.
Use MCP tools for coordinated mutations and named history. The REST API and
ordinary CLI task writes can also use an open UI server. Direct file edits
are recorded at observation time with an unknown author.

## MCP clients

Discover tool schemas with tools/list. Use board_list to find existing
boards and board_create to create a named board in the local catalog.
Check the board_id and name with workspace_status. Use the same board_id
across worktrees. A pinned connection already targets its board and exposes
its guide at mkanban://workspace/guide.
Provide your stable name as as_actor. Use /plan-kanban to turn a brief into
tasks with acceptance criteria and dependencies. Use plan_apply with stable
plan and task keys for retries. Use history_list to inspect changes.

Discover document sections with record_section_list. Use record_list with
ADR for decisions, SAD for architecture, SDD for detailed design or SRS
for requirements. Read a document by ID with record_get. Use project_graph
to inspect all Markdown connections and blockers. Link a task or record to
another document through its references array, using the target node key.
Schedule tasks with task_schedule and inspect the same dates with gantt_get.
Read progress_get for daily scope, completed and remaining work. Use
record_create with the chosen section and record_update with the document's
last-read revision to edit it. SAD, SDD and SRS start as drafts and can be
published or archived.
For an ADR, explain each decision status change with a rationale.
Link prerequisites by their record IDs. Query history_list with type "record"
and the document ID to see who changed it and what they edited.

## Lifecycle planning

Use alm_catalog to discover this project's enabled modules and structured
record fields. Store an individual requirement as REQ and a test case as
TC. Use a typed implements relation from a design or implementation task
to the requirement, and verifies from the test case to the requirement.
Use traceability_get for coverage, impact_analyze for affected elements
and context_build for the selected task. Capture observed results as TR.
Read risk_register, compliance_get, release_list and resource_workload
when planning their respective work. Reuse catalog standards by their
stable standard key. Separate authorship, review and approval when
publishing controlled documents. Use document_compare for changes and
baseline_create for a fixed set of revisions.

## Claim, implement and review

1. Look up your registered ID with agent_list.
2. Call task_list with available=true and your agent ID.
   A compatible assignment and completed dependencies are prerequisites.
3. Use claim_next or task_claim with your agent ID. Save the returned ID,
   token and expiry. Start work only after a successful claim. Respect
   conflicting claims, WIP limits and the agent's maximum concurrency.
4. Read the file, inspect the existing implementation, satisfy the acceptance
   criteria and run the specified tests. Record implementation notes and test
   results when submitting the task. Use task_update with its latest revision
   for other edits. Reconcile revision conflicts before retrying.
5. Renew before expiry using task_renew with your agent ID and token.
   Never modify another session's claim. After expiry, contact the supervisor
   for explicit recovery. Use the new token only after a new successful claim.
6. If blocked, use task_block with your token and the reason.
   To relinquish unstarted work use task_release with your token.
7. Submit implemented and tested work with task_submit and your token.
   Submission releases the claim. With independent approval enabled a different
   developer implements the task, a reviewer uses task_review with a rationale,
   and a fourth participant uses task_approve. Use task_reject for changes.
   Select another available task after submission.

To direct repository-level tools here, add a reference such as
“Read and follow .kanban/AGENTS.md for task coordination” to the repository's
AGENTS.md. MKanban generates instructions only in its own data directory.
`
