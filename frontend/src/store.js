import { defineStore } from 'pinia'
import { ref } from 'vue'

async function request(method, path, input) {
  const response = await fetch('/api' + path, {
    method,
    cache: 'no-store',
    ...(input === undefined ? {} : {
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(input)
    })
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
  const tasks = ref([])
  const agents = ref([])
  const templates = ref([])
  const diagnostics = ref([])
  const workspace = ref('')
  const editor = ref(null)
  const message = ref('')
  const loadError = ref('')
  const connected = ref(false)
  const loaded = ref(false)
  const theme = ref(localStorage.getItem('mkanban-theme') === 'dark' ? 'dark' : 'light')
  let sequence = 0
  let applied = 0
  let stream, debounce, clock, dismissal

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
      board.value = state.board
      tasks.value = state.tasks
      agents.value = state.agents
      templates.value = state.templates
      diagnostics.value = state.diagnostics
      workspace.value = state.workspace
      loaded.value = true
      loadError.value = ''
    } catch (error) {
      if (round >= applied) loadError.value = error.message
    }
  }

  async function mutate(method, path, input) {
    const result = await request(method, path, input)
    await reload()
    return result
  }

  function connect() {
    if (stream) return
    setTheme(theme.value)
    reload()
    stream = new EventSource('/api/events')
    stream.onopen = () => { connected.value = true; reload() }
    stream.onerror = () => { connected.value = false }
    stream.onmessage = () => {
      clearTimeout(debounce)
      debounce = setTimeout(reload, 70)
    }
    // Expiration changes derived availability even when the files are idle.
    clock = setInterval(() => {
      if (tasks.value.some(task => task.claim)) reload()
    }, 15000)
  }

  function disconnect() {
    stream?.close()
    stream = null
    clearTimeout(debounce)
    clearTimeout(dismissal)
    clearInterval(clock)
  }

  function openTask(task) { editor.value = { id: task.id, status: task.status } }
  function newTask(status) { editor.value = { id: null, status: status || board.value?.columns[0]?.id } }
  function closeEditor() { editor.value = null }
  return { board, tasks, agents, templates, diagnostics, workspace, editor, message, loadError,
    loaded, connected, theme, connect, disconnect, reload, mutate, notify, setTheme, openTask, newTask, closeEditor }
})
