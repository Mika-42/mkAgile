<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import {
  Archive,
  ArchiveRestore,
  ChevronDown,
  Columns3,
  Ellipsis,
  Folder,
  FolderOpen,
  FolderPlus,
  Pencil,
  Plus,
  Search,
  Trash2,
  X
} from 'lucide-vue-next'
import PortfolioPanel from '../components/PortfolioPanel.vue'
import { useWorkspace } from '../store.js'
import '../components/workspace-views.css'

const store = useWorkspace()
const catalog = ref(null),
  failure = ref(''),
  query = ref(''),
  menu = ref('')
const draft = ref(null),
  panel = ref(null),
  field = ref(null),
  busy = ref(false),
  formError = ref('')
let sequence = 0,
  timer,
  opener
const projects = computed(() => catalog.value?.projects ?? [])
const boards = computed(() => catalog.value?.boards ?? [])
const term = computed(() => query.value.trim().toLowerCase())
const matches = (name) => name.toLowerCase().includes(term.value)
const groups = computed(() => {
  const available = boards.value.filter((b) => !b.archived)
  return [...projects.value, { project_id: null, name: 'Ungrouped boards' }]
    .map((project) => {
      const all = available.filter((b) => b.project_id === project.project_id)
      return {
        ...project,
        total: all.length,
        boards: matches(project.name) ? all : all.filter((b) => matches(b.name))
      }
    })
    .filter((g) => (g.project_id || g.total) && (matches(g.name) || g.boards.length))
})
const archived = computed(() => boards.value.filter((b) => b.archived && matches(b.name)))
const historyOpen = ref(false),
  activity = ref([]),
  older = ref(null),
  historyError = ref('')
let historyRequest = 0
async function loadActivity(before = null) {
  const request = ++historyRequest
  try {
    const page = await store.library('GET', '/history' + (before ? '?before=' + before : ''))
    if (request !== historyRequest) return
    activity.value = before ? [...activity.value, ...page.entries] : page.entries
    older.value = page.next_before
    historyError.value = ''
  } catch (issue) {
    if (request === historyRequest) historyError.value = issue.message
  }
}
watch([historyOpen, () => catalog.value?.revision], () => {
  if (historyOpen.value) loadActivity()
})
function changeText(value) {
  if (value === null) return '—'
  if (Array.isArray(value)) return value.map(changeText).join(', ') || '—'
  return (
    projects.value.find((p) => p.project_id === value)?.name ??
    boards.value.find((b) => b.board_id === value)?.name ??
    String(value)
  )
}
const actionNames = {
  'project.create': 'Project created',
  'project.update': 'Project renamed',
  'project.delete': 'Project deleted',
  'board.create': 'Board created',
  'board.organize': 'Board organization changed'
}
const copies = computed(() => {
  const counts = new Map()
  for (const board of boards.value)
    if (board.available) counts.set(board.board_id, (counts.get(board.board_id) ?? 0) + 1)
  return counts
})
const subtitles = {
  'new-project': 'New project',
  'rename-project': 'Rename project',
  'delete-project': 'Delete project',
  'new-board': 'New board',
  'rename-board': 'Rename board',
  move: 'Move board',
  archive: 'Archive board',
  restore: 'Restore board'
}
const hasName = computed(() =>
  ['new-project', 'rename-project', 'new-board', 'rename-board'].includes(draft.value?.action)
)
const hasProject = computed(() => ['new-board', 'move'].includes(draft.value?.action))
const primary = computed(
  () =>
    ({
      'new-project': 'Create project',
      'new-board': 'Create board',
      'rename-project': 'Save name',
      'rename-board': 'Save name',
      'delete-project': 'Delete project',
      move: 'Move board',
      archive: 'Archive board',
      restore: 'Restore board'
    })[draft.value?.action]
)

