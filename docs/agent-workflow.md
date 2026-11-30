# Agent workflow

Choose the canonical coordination workspace and the registered agent ID assigned by the supervisor. Keep the same workspace when your implementation is in a different checkout. Reference .kanban/AGENTS.md from the project's root instructions to make that choice discoverable.

1. Inspect available work with `mkanban task list --available --agent WORKER --json`.
2. Claim one task atomically with `mkanban task claim-next --agent WORKER --json`. Save its id, token and expires_at. Assignment alone does not reserve work.
3. Read the Markdown, inspect the code, implement the requirements and run the requested checks. Renew before expiry. A failed claim, expired lease or conflicting token requires resolving ownership before continuing.
4. To edit the body, read its current revision, change a separate Markdown body file, then use `mkanban task edit ID --revision HASH --body-file notes.md --agent WORKER --token TOKEN`. Reconcile any revision conflict with the current contents.
5. Submit work with notes and test results. Report a blocker using the block operation and a reason, or release the reservation to return work to the queue.
6. The supervisor approves or rejects work under review. Rejection records feedback. Resolve a blocker or recover an expired lease explicitly before claiming again. Recovery leaves the assignment in place until a supervisor changes it.

A claim proves a reservation. Reviewers inspect code, deliverables and test evidence independently. Use CLI writes even when agents can read task files directly. Editing claim metadata or synchronizing independent copies of a board through Git bypasses coordinated checks.
