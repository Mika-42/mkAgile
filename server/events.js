import path from 'node:path'
import chokidar from 'chokidar'
import {validateId} from './filesystem/metadata.js'

export async function watchSharedStandards(catalog, boardId, invalidate) {
  const initial = await catalog.almWatchPaths(boardId)
  let files = new Set(initial.files)
  let closed = false
  let pending = Promise.resolve()
  const watcher = chokidar.watch([initial.directory, ...files], {
    depth: 0, ignoreInitial: true, followSymlinks: false, atomic: true
  })
  async function refresh() {
    if (closed) return
    const next = new Set((await catalog.almWatchPaths(boardId)).files)
    if (closed) return
    await watcher.unwatch([...files].filter(file => !next.has(file)))
    watcher.add([...next].filter(file => !files.has(file)))
    files = next
    invalidate('workspace.updated')
  }
  watcher.on('all', (_, file) => {
    if (files.has(file)) invalidate('workspace.updated')
    else if (path.dirname(file) === initial.directory && /^\d{12}\.json$/.test(path.basename(file)))
      pending = pending.then(refresh).catch(() => invalidate('workspace.error'))
  })
  watcher.on('error', () => invalidate('workspace.error'))
  try {
    await new Promise((resolve, reject) => {
      watcher.once('error', reject)
      watcher.once('ready', () => {
        watcher.off('error', reject)
        resolve()
      })
    })
    pending = pending.then(refresh)
    await pending
  } catch (issue) {
    await watcher.close()
    throw issue
  }
  return async () => {
    closed = true
    await pending
    await watcher.close()
  }
}

/** Each event invalidates the client snapshot. No replay buffer is needed because
 * the initial event also invalidates state after a transport reconnect. */
export async function watchWorkspace(root, observe) {
  const directory = path.join(root, '.kanban')
  const clients = new Set()
  const changed = new Set()
  const files = new Set()
  let scan = false
  let timer
  let closed = false
  function relevant(file) {
    const parts = path.relative(directory, file).split(path.sep)
    if (parts.length === 1) return ['', 'board.json', 'agents.json', 'AGENTS.md', 'tasks', 'templates', 'records'].includes(parts[0])
    return parts.length === 2 && ['tasks', 'templates', 'records'].includes(parts[0]) &&
      !parts[1].startsWith('.') && parts[1].endsWith('.md')
  }
  const watcher = chokidar.watch(directory, {
    depth: 2, followSymlinks: false, ignoreInitial: true,
    ignored: file => !relevant(file), atomic: true
  })
  function send(response, data) {
    // A slow browser reconnects and fetches current state instead of buffering
    // unbounded updates while its network connection is suspended.
    if (!response.write('data: ' + JSON.stringify(data) + '\n\n')) response.end()
  }
  async function flush() {
    timer = null
    const types = [...changed], paths = [...files], fullScan = scan
    changed.clear()
    files.clear()
    scan = false
    if (paths.length || fullScan) {
      try { await observe?.(fullScan ? undefined : paths) }
      catch { types.push('workspace.error') }
    }
    for (const response of clients) send(response, {types})
  }
  function invalidate(type) {
    if (closed) return
    changed.add(type)
    if (!timer) timer = setTimeout(flush, 45)
  }
  watcher.on('all', (event, file) => {
    const parts = path.relative(directory, file).split(path.sep)
    const section = parts[0]
    if (parts.length===2) {
      try { validateId(parts[1].slice(0,-3)); files.add(parts.join('/')) }
      catch { /* Invalid filenames still trigger diagnostic refreshes. */ }
    } else if (['board.json','agents.json','AGENTS.md'].includes(section)) files.add(section)
    else scan=true
    if (section === 'tasks') {
      invalidate(event === 'unlink' ? 'task.deleted' : event === 'add' ? 'task.created' : 'task.updated')
    } else {
      invalidate(section.replace('.json', '') + '.updated')
    }
  })
  watcher.on('error', () => invalidate('workspace.error'))
  try {
    await new Promise((resolve, reject) => {
      watcher.once('error', reject)
      watcher.once('ready', () => {
        watcher.off('error', reject)
        resolve()
      })
    })
  } catch (error) {
    await watcher.close()
    throw error
  }
  const heartbeat = setInterval(() => {
    for (const response of clients) {
      if (!response.write(': heartbeat\n\n')) response.end()
    }
  }, 20000)
  heartbeat.unref()
  return {
    invalidate,
    connect(_req, res) {
      res.set({
        'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache, no-transform',
        'Connection': 'keep-alive', 'X-Accel-Buffering': 'no'
      })
      res.flushHeaders()
      clients.add(res)
      res.on('close', () => clients.delete(res))
      send(res, {types: ['workspace.ready']})
    },
    async close() {
      closed = true
      clearInterval(heartbeat)
      clearTimeout(timer)
      for (const response of clients) response.end()
      await watcher.close()
      if (files.size || scan) await flush()
    }
  }
}
