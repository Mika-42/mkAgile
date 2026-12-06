import { createHash, randomBytes } from 'node:crypto'
import { error } from './filesystem/metadata.js'
import { requireAlm } from './alm-validation.js'
import { dimensionSections } from '../shared/alm.js'

const digest = (value) => createHash('sha256').update(value).digest('hex')
export function authenticate(raw, credential, permission, identity) {
  if (!credential && !raw.board?.alm?.require_credentials) return identity
  const hash = typeof credential === 'string' && credential.length <= 256 ? digest(credential) : null
  const agent = hash && raw.agents.find((a) => a.credential_hash === hash)
  if (!agent || agent.available === false)
    throw error(403, 'AGENT_CREDENTIAL_REQUIRED', 'Use an active credential for this board.')
  if (!agent.permissions?.includes(permission))
    throw error(403, 'PERMISSION_DENIED', 'The agent needs the ' + permission + ' permission.')
  const requiredRole = { manage: 'manager', review: 'reviewer', approve: 'approver' }[permission]
  if (requiredRole && !agent.roles?.includes(requiredRole))
    throw error(403, 'ROLE_REQUIRED', 'This operation requires the ' + requiredRole + ' role.')
  return { ...identity, actor: agent.id }
}
export function permissionFor(name, readOnly) {
  if (readOnly) return 'read'
  if (['document_review', 'task_review', 'task_reject'].includes(name)) return 'review'
  if (['document_approve', 'task_approve'].includes(name)) return 'approve'
  if (['task_recover', 'task_resolve', 'document_obsolete'].includes(name)) return 'manage'
  if (
    /^(agent_|alm_configure|workflow_|board_update|standard_share|baseline_create|record_section_|column_|template_)/.test(
      name
    )
  )
    return 'manage'
  return 'write'
}
export async function issueCredential(storage, raw, id) {
  const agent = raw.agents.find((a) => a.id === id)
  if (!agent) throw error(404, 'NOT_FOUND', 'Unknown resource.')
  const credential = randomBytes(32).toString('base64url')
  await storage.writeAgents(
    raw.agents.map((a) => (a === agent ? { ...a, credential_hash: digest(credential) } : a))
  )
  return { agent_id: id, credential }
}
export function ensureModule(raw, name) {
  if (name && raw.modules?.[name] === false)
    throw error(409, 'MODULE_DISABLED', 'The ' + name + ' module is disabled for this project.')
}
export function validateTaskDimensions(raw, candidate) {
  for (const [field, section] of Object.entries(dimensionSections)) {
    if (candidate[field] != null)
      requireAlm(
        raw.records.some((r) => r.id === candidate[field] && r.section === section),
        'Select an existing ' + section + ' for ' + field
      )
  }
  if (candidate.parent_id) {
    const parents = new Map(raw.tasks.map((t) => [t.id, t.parent_id]))
    const seen = new Set([candidate.id])
    for (let id = candidate.parent_id; id; id = parents.get(id)) {
      requireAlm(
        parents.has(id) && !seen.has(id),
        'A parent task must exist and its hierarchy must be acyclic.'
      )
      seen.add(id)
    }
  }
}
export function applyRules(raw, event, candidate) {
  if (raw.modules?.automation === false || candidate.section === 'RULE') return
  const applied = []
  for (const rule of raw.records
    .filter((r) => r.section === 'RULE' && r.status === 'published')
    .sort((a, b) => a.id.localeCompare(b.id))) {
    const a = rule.attributes ?? {}
    if (!a.enabled || a.event !== event || (a.when_status && a.when_status !== candidate.status)) continue
    if (a.action === 'add_tag') candidate.tags = [...new Set([...(candidate.tags ?? []), a.value])]
    else if (a.action === 'set_priority') candidate.priority = a.value
    else if (a.action === 'set_lifecycle') candidate.lifecycle_status = a.value
    else if (a.action === 'add_reference')
      candidate.references = [...new Set([...(candidate.references ?? []), a.value])]
    applied.push(rule.id)
  }
  if (applied.length) candidate.applied_rules = applied
}
export function validateRule(doc) {
  if (doc.section !== 'RULE' || doc.status !== 'published') return
  const { event, action, value } = doc.attributes ?? {}
  requireAlm(
    event && action && typeof value === 'string' && value.trim() && value.length <= 200,
    'A published rule needs an event, action and value.'
  )
  requireAlm(
    event.startsWith('task.') || action === 'add_reference',
    'Record events can add a document reference.'
  )
  if (action === 'set_priority')
    requireAlm(
      ['none', 'low', 'medium', 'high', 'critical'].includes(value),
      'Select a task priority as the rule value.'
    )
}
export function documentAction(original, action, actor, reason) {
  requireAlm(
    typeof reason === 'string' && reason.trim() && reason.length <= 2000,
    'Explain the document decision.'
  )
  const control = { ...original.control },
    previous = control.stage ?? 'draft'
  const transitions = {
    submit: ['draft', 'in_review'],
    review: ['in_review', 'reviewed'],
    approve: ['reviewed', 'approved'],
    obsolete: ['approved', 'obsolete']
  }
  if (action === 'reopen') {
    requireAlm(previous !== 'draft', 'The document is already a draft.')
    return {
      ...original,
      control: { creator: control.creator, authors: control.authors ?? [], stage: 'draft', reason },
      status: original.section === 'ADR' ? original.status : 'draft'
    }
  }
  const transition = transitions[action]
  requireAlm(
    transition && previous === transition[0],
    'Invalid document control transition from ' + previous + '.'
  )
  if (['review', 'approve'].includes(action)) {
    const contributors = [control.creator, control.submitter, ...(control.authors ?? [])]
    if (action === 'approve') contributors.push(control.reviewer)
    if (contributors.includes(actor))
      throw error(
        403,
        'SEPARATION_REQUIRED',
        'A different reviewer or approver is required for this decision.'
      )
  }
  const who = { submit: 'submitter', review: 'reviewer', approve: 'approver', obsolete: 'retired_by' }[action]
  const status =
    original.section !== 'ADR' && ['approve', 'obsolete'].includes(action)
      ? action === 'approve'
        ? 'published'
        : 'archived'
      : original.status
  return { ...original, status, control: { ...control, stage: transition[1], [who]: actor, reason } }
}

