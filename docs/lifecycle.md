# Application lifecycle management

Open **Records** to maintain source documents and structured entities, **Lifecycle** for operational views, and **Projects → Portfolio** for cross-project supervision. A board can be used through stdio MCP with its browser closed. In **Settings → Lifecycle settings**, select the modules for the project. Ungrouped boards store their switches locally. Disabling a module retains its existing documents and historical data.

## Document and entity catalog

| Category | Sections |
| --- | --- |
| Project Management | Project briefs (BRIEF), charters, PMPs, risks, project decisions, change requests, RACI, stakeholders, budgets, communications, lessons learned, epics, features, releases, milestones and deliverables. |
| Engineering | SyRS, SRS, SAD, SDD, ADR, interfaces, API specifications, data dictionaries, technical debt, technical constraints and individual requirements. |
| Quality & Verification | Test plans, cases and results, V&V plans, nonconformities, reviews, acceptance criteria, Definition of Done, evidence and baselines. |
| Standards & Procedures | ISO, IEC and IEEE standards, regulations, SOPs, GSOPs, work instructions, policies, coding conventions and compliance assessments. |
| Knowledge Base | Glossary, guides, documentation, troubleshooting, meeting minutes, acquired knowledge and automation rules. |

Each record has a permanent prefix and number, Markdown body and content revision. A document such as an SRS holds the specification. An individually traceable requirement is a REQ record with its own acceptance criteria. A TC stores test steps and the expected result. A TR stores an observed outcome and execution date. Structured values live in each entity’s front matter under `attributes`. Section names, descriptions and custom categories are board-specific. The complete field names, choices and defaults are available through `alm_catalog`.

## Trace a requirement

1. Create a REQ in **Engineering** and enter its acceptance criteria. Create an SRS for the complete specification and link the REQ to it with `derives_from`.
2. From an SDD or task, add an `implements` relation to the REQ. A task may also implement an SDD which implements the requirement.
3. Link a TC to the REQ with `verifies`. After running the case, link its TR to the TC with `verifies` and record the outcome. **Lifecycle → Traceability** shows verification when every linked test case’s latest result is passing. Latest uses the execution date, followed by the record number for results on the same date.
4. Open **Network** to inspect direct links, cycles and orphans. **Impact analysis** follows downstream dependents to a chosen depth and shows a typed path for each affected element. **Task context** follows both directions and returns excerpts, linked revisions and the assignee.

Each typed relation has a `type` and target key. For example, an implementation task can contain `{"type":"implements","target":"record:REQ-0001"}`. Supported types are `depends_on`, `blocks`, `implements`, `verifies`, `derives_from`, `constrains`, `mitigates`, `references`, `supersedes` and `violates`. Existing same-type prerequisites and simple references retain their existing fields. The graph derives both directions from the source. It also recognizes Markdown links. Network cycle detection follows causal links and lists the participating nodes.

## Operational views

- **Risk register** computes likelihood × severity on two 1–5 scales. The matrix counts open and monitored risks. A score of 15 or more is critical. Link an action or task to the risk with `mitigates`; record the owner and response on the risk.
- **Releases** groups a REL’s version, planned and actual release dates, Markdown release notes and assigned tasks. Link MILE and DEL records to the release to include milestones and deliverables.
- **Kanban and Gantt** distinguish the board column (`status`) from `lifecycle_status`, `sprint`, `epic_id`, `feature_id`, `release_id` and the parent task. These dimensions can be filtered independently. WIP limits and leases still apply. The Gantt computes earliest and latest feasible dates in calendar days with finish-to-start dependencies, uses planned starts as earliest starts, and shows total float, critical work, dated milestones and actual finish variance. A milestone referencing a task can constrain its latest finish. Unscheduled prerequisites and cycles are reported separately.
- **Progress** reconstructs daily column counts and cumulative flow from the journal. Delivery velocity counts entries into completion by UTC week and assigned sprint, including a new delivery after a reopening. Lead time runs from creation to observed completion, cycle time from first observed active work to completion, and blocked time accumulates observed blocked intervals. Task timings describe the current observed lifecycle. The time filter selects the daily series and delivery events.
- **Resources** lists humans and AI agents, roles, skills, models, availability and responsibilities. Planned hours sum open assigned tasks’ `effort_hours`. Load compares that total with one week of declared capacity. **Agents** manages assignments and credentials. Its activity feed uses the resource ID as actor.
- **Projects → Portfolio** groups active boards and delivery totals by project, shows unavailable boards, and lets the operator set prerequisite projects and independently configure modules. The catalog rejects dependency cycles.
- **Compliance** associates a COMPL entity with its applicability, assessment, referenced standards, violations and evidence (EVID or TR). **Shared standards** reads a published pointer back to the source board. Sharing exposes the chosen record to other projects in the same local catalog. Edits take effect at the source. A missing or archived source is marked unavailable.
- **Overview** reports open and critical risks, requirement coverage, verification and releases delivered. Changing a source record updates the derived views.

