import { AsyncLocalStorage } from 'node:async_hooks'
import { isDeepStrictEqual } from 'node:util'
import {
  error,
  parseMarkdown,
  revision,
  validateAgents,
  validateBoard,
  validateId
} from './filesystem/metadata.js'
import { defaultSections, originalDefaultSections, sectionsFor } from '../shared/records.js'
import { createProgressLedger } from './progress.js'
import { operation } from './activity.js'

const absent = { hash: null, items: [] }
const pendingFile = ['history', '.pending.tmp']
const external = { source: 'external', actor: 'Unknown file editor' }
const initial = { source: 'import', actor: 'Existing workspace' }
const system = { source: 'system', actor: 'MKanban' }

// Only these paths can ever be opened through a history record, including during recovery.
function fileKey(file) {
  if (file === 'AGENTS.md') return 'guide'
  if (file === 'board.json') return 'board'
  if (file === 'agents.json') return 'agents'
  const match = /^(tasks|templates|records)\/([^/]+)\.md$/.exec(file)
  if (!match) throw error(422, 'HISTORY_INVALID', 'Invalid history file reference.')
  return match[1].slice(0, -1) + '.' + validateId(match[2])
}

function clean(value) {
  if (Array.isArray(value)) return value.map(clean)
  if (!value || typeof value !== 'object') return value
  return Object.fromEntries(
    Object.entries(value).map(([field, child]) => [
      field,
      /^(?:token|access_token|refresh_token|password|api_key|secret|credential_hash)$/i.test(field)
        ? '[redacted]'
        : clean(child)
    ])
  )
}

function version(file, source) {
  if (source === null) return absent
  const hash = revision(source)
  let items
  try {
    if (file === 'board.json') {
      const { columns, record_sections, ...board } = validateBoard(JSON.parse(source))
      items = [
        { type: 'board', id: 'board', fields: { ...board, columns: columns.map((c) => c.id) } },
        ...columns.map((c) => ({ type: 'column', id: c.id, fields: c })),
        ...sectionsFor({record_sections}).map(section => ({ type:'section', id:section.id, fields:section }))
      ]
    } else if (file === 'AGENTS.md') {
      items = [{type:'guide', id:'AGENTS', fields:{body:source}}]
    } else if (file === 'agents.json') {
      const agents = validateAgents(JSON.parse(source).agents)
      items = agents.map((a) => ({ type: 'agent', id: a.id, fields: a }))
    } else {
      const template = file.startsWith('templates/')
      const id = file.split('/')[1].slice(0, -3)
      const { metadata, body } = parseMarkdown(source, template)
      items = [
        {
          type: file.split('/')[0].slice(0, -1),
          id,
          fields: template ? { metadata, body } : { ...metadata, body }
        }
      ]
    }
    items = clean(items)
  } catch {
    // Invalid file contents can contain malformed claims or credentials. Keep a fingerprint.
    items = [{ type: 'file', id: file, fields: { diagnostic: 'Unparseable workspace file' } }]
  }
  const snapshot = { hash, items }
  if (file === 'board.json') snapshot.builtin_sections = defaultSections.map(s => s.id)
  return snapshot
}

function differences(before, after, file) {
  // SDD and SRS could be custom sections in older entries. Apply the defaults known at the time of the edit.
  const defaults = after.builtin_sections
    ? defaultSections.filter(s => after.builtin_sections.includes(s.id))
    : originalDefaultSections
  function index(items) {
    const indexed = new Map(items.map(item => [item.type + '/' + item.id, item]))
    if (file === 'board.json' && indexed.has('board/board') &&
        (after.builtin_sections || !items.some(item => item.type === 'section'))) {
      for (const section of defaults) {
        const key = 'section/' + section.id
        if (!indexed.has(key)) indexed.set(key, {type:'section', id:section.id, fields:section})
      }
    }
    return indexed
  }
  const old = index(before.items),
    next = index(after.items)
  const changes = []
  for (const key of new Set([...old.keys(), ...next.keys()])) {
    const a = old.get(key),
      b = next.get(key),
      item = b || a
    const fields = []
    for (const field of new Set([...Object.keys(a?.fields ?? {}), ...Object.keys(b?.fields ?? {})])) {
      const from = a?.fields[field],
        to = b?.fields[field]
      if (!isDeepStrictEqual(from, to))
        fields.push({
          field,
          ...(from !== undefined ? { before: from } : {}),
          ...(to !== undefined ? { after: to } : {})
        })
    }
    if (fields.length || !a || !b)
      changes.push({
        type: item.type,
        id: item.id,
        label: item.fields.title || item.fields.name || item.id,
        action: !a ? 'created' : !b ? 'deleted' : 'updated',
        fields
      })
  }
  if (!changes.length && before.hash !== after.hash) {
    const item =
      after.items.length === 1 ? after.items[0] : before.items.length === 1 ? before.items[0] : null
    changes.push({
      type: item?.type || 'file',
      id: item?.id || file,
      label: file,
      action: before.hash === null ? 'created' : after.hash === null ? 'deleted' : 'updated',
      fields: [{ field: 'file SHA-256', before: before.hash, after: after.hash }]
    })
  }
  return changes
}

