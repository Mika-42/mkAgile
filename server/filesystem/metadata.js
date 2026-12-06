import { validateAttributes, validateDimensions, validateProfile, validateRelations, validateSectionCategory } from '../alm-validation.js'
import { error, isDate } from './values.js'
import matter from 'gray-matter'
import yaml from 'js-yaml'
import { createHash } from 'node:crypto'
import { recordIdPattern, sectionIdPattern, originalDefaultSections, sectionOf, statusesFor, referencePattern } from '../../shared/records.js'

export { error, isDate } from './values.js'

function requireField(condition, message) {
  if (!condition) throw error(422, 'INVALID_METADATA', message)
}

const record = value => value != null && typeof value === 'object' && !Array.isArray(value)
const filled = value => typeof value === 'string' && value.trim().length > 0
const strings = value => Array.isArray(value) && value.every(filled)
const color = value => typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value)
const positiveInt = value => Number.isSafeInteger(value) && value > 0
const types = ['feature', 'bug', 'refactoring', 'documentation', 'test', 'research', 'chore']
const priorities = ['none', 'low', 'medium', 'high', 'critical']
const kinds = ['pending', 'active', 'blocked', 'review', 'completed', 'cancelled']

export function validateId(id) {
  requireField(typeof id === 'string' && /^[a-z0-9][a-z0-9_-]{0,127}$/i.test(id)
    && !/^(con|prn|aux|nul|(?:com|lpt)[0-9])$/i.test(id), 'Invalid identifier.')
  return id
}



function utc(value) {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d+)?(?:Z|\+00:00)$/.test(value)
    && isDate(value.slice(0, 10)) && Number.isFinite(Date.parse(value))
}

// Limit expansion of aliases before returning file data to JSON clients.
function validateTree(value) {
  let count = 0
  const path = new Set()
  function visit(node, depth) {
    requireField(++count <= 50000 && depth <= 48, 'Metadata is too complex.')
    if (node == null || typeof node === 'string' || typeof node === 'boolean') return
    if (typeof node === 'number') return requireField(Number.isFinite(node), 'Invalid number in metadata.')
    requireField(typeof node === 'object' && !path.has(node), 'Invalid recursive metadata.')
    path.add(node)
    for (const [key, child] of Object.entries(node)) {
      requireField(!['__proto__', 'constructor', 'prototype'].includes(key), 'Unsafe metadata key.')
      visit(child, depth + 1)
    }
    path.delete(node)
  }
  visit(value, 0)
}

function uniqueIds(items, name) {
  const ids = items.map(item => validateId(item.id))
  requireField(new Set(ids).size === ids.length, `Duplicate ${name} identifier.`)
}

export function validateBoard(board) {
  validateTree(board)
  requireField(record(board) && board.schema_version === 1, 'Unsupported board schema_version.')
  requireField(filled(board.name) && (board.description == null || typeof board.description === 'string'), 'Invalid board name or description.')
  // Old board files with an explicit list only had to declare the original sections.
  const sections = board.record_sections ?? originalDefaultSections
  requireField(Array.isArray(sections) && sections.every(s => record(s) && typeof s.id === 'string' &&
    sectionIdPattern.test(s.id) && filled(s.name) && typeof s.description === 'string'), 'Invalid record section.')
  for (const section of sections) validateSectionCategory(section.category)
  uniqueIds(sections, 'section')
  requireField(originalDefaultSections.every(({id}) => sections.some(s => s.id === id)), 'Keep the ADR and SAD sections.')
  requireField(board.default_claim_minutes == null || positiveInt(board.default_claim_minutes), 'default_claim_minutes must be a positive integer.')
  requireField(Array.isArray(board.columns) && board.columns.every(record), 'columns must be an array of objects.')
  uniqueIds(board.columns, 'column')
  for (const column of board.columns) {
    requireField(filled(column.name) && color(column.color), 'Invalid column name or color.')
    requireField(kinds.includes(column.kind), 'Unknown column kind.')
    requireField(typeof column.claimable === 'boolean', 'claimable must be a boolean.')
    requireField(column.wip_limit == null || positiveInt(column.wip_limit), 'wip_limit must be null or a positive integer.')
  }
  for (const kind of ['pending', 'active', 'completed']) {
    requireField(board.columns.some(column => column.kind === kind), `A ${kind} column is required.`)
  }
  return board
}

export function validateAgents(agents) {
  validateTree(agents)
  requireField(Array.isArray(agents) && agents.every(record), 'agents must be an array of objects.')
  uniqueIds(agents, 'agent')
  for (const agent of agents) {
    validateProfile(agent)
    requireField(filled(agent.name) && color(agent.color), 'Invalid agent name or color.')
    requireField(agent.description == null || typeof agent.description === 'string', 'Invalid agent description.')
    requireField(strings(agent.skills) && positiveInt(agent.max_concurrent_tasks), 'Invalid agent skills or concurrency limit.')
  }
  return agents
}

