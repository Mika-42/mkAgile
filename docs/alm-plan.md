# ALM implementation plan

The CLI, web server and both MCP transports already share the workspace writer, Markdown revisions, journal and board identity. The project directory owns cross-board settings. Before this change, the graph exposed dependencies and references, scheduling used planned dates, and progress counted scope and completion. ALM extends those entry points.

| ID | Deliverable and acceptance criterion | Points | Priority | Depends on |
| --- | --- | ---: | --- | --- |
| A01 | Group record types into five categories. An older board retains its custom sections, document IDs and revisions. | 3 | High | — |
| A02 | Store a requirement, risk and test case individually. Reject invalid attributes and stale edits. | 3 | High | A01 |
| A03 | Link entities with typed relations. The matrix, impact view and task context can explain the same link. | 5 | High | A02 |
| A04 | Calculate risk scores and mitigation links from the register. A changed likelihood updates the matrix. | 2 | High | A03 |
| A05 | Model releases, milestones, epics and task dimensions independently. A board move retains all assignments. | 3 | High | A02 |
| A06 | Calculate the critical path and float, show milestones and compare actual and planned dates. | 3 | High | A05 |
| A07 | Reconstruct flow, delivery velocity, lead time, cycle time and blocked time from observed history. | 5 | Medium | A05 |
| A08 | Share a standard by stable identity. Two projects read the same revision and can associate applicability and evidence. | 5 | High | A03 |
| A09 | Configure modules and dependencies per project. Portfolio totals identify inaccessible boards. | 3 | High | A08 |
| A10 | Track human and agent profiles, capacity, workload, roles and permissions. A constrained agent cannot perform an unauthorized write. | 5 | High | A03 |
| A11 | Review and approve documents with different identities. Enable distinct task creators, developers, reviewers and approvers. Compare revisions and capture an immutable baseline. | 5 | High | A10 |
| A12 | Run bounded event rules and preserve exclusive task leases. Verify changes and explanations through the journal. | 3 | High | A10 |
| A13 | Expose the reports and operations in the web UI and MCP. Run the bundled planning skill against a closed board and verify that retrying preserves its tasks and requirement links. | 5 | High | A04, A06, A07, A09, A11, A12 |
