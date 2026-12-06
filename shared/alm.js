export const categories = [
  'Project Management',
  'Engineering',
  'Quality & Verification',
  'Standards & Procedures',
  'Knowledge Base'
]
export const relationTypes = [
  'depends_on',
  'blocks',
  'implements',
  'verifies',
  'derives_from',
  'constrains',
  'mitigates',
  'references',
  'supersedes',
  'violates'
]
export const moduleNames = [
  'traceability',
  'impact',
  'risks',
  'releases',
  'resources',
  'portfolio',
  'compliance',
  'control',
  'context',
  'automation',
  'approvals'
]
export const permissions = ['read', 'write', 'review', 'approve', 'manage']
export const taskDimensions = [
  'lifecycle_status',
  'sprint',
  'feature_id',
  'release_id',
  'epic_id',
  'parent_id'
]
export const dimensionSections = { feature_id: 'FEAT', release_id: 'REL', epic_id: 'EPIC' }
export const roleOptions = ['author', 'developer', 'reviewer', 'approver', 'manager']
export const workflowEvents = ['task.create', 'task.move', 'task.update', 'record.create', 'record.update']
export const workflowActions = ['add_tag', 'set_priority', 'set_lifecycle', 'add_reference']

// Field definitions drive validation, the web form and MCP discovery.
const field = (type, label, options = {}) => ({ type, label, ...options })
const choice = (label, choices) => field('choice', label, { choices })
const text = (label) => field('text', label)
const date = (label) => field('date', label)
const score = (label) => field('integer', label, { min: 1, max: 5, default: 1 })
const definitions = [
  [
    ['BRIEF', 'Project briefs'],
    ['CHARTER', 'Project charters'],
    ['PMP', 'Project management plans'],
    [
      'RISK',
      'Risk register',
      'risk',
      {
        likelihood: score('Likelihood'),
        severity: score('Severity'),
        response: text('Mitigation plan'),
        owner: text('Risk owner'),
        state: choice('Risk state', ['open', 'monitoring', 'closed'])
      }
    ],
    ['DEC', 'Project decisions', 'decision'],
    ['CHANGE', 'Change requests'],
    ['RACI', 'Responsibility matrices'],
    ['STAKE', 'Stakeholders'],
    ['BUDGET', 'Budgets'],
    ['COMM', 'Communication plans'],
    ['RETRO', 'Lessons learned'],
    [
      'REL',
      'Releases',
      'release',
      {
        version: text('Version'),
        target_date: date('Target date'),
        actual_date: date('Released on'),
        state: choice('Release state', ['planned', 'in_progress', 'released'])
      }
    ],
    [
      'MILE',
      'Milestones',
      'milestone',
      { target_date: date('Planned date'), actual_date: date('Actual date') }
    ],
    [
      'DEL',
      'Deliverables',
      'deliverable',
      { due_date: date('Due date'), state: choice('Delivery state', ['planned', 'ready', 'delivered']) }
    ],
    ['EPIC', 'Epics', 'epic'],
    ['FEAT', 'Features', 'feature']
  ],
  [
    ['SYRS', 'System requirements specifications'],
    [
      'REQ',
      'Individual requirements',
      'requirement',
      {
        acceptance: text('Acceptance criteria'),
        level: choice('Requirement level', ['system', 'software']),
        priority: choice('Priority', ['normal', 'high', 'critical'])
      }
    ],
    ['ICD', 'Interface control documents'],
    ['API', 'API specifications'],
    ['DATA', 'Data dictionaries'],
    ['DEBT', 'Technical debt'],
    ['CONST', 'Technical constraints']
  ],
  [
    ['TPLAN', 'Test plans'],
    ['TC', 'Test cases', 'test_case', { steps: text('Test steps'), expected: text('Expected result') }],
    [
      'TR',
      'Test results',
      'test_result',
      {
        outcome: choice('Outcome', ['not_run', 'passed', 'failed', 'blocked']),
        executed_on: date('Executed on'),
        evidence: text('Evidence location')
      }
    ],
    ['VVP', 'Verification and validation plans'],
    ['NC', 'Nonconformities'],
    ['REVIEW', 'Reviews'],
    ['AC', 'Acceptance criteria'],
    ['DOD', 'Definition of Done'],
    ['EVID', 'Evidence', 'evidence', { location: text('Evidence location') }],
    ['BASE', 'Document baselines', 'baseline']
  ],
  [
    ['ISO', 'ISO standards'],
    ['IEC', 'IEC standards'],
    ['IEEE', 'IEEE standards'],
    ['REG', 'Regulations'],
    ['SOP', 'Standard operating procedures'],
    ['GSOP', 'Global standard operating procedures'],
    ['WI', 'Work instructions'],
    ['POL', 'Policies'],
    ['CODE', 'Coding conventions'],
    [
      'COMPL',
      'Compliance requirements',
      'compliance',
      {
        applicability: choice('Applicability', ['applicable', 'not_applicable', 'under_assessment']),
        assessment: choice('Assessment', ['unassessed', 'compliant', 'partial', 'noncompliant']),
        owner: text('Compliance owner')
      }
    ]
  ],
  [
    ['GLOSS', 'Glossary'],
    ['GUIDE', 'Guides'],
    ['DOC', 'Documentation'],
    ['TROUBLE', 'Troubleshooting'],
    ['MIN', 'Meeting minutes'],
    ['KB', 'Acquired knowledge'],
    [
      'RULE',
      'Workflow rules',
      'workflow',
      {
        event: choice('Event', workflowEvents),
        action: choice('Action', workflowActions),
        value: text('Action value'),
        when_status: text('Only for status or column'),
        enabled: field('boolean', 'Enabled', { default: true })
      }
    ]
  ]
]
export const extraSections = definitions.flatMap((rows, index) =>
  rows.map(([id, name]) => ({ id, name, description: '', category: categories[index] }))
)
const types = new Map(
  definitions.flatMap((rows, i) =>
    rows.map(([id, name, kind, fields]) => [
      id,
      {
        name,
        category: categories[i],
        kind: kind ?? (i === 3 ? 'standard' : 'document'),
        fields: fields ?? {}
      }
    ])
  )
)
for (const id of ['ADR', 'SAD', 'SDD', 'SRS'])
  types.set(id, { category: categories[1], kind: id === 'ADR' ? 'decision' : 'document', fields: {} })