export function authorizeTool(raw, name, input, tool, identity) {
  const principal = authenticate(raw, input?.credential, permissionFor(name, tool.readOnly), identity)
  if (!input?.credential) {
    if (name === 'agent_credential_issue')
      throw error(403, 'PERMISSION_DENIED', 'Issue the first credential from the local interface.')
    return principal
  }
  if (['task_claim', 'claim_next', 'task_renew'].includes(name)) {
    if (input.agent !== principal.actor)
      throw error(403, 'PERMISSION_DENIED', 'Claim work under the authenticated agent ID.')
    if (
      raw.board.alm?.separate_approval &&
      !raw.agents.find((agent) => agent.id === principal.actor)?.roles?.includes('developer')
    )
      throw error(403, 'ROLE_REQUIRED', 'The independent implementation step requires the developer role.')
  }
  if (input.id && name.startsWith('task_') && !tool.readOnly && name !== 'task_recover') {
    const task = raw.tasks.find((t) => t.id === input.id)
    if (
      task?.claim &&
      (task.claim.agent_id !== principal.actor ||
        (name === 'task_update' && input.token !== task.claim.token))
    )
      throw error(
        403,
        'RESERVATION_REQUIRED',
        'Only the current reservation holder may change this task. Supply the lease token when editing it.'
      )
  }
  if (
    !tool.readOnly &&
    (input.section === 'RULE' || (typeof input.id === 'string' && input.id.startsWith('RULE-')))
  )
    authenticate(raw, input.credential, 'manage', identity)
  return principal
}
