import { randomUUID } from 'node:crypto'
import { error } from './filesystem/metadata.js'

const sources = ['api', 'web', 'cli', 'mcp']

// Attribution describes a trusted local caller. There are no authenticated accounts.
export function attribution(source = 'api', actor, session) {
  if (!sources.includes(source)) throw error(400, 'INVALID_SOURCE', 'Unknown activity source.')
  for (const value of [actor, session]) {
    if (
      value != null &&
      (typeof value !== 'string' || value.length > 150 || /[\u0000-\u001f\u007f]/u.test(value))
    ) {
      throw error(400, 'INVALID_ACTOR', 'Use a short, printable activity identity.')
    }
  }
  const defaults = { api: 'API caller', web: 'Local user', cli: 'CLI user', mcp: 'MCP client' }
  return { source, actor: actor?.trim() || defaults[source], ...(session ? { session } : {}) }
}

export function operation(identity, name, target) {
  return { ...identity, operation: name, call_id: randomUUID(), ...(target ? { target } : {}) }
}

export function entityTarget(resource, id) {
  const names = { tasks: 'task', columns: 'column', agents: 'agent', templates: 'template', records: 'record', sections: 'section', board: 'board' }
  if (resource === 'board') return { type: 'board', id: 'board' }
  if (names[resource] && typeof id === 'string' && /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/.test(id)) {
    return { type: names[resource], id }
  }
}