const filename = (n, key) => String(n).padStart(12, '0') + '.' + key + '.json'

export function historyQuery(input = {}) {
  const query = {}
  for (const name of ['type', 'entity_id', 'source', 'actor']) {
    if (input[name] !== undefined) {
      if (typeof input[name] !== 'string' || input[name].length > 150)
        throw error(400, 'INVALID_HISTORY_QUERY', 'Invalid history filter: ' + name)
      query[name] = input[name]
    }
  }
  for (const [name, maximum] of [
    ['before', Number.MAX_SAFE_INTEGER],
    ['limit', 100]
  ]) {
    if (input[name] !== undefined) {
      const n = Number(input[name])
      if (!Number.isSafeInteger(n) || n < 1 || n > maximum)
        throw error(400, 'INVALID_HISTORY_QUERY', 'Invalid history cursor or page size.')
      query[name] = n
    }
  }
  if (input.calls != null && ![true, false, 'true', 'false'].includes(input.calls))
    throw error(400, 'INVALID_HISTORY_QUERY', 'Invalid calls filter.')
  return { ...query, limit: query.limit ?? 30, calls: input.calls === true || input.calls === 'true' }
}

// One writer owns this journal and the canonical files. Committed records are immutable.
// A file version stores the redacted post-image once; the previous record supplies the pre-image.
export function createHistory(io) {
  const scope = new AsyncLocalStorage()
  let names = new Map(),
    latest = new Map(),
    head = 0,
    lastChange = 0
  const hashes = new Map()
  let ledger = createProgressLedger(), progressCursor = 0

  async function index() {
    const files = await io.list('history')
    names = new Map()
    ledger = createProgressLedger()
    progressCursor = 0
    latest = new Map()
    hashes.clear()
    head = 0
    lastChange = 0
    for (const name of files.sort()) {
      if (!name.endsWith('.json')) continue
      const match = /^(\d{12})\.(board|agents|guide|call|(?:task|template|record)\.[a-zA-Z0-9_-]+)\.json$/.exec(name)
      const n = Number(match?.[1])
      if (!match || n !== head + 1)
        throw error(
          503,
          'HISTORY_INVALID',
          'Missing or conflicting records in .kanban/history at ' + name + '.'
        )
      names.set(n, name)
      if (match[2] !== 'call') {
        latest.set(match[2], n)
        lastChange = n
      }
      head = n
    }
  }

  async function record(n) {
    const name = names.get(n)
    if (!name) throw error(503, 'HISTORY_INVALID', 'Missing history record ' + n + '.')
    const entry = JSON.parse(await io.read(['history', name]))
    const key = entry.file ? fileKey(entry.file) : 'call'
    if (
      entry.sequence !== n ||
      filename(n, key) !== name ||
      (entry.file && !Array.isArray(entry.version?.items))
    ) {
      throw error(503, 'HISTORY_INVALID', 'Invalid history record ' + name + '.')
    }
    return entry
  }

  async function previousVersion(n) {
    return n ? (await record(n)).version : absent
  }
  function entry(context, extra) {
    return { sequence: head + 1, at: new Date().toISOString(), ...context, ...extra }
  }
  async function append(event, prepared = false) {
    const key = event.file ? fileKey(event.file) : 'call'
    const name = filename(event.sequence, key)
    if (prepared) await io.publish(pendingFile, ['history', name])
    else await io.save(['history', name], JSON.stringify(event) + '\n', true)
    names.set(event.sequence, name)
    if (event.file) {
      latest.set(key, event.sequence)
      hashes.set(key, event.version.hash)
      lastChange = event.sequence
    }
    head = event.sequence
  }
  async function observed(file, text, identity = external, extra = {}) {
    const key = fileKey(file)
    const previous = latest.get(key)
    const hash = text === null ? null : revision(text)
    if (!hashes.has(key)) hashes.set(key, (await previousVersion(previous)).hash)
    if (hash === hashes.get(key)) return
    const context = operation(identity, identity === initial ? 'workspace.import' : 'file.observed')
    await append(entry(context, { file, previous: previous ?? null, version: version(file, text), ...extra }))
  }

  async function recover() {
    const data = await io.optional(pendingFile)
    if (data === null) return
    const draft = JSON.parse(data)
    const key = fileKey(draft.file)
    if (names.has(draft.sequence)) {
      const committed = await record(draft.sequence)
      if (committed.call_id !== draft.call_id || committed.file !== draft.file)
        throw error(503, 'HISTORY_INVALID', 'Pending record conflicts with committed history.')
    } else {
      if (draft.sequence !== head + 1 || draft.previous !== (latest.get(key) ?? null)) {
        throw error(503, 'HISTORY_INVALID', 'Pending record does not follow the current history.')
      }
      const text = await io.optional(draft.file.split('/'))
      const hash = text === null ? null : revision(text)
      if (hash === draft.version.hash) await append(draft, true)
      else if (hash !== (await previousVersion(draft.previous)).hash) {
        // An external writer changed the file during an interruption. Only attribute the observed result.
        await observed(draft.file, text, external, {
          interrupted_call: draft.call_id,
          call_id: draft.call_id
        })
      }
    }
    await io.remove(pendingFile)
  }

  async function start() {
    await io.ensureDirectory('history')
    await index()
    await recover()
  }

  async function observe(files, baseline = false) {
    await recover()
    for (const file of new Set(files)) {
      fileKey(file)
      let contents
      try {
        contents = await io.optional(file.split('/'))
      } catch (issue) {
        // The ordinary workspace diagnostics report unsafe paths and unreadable files.
        if (['UNSAFE_PATH', 'FILE_LIMIT', 'INVALID_ENCODING', 'EACCES', 'EPERM'].includes(issue.code))
          continue
        throw issue
      }
      await observed(file, contents, baseline ? initial : external)
    }
  }

  // Include known paths so removals made while all processes were closed are detected.
  function trackedFiles() {
    return [...latest.keys()].map((key) => {
      if (key === 'guide') return 'AGENTS.md'
      if (key === 'board' || key === 'agents') return key + '.json'
      const [type, id] = key.split('.')
      return type + 's/' + id + '.md'
    })
  }

  async function change(parts, content, commit) {
    await io.requireOwner()
    await recover()
    const file = parts.join('/')
    const old = await io.optional(parts)
    await observed(file, old)
    const verify = async () => {
      if ((await io.optional(parts)) !== old)
        throw error(409, 'REVISION_CONFLICT', 'The file changed during this write.')
    }
    if (old === content) return commit(verify)
    const active = scope.getStore()
    const context = active?.context ?? operation(system, 'workspace.write')
    const draft = entry(context, {
      file,
      previous: latest.get(fileKey(file)) ?? null,
      version: version(file, content)
    })
    // The intent is durable before replacing the source file. Recovery compares exact file hashes.
    await io.save(pendingFile, JSON.stringify(draft) + '\n', true)
    try {
      await commit(verify)
    } catch (issue) {
      await recover()
      throw issue
    }
    await append(draft, true)
    await io.remove(pendingFile)
    if (active) active.changed = true
  }

  async function run(context, fn, trace = true) {
    const active = { context, changed: false }
    return scope.run(active, async () => {
      await recover()
      let result
      try {
        result = await fn()
      } catch (issue) {
        if (trace) {
          await recover()
          await append(entry(context, { outcome: 'failed', error_code: issue.code || 'REQUEST_FAILED' }))
        }
        throw issue
      }
      if (trace && !active.changed) await append(entry(context, { outcome: 'ok' }))
      return result
    })
  }

  async function list(input) {
    const { type, entity_id, actor, source, before, limit, calls } = historyQuery(input)
    const entries = []
    for (const [n, name] of [...names].reverse()) {
      if ((before && n >= before) || (!calls && name.endsWith('.call.json'))) continue
      if (
        (type === 'task' || type === 'record') &&
        entity_id &&
        !name.endsWith('.' + type + '.' + entity_id + '.json') &&
        !name.endsWith('.call.json')
      )
        continue
      const { version: after, previous, ...event } = await record(n)
      if (
        (actor && !event.actor?.toLowerCase().includes(actor.toLowerCase())) ||
        (source && event.source !== source)
      )
        continue
      const changes = after ? differences(await previousVersion(previous), after, event.file) : []
      const targets = [...changes, ...(event.target ? [event.target] : [])]
      if (
        (type || entity_id) &&
        !targets.some((t) => (!type || t.type === type) && (!entity_id || t.id === entity_id))
      )
        continue
      if (entries.length === limit) return { entries, next_before: entries.at(-1).sequence, head }
      entries.push({ ...event, changes })
    }
    return { entries, next_before: null, head }
  }
  async function progress(query) {
    while (progressCursor < head) {
      const n = progressCursor + 1
      const name = names.get(n)
      if (name.endsWith('.board.json') || name.includes('.task.')) ledger.apply(await record(n))
      progressCursor = n
    }
    return ledger.report(query)
  }
  async function versions(file) {
    const result = []
    let sequence = latest.get(fileKey(file))
    while (sequence) {
      const row = await record(sequence)
      const item = row.version.items[0]
      result.push({sequence,revision:row.version.hash,at:row.at,actor:row.actor,reason:row.reason ?? null,fields:item?.fields ?? null})
      sequence = row.previous
    }
    return result
  }
  async function readOnly(query) {
    try {
      await index()
    } catch (issue) {
      if (issue.code !== 'ENOENT') throw issue
    }
    return list(query)
  }
  return {
    start, versions,
    async latestRevision(file) { return (await previousVersion(latest.get(fileKey(file)))).hash },
    get context() { return scope.getStore()?.context },
    readOnly,
    observe,
    trackedFiles,
    progress,
    change,
    run,
    list,
    get head() {
      return head
    },
    get lastChange() {
      return lastChange
    }
  }
}
