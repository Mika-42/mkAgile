import { writeFile } from 'node:fs/promises'
import { expect, test } from 'vitest'
import { liveBoard } from './workspace.js'

test('a watcher notification after an external edit leads to a fresh revision and a conflict on stale save', async context => {
  const { api, base, addTask, taskFile, readTask, task } = await liveBoard(context)
  const current = await addTask('Original', { body: 'Initial content.\n' })
  const disconnect = new AbortController()
  const timeout = setTimeout(() => disconnect.abort(), 8000)
  try {
    const stream = await fetch(base + '/api/events', { signal: disconnect.signal })
    expect(stream.status).toBe(200)
    expect(stream.headers.get('content-type')).toContain('text/event-stream')
    const reader = stream.body.getReader()
    const decoder = new TextDecoder()
    let buffered = ''
    async function nextEvent() {
      while (true) {
        const end = buffered.indexOf('\n\n')
        if (end >= 0) {
          const event = buffered.slice(0, end)
          buffered = buffered.slice(end + 2)
          if (/^data:/m.test(event)) return event
          continue
        }
        const next = await reader.read()
        if (next.done) throw new Error('SSE stream closed before notification')
        buffered += decoder.decode(next.value, { stream: true }).replaceAll('\r\n', '\n')
      }
    }
    await nextEvent()
    await writeFile(taskFile(current.id), (await readTask(current.id)) + '\nExternal change.\n')
    // Ignore keepalives and unrelated startup activity.
    let event
    do { event = await nextEvent() } while (!event.includes('task.updated'))
    const changed = await task(current.id)
    expect(changed.body).toContain('External change.')
    expect(changed.revision).not.toBe(current.revision)
    const {body:history} = await api.get('/api/history').query({type:'task',entity_id:current.id}).expect(200)
    expect(history.entries.map(entry=>entry.source)).toEqual(['external','api'])
    expect(history.entries[0].changes[0].fields).toContainEqual({field:'body',before:current.body,after:changed.body})
    await api.patch('/api/tasks/' + current.id).send({ title: 'Outdated edit', revision: current.revision }).expect(409)
  } finally {
    clearTimeout(timeout)
    disconnect.abort()
  }
}, 12000)