async function refresh() {
  const ticket = ++sequence
  try {
    const result = await store.library()
    if (ticket === sequence) {
      catalog.value = result
      failure.value = ''
    }
  } catch (issue) {
    if (ticket === sequence) failure.value = issue.message
  }
}
function refreshVisible() {
  if (!document.hidden) refresh()
}
function dismissMenu(event) {
  if (!event.target.closest('.menu-container')) menu.value = ''
}
onMounted(() => {
  refresh()
  timer = setInterval(refreshVisible, 4000)
  window.addEventListener('focus', refreshVisible)
  document.addEventListener('visibilitychange', refreshVisible)
  document.addEventListener('click', dismissMenu)
})
onBeforeUnmount(() => {
  sequence++
  clearInterval(timer)
  window.removeEventListener('focus', refreshVisible)
  document.removeEventListener('visibilitychange', refreshVisible)
  document.removeEventListener('click', dismissMenu)
})
async function edit(action, target = {}, projectId = null) {
  opener =
    document.activeElement?.closest('.menu-container')?.querySelector('button') ?? document.activeElement
  menu.value = ''
  formError.value = ''
  draft.value = {
    action,
    target,
    name: action.startsWith('rename') ? target.name : '',
    project_id: target.project_id ?? projectId
  }
  await nextTick()
  panel.value.showModal()
  field.value?.focus()
}
function close() {
  if (busy.value) return
  panel.value?.close()
  draft.value = null
  nextTick(() => opener?.isConnected && opener.focus())
}
async function submit() {
  if (busy.value) return
  const { action, target, name, project_id } = draft.value
  busy.value = true
  formError.value = ''
  try {
    const boardPath = '/boards/' + target.board_id
    switch (action) {
      case 'new-project':
        await store.library('POST', '/projects', { name })
        break
      case 'rename-project':
        await store.library('PATCH', '/projects/' + target.project_id, { name })
        break
      case 'delete-project':
        await store.library('DELETE', '/projects/' + target.project_id)
        break
      case 'new-board': {
        const board = await store.library('POST', '/boards', { name, project_id })
        if (boards.value.some((b) => b.board_id === board.board_id))
          store.notify('“' + board.name + '” already exists in this project.')
        break
      }
      case 'rename-board':
        await store.library('PATCH', boardPath, { name })
        break
      case 'move':
        await store.library('PATCH', boardPath, { project_id })
        break
      case 'archive':
      case 'restore':
        await store.library('PATCH', boardPath, { archived: action === 'archive' })
        break
    }
    query.value = ''
    await refresh()
    busy.value = false
    close()
  } catch (issue) {
    formError.value = issue.message
  } finally {
    busy.value = false
  }
}
const tones = ['#41736c', '#5a7194', '#80739a', '#ae745a', '#537b90', '#8d805a']
const tone = (id) => tones[parseInt(id.slice(-4), 16) % tones.length]
</script>
<template>
  <div class="workspace-view library" @keydown.esc="menu = ''">
    <header class="view-head">
      <div>
        <h1>Projects</h1>
        <p v-if="catalog">
          {{ projects.length }} {{ projects.length === 1 ? 'project' : 'projects' }} ·
          {{ boards.filter((b) => !b.archived).length }} active boards
        </p>
      </div>
      <div class="actions">
        <button class="minor-action" @click="edit('new-board')"><Columns3 :size="15" />New board</button>
        <button class="primary-action" @click="edit('new-project')">
          <FolderPlus :size="15" />New project
        </button>
      </div>
    </header>
    <div v-if="failure" class="error" role="alert">{{ failure }} <button @click="refresh">Retry</button></div>
    <p v-if="!catalog && !failure" role="status">Loading projects…</p>
    <template v-if="catalog">
      <label v-if="projects.length || boards.length" class="library-search"
        ><Search :size="16" /><input
          v-model="query"
          type="search"
          aria-label="Search projects and boards"
          placeholder="Search projects and boards"
      /></label>
      <section
        v-for="group in groups"
        :key="group.project_id ?? 'ungrouped'"
        class="project-group"
        :aria-label="group.name"
      >
        <header class="group-head">
          <Folder :size="19" />
          <h2>{{ group.name }}</h2>
          <span class="count">{{ group.total }}</span>
          <div class="actions">
            <button
              class="text-action"
              :aria-label="'Add board to ' + group.name"
              @click="edit('new-board', {}, group.project_id)"
            >
              <Plus :size="15" />Board
            </button>
            <div v-if="group.project_id" class="menu-container">
              <button
                class="icon-action"
                :aria-label="'Manage project ' + group.name"
                :aria-expanded="menu === group.project_id"
                @click="menu = menu === group.project_id ? '' : group.project_id"
              >
                <Ellipsis :size="17" />
              </button>
              <div v-if="menu === group.project_id" class="menu">
                <button @click="edit('rename-project', group)"><Pencil :size="14" />Rename project</button>
                <button @click="edit('delete-project', group)"><Trash2 :size="14" />Delete project</button>
              </div>
            </div>
          </div>
        </header>
        <div v-if="group.boards.length" class="board-grid">
          <article
            v-for="b in group.boards"
            :key="b.board_id + b.workspace"
            class="board-tile"
            :style="{ '--cover': tone(b.board_id) }"
          >
            <div class="board-cover" aria-hidden="true"><Columns3 :size="24" /></div>
            <div class="tile-body">
              <div>
                <a
                  v-if="b.available && copies.get(b.board_id) === 1"
                  :href="'/?board=' + encodeURIComponent(b.board_id) + '#/kanban'"
                  >{{ b.name }}</a
                >
                <strong v-else>{{ b.name }}</strong>
                <small v-if="!b.available">Unavailable · {{ b.workspace }}</small
                ><small v-else-if="copies.get(b.board_id) > 1">Multiple copies · {{ b.workspace }}</small>
              </div>
              <div class="menu-container">
                <button
                  class="icon-action"
                  :aria-label="'Manage board ' + b.name"
                  :aria-expanded="menu === b.workspace"
                  @click="menu = menu === b.workspace ? '' : b.workspace"
                >
                  <Ellipsis :size="16" />
                </button>
                <div v-if="menu === b.workspace" class="menu">
                  <button
                    :disabled="!b.available || copies.get(b.board_id) > 1"
                    @click="edit('rename-board', b)"
                  >
                    <Pencil :size="14" />Rename board
                  </button>
                  <button @click="edit('move', b)"><FolderOpen :size="14" />Move board</button>
                  <button @click="edit('archive', b)"><Archive :size="14" />Archive board</button>
                </div>
              </div>
            </div>
          </article>
        </div>
        <button v-else class="empty-group" @click="edit('new-board', {}, group.project_id)">
          <Plus :size="16" />Add the first board
        </button>
      </section>
      <div v-if="!groups.length && !archived.length" class="panel empty">
        <FolderOpen :size="26" />
        <h2>{{ term ? 'No matching projects or boards' : 'No projects yet' }}</h2>
        <button class="text-action" @click="term ? (query = '') : edit('new-project')">
          {{ term ? 'Clear search' : 'Create a project' }}
        </button>
      </div>
      <PortfolioPanel :projects="projects" :revision="catalog.revision" @saved="refresh"/>
      <details v-if="archived.length" class="archived">
        <summary>
          <Archive :size="16" />Archived boards ({{ archived.length }})<ChevronDown :size="14" />
        </summary>
        <div v-for="b in archived" :key="b.workspace">
          <strong>{{ b.name }}</strong
          ><button class="minor-action" :aria-label="'Restore ' + b.name" @click="edit('restore', b)">
            <ArchiveRestore :size="14" />Restore
          </button>
        </div>
      </details>
      <details
        v-if="catalog.revision"
        class="archived library-activity"
        @toggle="historyOpen = $event.target.open"
      >
        <summary>Project activity<ChevronDown :size="14" /></summary>
        <p v-if="historyError" role="alert">{{ historyError }}</p>
        <ol>
          <li v-for="e in activity" :key="e.revision">
            <strong>{{ e.label }}</strong> · {{ actionNames[e.operation] ?? e.operation }}
            <small
              >{{ e.actor }} · <time :datetime="e.at">{{ new Date(e.at).toLocaleString() }}</time></small
            >
            <small v-for="(change, key) in e.changes" :key="key"
              >{{ key === 'project_id' ? 'Project' : key }} · {{ changeText(change.before) }} →
              {{ changeText(change.after) }}</small
            >
          </li>
        </ol>
        <button v-if="older" class="minor-action" @click="loadActivity(older)">Older changes</button>
      </details>
    </template>
    <dialog
      v-if="draft"
      ref="panel"
      class="library-dialog"
      aria-labelledby="library-action"
      @cancel.prevent="close"
    >
      <form @submit.prevent="submit">
        <header>
          <h2 id="library-action">{{ subtitles[draft.action] }}</h2>
          <button class="icon-action" type="button" aria-label="Close dialog" :disabled="busy" @click="close">
            <X :size="16" />
          </button>
        </header>
        <label v-if="hasName" class="field"
          >{{ draft.action.endsWith('project') ? 'Project name' : 'Board name'
          }}<input ref="field" v-model.trim="draft.name" maxlength="150" required :disabled="busy"
        /></label>
        <label v-if="hasProject" class="field"
          >Project<select v-model="draft.project_id" :disabled="busy">
            <option :value="null">Ungrouped boards</option>
            <option v-for="p in projects" :key="p.project_id" :value="p.project_id">{{ p.name }}</option>
          </select></label
        >
        <p v-if="draft.action === 'delete-project'">
          Delete “{{ draft.target.name }}”? Its boards will appear under Ungrouped boards with their cards and
          history.
        </p>
        <p v-if="draft.action === 'archive'">
          Archive “{{ draft.target.name }}”? You can restore it here with its files and history.
        </p>
        <p v-if="draft.action === 'restore'">Return “{{ draft.target.name }}” to active boards?</p>
        <p v-if="formError" role="alert" class="error">{{ formError }}</p>
        <footer>
          <button type="button" class="minor-action" :disabled="busy" @click="close">Cancel</button
          ><button
            type="submit"
            class="primary-action"
            :class="{ danger: draft.action === 'delete-project' }"
            :disabled="busy || (hasName && !draft.name)"
          >
            {{ primary }}
          </button>
        </footer>
      </form>
    </dialog>
  </div>
