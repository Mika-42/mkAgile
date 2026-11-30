import path from 'node:path'
import chokidar from 'chokidar'

/** Each event invalidates the client snapshot. No replay buffer is needed because
 * the initial event also invalidates state after a transport reconnect. */
export async function watchWorkspace(root) {
  const directory = path.join(root, '.kanban')
  const clients = new Set()
  const changed = new Set()
  let timer
  let closed = false
  function relevant(file) {
    const parts = path.relative(directory, file).split(path.sep)
    if (parts.length === 1) return ['', 'board.json', 'agents.json', 'tasks', 'templates'].includes(parts[0])
    return parts.length === 2 && ['tasks', 'templates'].includes(parts[0]) &&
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
  function invalidate(type) {
    if (closed) return
    changed.add(type)
    if (timer) return
    timer = setTimeout(() => {
      const types = [...changed]
      changed.clear()
      timer = null
      for (const response of clients) send(response, {types})
    }, 60)
  }
  watcher.on('all', (event, file) => {
    const section = path.relative(directory, file).split(path.sep)[0]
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
    }
  }
}
