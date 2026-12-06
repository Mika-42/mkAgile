import { categories, permissions, recordType, relationTypes, roleOptions } from '../shared/alm.js'
import { referencePattern } from '../shared/records.js'
import { error, isDate } from './filesystem/values.js'

export function requireAlm(ok, message) {
  if (!ok) throw error(422, 'INVALID_ALM_DATA', message)
}
export const object = (value) => value !== null && typeof value === 'object' && !Array.isArray(value)
const short = (value) => typeof value === 'string' && value.trim().length > 0 && value.length <= 500
export function validateSectionCategory(value) {
  requireAlm(value == null || categories.includes(value), 'Select an existing record category.')
}
export function validateAttributes(section, values, writing = false, previous) {
  if (values === undefined) return
  requireAlm(object(values), 'Record attributes must be an object.')
  const { fields } = recordType(section)
  for (const [key, value] of Object.entries(values)) {
    const spec = Object.hasOwn(fields, key) && fields[key]
    if (!spec) {
      requireAlm(
        !writing || JSON.stringify(previous?.[key]) === JSON.stringify(value),
        'Unknown attribute for ' + section + ': ' + key
      )
      continue
    }
    if (value === null || value === '') continue
    const valid = {
      text: typeof value === 'string' && value.length <= 50000,
      date: isDate(value),
      boolean: typeof value === 'boolean',
      integer: Number.isSafeInteger(value) && value >= spec.min && value <= spec.max,
      choice: spec.choices?.includes(value)
    }
    requireAlm(valid[spec.type], 'Invalid value for ' + spec.label + '.')
  }
}
export function validateRelations(links) {
  if (links === undefined) return
  requireAlm(Array.isArray(links) && links.length <= 500, 'Supply at most 500 typed relations.')
  const seen = new Set()
  for (const link of links) {
    requireAlm(
      object(link) &&
        Object.keys(link).every((k) => ['type', 'target'].includes(k)) &&
        relationTypes.includes(link.type) &&
        typeof link.target === 'string' &&
        referencePattern.test(link.target),
      'Invalid typed relation.'
    )
    const key = link.type + '/' + link.target
    requireAlm(!seen.has(key), 'Duplicate typed relation.')
    seen.add(key)
  }
}
export function validateDimensions(task) {
  for (const key of ['lifecycle_status', 'feature_id', 'release_id', 'epic_id', 'parent_id'])
    requireAlm(task[key] == null || short(task[key]), 'Invalid ' + key)
  for (const key of ['actual_start', 'actual_finish'])
    requireAlm(task[key] == null || isDate(task[key]), 'Invalid ' + key)
  requireAlm(
    !task.actual_start || !task.actual_finish || task.actual_start <= task.actual_finish,
    'Actual finish precedes the start.'
  )
  requireAlm(
    task.effort_hours == null || (Number.isFinite(task.effort_hours) && task.effort_hours >= 0),
    'Invalid effort in hours.'
  )
  validateRelations(task.relations)
}
export function validateProfile(agent) {
  requireAlm(agent.kind == null || ['human', 'agent'].includes(agent.kind), 'Choose human or agent.')
  for (const [key, allowed] of [
    ['roles', roleOptions],
    ['permissions', permissions]
  ]) {
    requireAlm(
      agent[key] == null || (Array.isArray(agent[key]) && agent[key].every((v) => allowed.includes(v))),
      'Invalid ' + key
    )
  }
  for (const key of ['model', 'responsibilities'])
    requireAlm(agent[key] == null || typeof agent[key] === 'string', 'Invalid ' + key)
  requireAlm(
    agent.weekly_capacity == null ||
      (Number.isFinite(agent.weekly_capacity) && agent.weekly_capacity >= 0 && agent.weekly_capacity <= 168),
    'Capacity must be between 0 and 168 hours a week.'
  )
  requireAlm(
    agent.available == null || typeof agent.available === 'boolean',
    'Availability must be true or false.'
  )
}