</template>
<style scoped>
.library {
  max-width: 1450px;
}
.library-search {
  display: flex;
  align-items: center;
  gap: 8px;
  width: min(100%, 360px);
  padding: 0 10px;
  background: var(--surface);
  border: 1px solid var(--line);
  border-radius: 7px;
  color: var(--muted);
  margin: 0 0 24px;
}
.library .library-search input {
  border: 0;
  flex: 1;
  background: transparent;
  padding: 9px 0;
}
.project-group {
  border-top: 1px solid var(--line);
  padding: 18px 0 24px;
}
.group-head,
.tile-body,
.library-dialog header,
.library-dialog footer,
.archived > div {
  display: flex;
  align-items: center;
  gap: 9px;
}
.group-head {
  margin-bottom: 13px;
  color: var(--muted);
}
.group-head h2 {
  color: var(--ink);
  min-width: 0;
  overflow-wrap: anywhere;
}
.group-head > .actions {
  flex-shrink: 0;
}
.group-head .actions,
.tile-body > .menu-container {
  margin-left: auto;
}
.count {
  font-size: 12px;
}
.board-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(min(205px, 100%), 1fr));
  gap: 13px;
}
.board-tile {
  background: var(--surface);
  border: 1px solid var(--line);
  border-radius: 8px;
  position: relative;
  min-width: 0;
}
.board-tile:focus-within {
  z-index: 2;
}
.board-cover {
  background: var(--cover);
  color: #fff;
  display: flex;
  align-items: flex-end;
  height: 50px;
  border-radius: 7px 7px 0 0;
  padding: 10px 13px;
}
.board-cover svg {
  opacity: 0.8;
}
.tile-body {
  min-height: 48px;
  padding: 8px 10px 8px 14px;
}
.tile-body > div:first-child {
  min-width: 0;
}
.tile-body a {
  font-weight: 650;
  text-decoration: none;
  color: var(--ink);
  overflow-wrap: anywhere;
}
.tile-body a::after {
  content: '';
  position: absolute;
  inset: 0;
  border-radius: 8px;
}
.tile-body a:hover {
  text-decoration: underline;
}
.tile-body small {
  display: block;
  color: var(--muted);
  overflow-wrap: anywhere;
}
.menu-container {
  position: relative;
  flex: none;
}
.menu {
  z-index: 4;
  position: absolute;
  top: calc(100% + 4px);
  right: 0;
  min-width: 145px;
  background: var(--surface);
  border: 1px solid var(--line);
  border-radius: 7px;
  padding: 4px;
  box-shadow: 0 4px 15px #18252b20;
}
.menu button {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  border: 0;
  background: transparent;
  text-align: left;
}
.menu button:hover {
  background: var(--soft);
}
.empty-group {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  min-height: 48px;
  background: transparent;
  border-style: dashed;
  color: var(--muted);
}
.archived {
  border-top: 1px solid var(--line);
  padding: 16px 0;
}
.archived summary {
  display: flex;
  align-items: center;
  gap: 7px;
  cursor: pointer;
}
.archived > div {
  justify-content: space-between;
  margin-top: 8px;
}
.library-activity ol {
  list-style: none;
  padding: 0;
  display: grid;
  gap: 12px;
}
.library-activity li {
  overflow-wrap: anywhere;
}
.library-activity small {
  display: block;
  color: var(--muted);
}
.library-dialog {
  width: min(400px, 94vw);
  background: var(--surface);
  color: var(--ink);
  border: 1px solid var(--line);
  border-radius: 10px;
  padding: 20px;
}
.library-dialog::backdrop {
  background: #172a2f75;
}
.library-dialog form {
  display: grid;
  gap: 16px;
}
.library-dialog header {
  justify-content: space-between;
}
.library-dialog footer {
  justify-content: flex-end;
}
.library .danger {
  background: #a33c36;
  border-color: #a33c36;
  color: white;
}
</style>