## Revisions, approvals and baselines

Open **Document control** inside a record to compare revisions, submit it with a reason, review it, approve publication, mark it obsolete or reopen a draft. Review excludes contributors and the submitter. Approval also excludes the reviewer. An in-review or signed-off document must be reopened before editing. The history contains the operation, actor, reason and before/after fields. A baseline pins selected task and record revision hashes. Inspect its pins and compare each with the current version. Previously committed files and journal entries keep their revision identifiers.

In **Settings** enable independent approval when every publication and completion must follow its controlled transition. Existing boards keep their earlier direct publishing and movement behavior until this option is enabled. Four people or agents handle a task in this mode. Its creator hands it to a developer who reserves, implements and submits it. A reviewer calls `task_review` with a rationale. A fourth participant calls `task_approve`. In the task panel use **Record review** and **Approve** for the same transitions. This policy keeps the approvals module active until independent approval is turned off. Document review and approval enforce distinct identities whenever the corresponding workflow is used.

## Workflow rules and reservations

Publish a RULE record with an event, action and value. Events are `task.create`, `task.update`, `task.move`, `record.create` and `record.update`. An optional `when_status` limits the rule to a column or document status. Task actions add a tag, set priority, set lifecycle status or add a document reference. Record actions add a reference. Rules execute in ID order within the triggering write. The target records the applied rule IDs. Setting `enabled` to false or archiving the rule stops it. The rule engine does not execute user code.

Reservations use the workspace writer and expiring lease tokens. Secured MCP edits to reserved tasks require the holder and lease token. Availability, WIP and concurrency limits are checked before a claim.

## MCP operations

Pass the resolved `board_id` with workspace calls. Use `record_create` and revision-checked `record_update` or `record_delete` for documents, requirements, tests, risks, releases, assessments and rules. Inspect `record_section_list` or `alm_catalog` for a section’s attributes; send links using `relations`. Ordinary writes accept an optional `change_reason`. `plan_apply` accepts task dimensions and typed relations alongside stable plan keys.

| Area | MCP operations |
| --- | --- |
| Discovery and settings | `alm_catalog`, `alm_configure`, global `project_configure`, `portfolio_get` |
| Engineering and verification | `traceability_get`, `impact_analyze`, `context_build`, `project_graph`, `dashboard_get` |
| Delivery and capacity | `risk_register`, `release_list`, `resource_workload`, `gantt_get`, `progress_get` |
| Compliance | `standard_share`, `standard_list`, `compliance_get` |
| Document control | `document_control`, `document_versions`, `document_compare`, `baseline_create`, `document_submit`, `document_review`, `document_approve`, `document_obsolete`, `document_reopen` |
| Agents and automation | `agent_create`, `agent_update`, `agent_credential_issue`, `workflow_list`, `task_claim`, `task_submit`, `task_review`, `task_approve` and `history_list` |

For example, call `record_create` with `{"section":"RISK","title":"Export deadline","attributes":{"likelihood":4,"severity":5,"response":"Test the slowest board"}}`. After creating a mitigation task, add a `mitigates` relation to the returned record key. `risk_register` returns the score, matrix cell and task link from those two files.

## Local access

The browser, filesystem and local operator are trusted. Board MCP credentials can be enabled independently in Settings. Create profiles, assign permissions and issue a credential in **Agents**, then enable credential enforcement. A stdio host can inject `MKANBAN_AGENT_TOKEN`; an HTTP client supplies `credential` on board tool calls. Protected resource reads use the stdio host credential. With HTTP, use the corresponding credentialed read tool. Secrets are returned once when issued and only hashes are persisted. Rotation invalidates the previous credential.

A credential binds the activity actor to the profile ID. `read` and `write` authorize data operations. Review, approval and management require both the corresponding permission and the reviewer, approver or manager role. The local operator can issue the initial credential and recover access. **Projects → Portfolio → Catalog access** issues the distinct catalog manager credential for administrative catalog tools and portfolio reports. Pass `catalog_credential` or configure `MKANBAN_CATALOG_TOKEN` on stdio. Board discovery continues to expose board names and stable IDs in the local catalog. This access model does not isolate processes that already have write access to the project’s files.
