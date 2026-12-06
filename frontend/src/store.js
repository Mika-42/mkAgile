import { defineStore } from 'pinia'
import { ref } from 'vue'

const boardId = new URLSearchParams(location.search).get('board')
const boardApi = boardId ? '/api/b/' + encodeURIComponent(boardId) : '/api'
async function request(method, path, input, actor, base = boardApi) {
  const response = await fetch(base + path, {
    method,
    cache: 'no-store',
    headers: {
      ...(input === undefined ? {} : {'Content-Type':'application/json'}),
      ...(method === 'GET' ? {} : {'X-MKanban-Source':'web', 'X-MKanban-Actor':encodeURIComponent(actor || 'Local user')})
    },
    ...(input === undefined ? {} : {body:JSON.stringify(input)})
  })
  if (response.status === 204) return null
  const result = await response.json()
  if (!response.ok) {
    const error = new Error(result.error?.message || response.statusText)
    error.status = response.status
    error.code = result.error?.code
    throw error
  }
  return result
}

export const useWorkspace = defineStore('workspace', () => {
  const board = ref(null)
  const catalogOnly = ref(false)
  const tasks = ref([])
  const agents = ref([])
  const templates = ref([])
  const records = ref([])
  const modules = ref({}), standards = ref([]), projectId = ref(null)
  const diagnostics = ref([])
  const workspace = ref('')
  const historyVersion = ref(0)
  const actor = ref(localStorage.getItem('mkanban-actor') || '')
  function setActor(value) {
    actor.value = value.trim().slice(0,150)
    localStorage.setItem('mkanban-actor',actor.value)
  }
  function history(query) {
    return request('GET','/history?'+new URLSearchParams(query))
  }
  function connectionInfo() { return request('GET','/workspace') }
  const editor = ref(null)
  const message = ref('')
  const loadError = ref('')
  const connected = ref(false)
  const loaded = ref(false)
  const theme = ref(localStorage.getItem('mkanban-theme') === 'dark' ? 'dark' : 'light')
  let sequence = 0
  let applied = 0
  let stream, debounce, clock, dismissal
  let connectionRun = 0, starting = false

  function setTheme(value) {
    theme.value = value === 'dark' ? 'dark' : 'light'
    document.documentElement.dataset.theme = theme.value
    localStorage.setItem('mkanban-theme', theme.value)
  }

  function notify(text) {
    clearTimeout(dismissal)
    message.value = text
    dismissal = setTimeout(() => { message.value = '' }, 6500)
  }

  async function reload() {
    const round = ++sequence
    try {
      const state = await request('GET', '/state')
      if (round < applied) return
      applied = round
      catalogOnly.value = Boolean(state.catalog_only)
      board.value = state.board
      tasks.value = state.tasks
      agents.value = state.agents
      templates.value = state.templates
      records.value = state.records ?? []
      modules.value = state.modules ?? {}
      standards.value = state.shared_standards ?? []
      projectId.value = state.project_id ?? null
      diagnostics.value = state.diagnostics
      workspace.value = state.workspace
      loaded.value = true
      loadError.value = ''
    } catch (error) {
      if (round >= applied) loadError.value = error.message
    }
  }

  async function mutate(method, path, input) {
    const result = await request(method, path, input, actor.value)
    await reload()
    return result
  }

  async function connect() {
    if (stream || starting) return
    const run = ++connectionRun
    starting = true
    setTheme(theme.value)
    await reload()
    if (run !== connectionRun) return
    starting = false
    if (catalogOnly.value) return
    stream = new EventSource(boardApi + '/events')
    stream.onopen = () => { connected.value = true; historyVersion.value++; reload() }
    stream.onerror = () => { connected.value = false }
    stream.onmessage = event => {
      const {types=[]} = JSON.parse(event.data)
      if (types.includes('history.updated') || types.includes('workspace.ready')) historyVersion.value++
      if (types.every(type => type === 'history.updated')) return
      if (!debounce) debounce = setTimeout(() => {
        debounce = null
        reload()
      }, 50)
    }
    // Expiration changes derived availability even when the files are idle.
    clock = setInterval(() => {
      if (tasks.value.some(task => task.claim)) reload()
    }, 15000)
  }

  function disconnect() {
    connectionRun++
    starting = false
    connected.value = false
    stream?.close()
    stream = null
    clearTimeout(debounce)
    debounce = null
    clearTimeout(dismissal)
    clearInterval(clock)
  }

  function resolveDocumentId(id) {
    const keys = []
    for (const [type, items] of [['task', tasks.value], ['record', records.value], ['template', templates.value]]) {
      if (items.some(item => item.id === id)) keys.push(type + ':' + id)
    }
    if (id === 'AGENTS') keys.push('guide:AGENTS')
    return keys
  }
  function openTask(task) { editor.value = { id: task.id, status: task.status } }
  function newTask(status) { editor.value = { id: null, status: status || board.value?.columns[0]?.id } }
  function closeEditor() { editor.value = null }
  function library(method = 'GET', path = '', data) {
    return request(method, '/library' + path, data, actor.value, '/api')
  }
  return { board, modules, standards, projectId, catalogOnly, library, tasks, agents, templates, records, diagnostics, workspace, editor, message, loadError,
    resolveDocumentId, get:(path) => request('GET',path), history, historyVersion, connectionInfo, actor, setActor, loaded, connected, theme, connect, disconnect, reload, mutate, notify, setTheme, openTask, newTask, closeEditor }
})