export function validateTask(task) {
  validateTree(task)
  requireField(record(task), 'Task metadata must be an object.')
  validateDimensions(task)
  validateId(task.id)
  validateId(task.status)
  validateReferences(task.references)
  requireField(filled(task.title) && types.includes(task.type) && priorities.includes(task.priority), 'Invalid task title, type or priority.')
  requireField(Number.isFinite(task.position), 'position must be a finite number.')
  requireField(strings(task.tags) && strings(task.dependencies), 'tags and dependencies must be arrays of strings.')
  task.dependencies.forEach(validateId)
  requireField(new Set(task.dependencies).size === task.dependencies.length, 'Duplicate dependency.')
  requireField(utc(task.created_at) && utc(task.updated_at), 'created_at and updated_at must be UTC timestamps.')
  if (task.assignee != null) validateId(task.assignee)
  requireField(task.story_points == null || Number.isFinite(task.story_points) && task.story_points >= 0, 'story_points must be non-negative.')
  for (const key of ['start_date', 'due_date']) requireField(task[key] == null || isDate(task[key]), `Invalid ${key}. Use YYYY-MM-DD.`)
  requireField(!task.start_date || !task.due_date || task.due_date >= task.start_date, 'due_date precedes start_date.')
  for (const key of ['blocked_reason', 'sprint']) requireField(task[key] == null || typeof task[key] === 'string', `Invalid ${key}.`)
  if (task.claim != null) {
    const claim = task.claim
    requireField(record(claim), 'Invalid claim.')
    validateId(claim.agent_id)
    requireField(claim.agent_id === task.assignee && filled(claim.token) && utc(claim.claimed_at) && utc(claim.expires_at)
      && Date.parse(claim.expires_at) > Date.parse(claim.claimed_at), 'Invalid claim owner, token or lease dates.')
  }
  return task
}

export function validateReferences(references) {
  if (references === undefined) return
  requireField(Array.isArray(references) && references.every(key => typeof key === 'string' && referencePattern.test(key))
    && new Set(references).size === references.length, 'Use distinct typed project references such as record:ADR-0001.')
}

export function validateRecord(adr) {
  validateTree(adr)
  requireField(record(adr) && recordIdPattern.test(validateId(adr.id)), 'Expected a record ID such as ADR-0001 or SAD-0001.')
  const section = sectionOf(adr)
  validateAttributes(section, adr.attributes)
  validateRelations(adr.relations)
  requireField(section === adr.id.split('-')[0], 'The section must match the record ID.')
  requireField(filled(adr.title), 'Provide a record title.')
  requireField(!('dependents' in adr), 'dependents is computed from other records.')
  requireField(Object.hasOwn(statusesFor(section), adr.status), 'Invalid status for this record section.')
  requireField(section === 'ADR' ? filled(adr.rationale) : adr.rationale == null || typeof adr.rationale === 'string', 'Invalid record rationale.')
  validateReferences(adr.references)
  requireField(Array.isArray(adr.dependencies) && adr.dependencies.every(id =>
    typeof id === 'string' && recordIdPattern.test(id)), 'Dependencies must be record IDs.')
  requireField(new Set(adr.dependencies).size === adr.dependencies.length, 'Each record dependency must be unique.')
  requireField(utc(adr.created_at) && utc(adr.updated_at), 'Invalid record timestamps.')
  return adr
}

// Only a literal YAML delimiter is accepted. Never let a Markdown document
// select a gray-matter language engine. Keep the original body bytes intact.
const yamlEngine = {
  parse: source => yaml.load(source, { schema: yaml.JSON_SCHEMA }),
  stringify: data => yaml.dump(data, { schema: yaml.JSON_SCHEMA, noRefs: true, lineWidth: -1, forceQuotes: true })
}
const options = { language: 'yaml', engines: { yaml: yamlEngine } }
export function parseMarkdown(source, template = false) {
  if (template && !source.startsWith('---')) return { metadata: {}, body: source }
  const opening = /^(?:\uFEFF)?---[ \t]*\r?\n/.exec(source)
  requireField(opening, 'Expected a YAML front matter delimiter.')
  const remainder = source.slice(opening[0].length)
  const closing = /^---[ \t]*(?:\r?\n|$)/m.exec(remainder)
  requireField(closing, 'Unterminated YAML front matter.')
  const header = remainder.slice(0, closing.index)
  // gray-matter treats any line starting with its delimiter as the end.
  // Parse the bounded header with a delimiter absent from its contents.
  let delimiter = '=MKANBAN='
  while (header.includes(delimiter)) delimiter += '='
  let metadata
  try {
    metadata = matter(`${delimiter}\n${header}${delimiter}\n`, { ...options, delimiters: delimiter }).data
  } catch {
    throw error(422, 'INVALID_YAML', 'Invalid YAML front matter.')
  }
  requireField(record(metadata), 'Front matter must be a mapping.')
  validateTree(metadata)
  return { metadata, body: remainder.slice(closing.index + closing[0].length) }
}

export function serializeMarkdown(metadata, body) {
  validateTree(metadata)
  requireField(record(metadata) && typeof body === 'string', 'Expected metadata and a Markdown body.')
  return `---\n${yamlEngine.stringify(metadata)}---\n${body}`
}

export function revision(bytes) {
  return createHash('sha256').update(bytes).digest('hex')
}
