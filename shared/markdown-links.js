import { recordIdPattern, referencePattern } from './records.js'

export const wikiLinks = /\[\[([\w:-]+)(?:\|([^\]]*))?\]\]/g

export function wikiTarget(id, candidates = []) {
  if (referencePattern.test(id)) return id
  if (candidates.length === 1) return candidates[0]
  if (!candidates.length && recordIdPattern.test(id)) return 'record:' + id
}

// Resolve a Markdown link inside the board without opening the target file.
export function linkedFile(href, file) {
  if (!href || !file || /^(?:[a-z][a-z0-9+.-]*:|\/)/i.test(href)) return
  let relative
  try {
    relative = decodeURIComponent(href.split(/[?#]/, 1)[0])
  } catch {
    return
  }
  if (!relative) return
  const path = file.split('/').slice(0, -1)
  for (const part of relative.split('/')) {
    if (!part || part === '.') continue
    if (part === '..') {
      if (!path.length) return
      path.pop()
    } else path.push(part)
  }
  if (path.length === 1 && path[0] === 'AGENTS.md') return 'guide:AGENTS'
  if (path.length !== 2 || !['tasks', 'templates', 'records'].includes(path[0]) || !path[1].endsWith('.md'))
    return
  const key = path[0].slice(0, -1) + ':' + path[1].slice(0, -3)
  if (referencePattern.test(key)) return key
}