export function recordType(id) {
  return types.get(id) ?? { category: categories[4], kind: 'document', fields: {} }
}
export function categoryOf(section) {
  return section.category ?? recordType(section.id).category
}
export function isStandardSection(section) {
  return (
    section &&
    (recordType(section.id).kind === 'standard' ||
      (categoryOf(section) === categories[3] && recordType(section.id).kind === 'document'))
  )
}
export function enabledModules(overrides = {}) {
  return Object.fromEntries(moduleNames.map((name) => [name, overrides[name] !== false]))
}
export const moduleForSection = {
  RISK: 'risks',
  REL: 'releases',
  MILE: 'releases',
  DEL: 'releases',
  COMPL: 'compliance',
  BASE: 'control',
  RULE: 'automation'
}
export function fieldDefaults(section) {
  return Object.fromEntries(
    Object.entries(recordType(section).fields).flatMap(([key, spec]) =>
      spec.default !== undefined || spec.choices ? [[key, spec.default ?? spec.choices[0]]] : []
    )
  )
}
export function riskFactors(record) {
  const scale = (value) => (Number.isInteger(value) && value >= 1 && value <= 5 ? value : 1)
  const likelihood = scale(record.attributes?.likelihood),
    severity = scale(record.attributes?.severity)
  return { likelihood, severity, score: likelihood * severity }
}
export function sectionModule(section) {
  return moduleForSection[section] ?? (recordType(section).kind === 'standard' ? 'compliance' : null)
}
