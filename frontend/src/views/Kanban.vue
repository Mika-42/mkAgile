<script setup>
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import Sortable from 'sortablejs'
import { Columns3, GripVertical, Plus, Settings2, Ellipsis, Layers3, X } from 'lucide-vue-next'
import { useWorkspace } from '../store.js'
import { useTaskFilters } from '../lib/taskView.js'
import TaskFilters from '../components/TaskFilters.vue'
import TaskCard from '../components/TaskCard.vue'
import '../components/tasks.css'

const store = useWorkspace()
const { filters, selected, filtered, clear } = useTaskFilters(store)
const lanes = ref(null)
const menu = ref(null)
const columnName = ref(null)
const columnInput = ref(null)
const addColumnButton = ref(null)
const savingColumn = ref(false)
const columnError = ref('')
let columnOpener
const instances = []
const columns = computed(() => store.board?.columns || [])
const grouped = computed(() => new Map(columns.value.map(col => [col.id, filtered.value.filter(task => task.status === col.id)])))
const totals = computed(() => new Map(columns.value.map(col => {
  const tasks = store.tasks.filter(task => task.status === col.id)
  return [col.id, { count: tasks.length, points: tasks.reduce((sum, task) => sum + (task.story_points || 0), 0) }]
})))

async function openColumnForm(event) {
  menu.value = null
  columnOpener = event.currentTarget
  if (columnName.value === null) columnName.value = ''
  await nextTick()
  columnInput.value?.form.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  columnInput.value?.focus({ preventScroll: true })
}

async function cancelColumn() {
  if (savingColumn.value) return
  columnName.value = null
  columnError.value = ''
  await nextTick()
  const trigger = columnOpener?.isConnected ? columnOpener : addColumnButton.value
  trigger?.focus()
}

async function createColumn() {
  const name = columnName.value?.trim()
  if (!name || savingColumn.value) return
  columnInput.value.focus({ preventScroll: true })
  savingColumn.value = true
  columnError.value = ''
  try {
    await store.mutate('POST', '/board/columns', { name })
    columnName.value = ''
    store.notify('Added column “' + name + '”')
    await nextTick()
    if (document.activeElement === columnInput.value) {
      columnInput.value?.form.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    }
  } catch (error) {
    columnError.value = error.message
  } finally {
    savingColumn.value = false
  }
}

function attach(node, options, persist) {
  let anchor
  let revision
  instances.push(Sortable.create(node, {
    animation: 120,
    ghostClass: 'kb-drag-ghost',
    ...options,
    onStart(event) {
      menu.value = null
      anchor = event.item.nextElementSibling
      revision = store.tasks.find(task => task.id === event.item.dataset.taskId)?.revision
    },
    async onEnd(event) {
      if (event.from === event.to && event.oldIndex === event.newIndex) return
      const next = event.item.nextElementSibling
      // Vue owns this DOM. Restore its original order before applying the server result.
      event.from.insertBefore(event.item, anchor?.parentNode === event.from ? anchor : null)
      try { await persist(event, next, revision) } catch (error) { store.notify(error.message) }
    }
  }))
}
function cleanup() { instances.splice(0).forEach(instance => instance.destroy()) }
let mounted = true
watch([lanes, () => columns.value.map(col => col.id).join('|')], async () => {
  cleanup()
  await nextTick()
  if (!mounted || !lanes.value || instances.length) return
  attach(lanes.value, { draggable: '.kb-lane', handle: '.drag-handle', direction: 'horizontal' }, async (event, next) => {
    const id = event.item.dataset.status
    const order = columns.value.filter(col => col.id !== id)
    const index = next ? order.findIndex(col => col.id === next.dataset.status) : order.length
    order.splice(index < 0 ? order.length : index, 0, columns.value.find(col => col.id === id))
    await store.mutate('PATCH', '/board', { columns: order.map(col => col.id) })
  })
  for (const zone of lanes.value.querySelectorAll('.kb-dropsite')) {
    attach(zone, { group: 'tasks', draggable: '.kb-card', emptyInsertThreshold: 28 }, async (event, next, revision) => {
      await store.mutate('POST', '/tasks/' + encodeURIComponent(event.item.dataset.taskId) + '/move', {
        status: event.to.dataset.status, before_id: next?.dataset.taskId || null, revision
      })
    })
  }
}, { flush: 'post', immediate: true })
onBeforeUnmount(() => { mounted = false; cleanup() })
</script>
<template>
  <section class="kb-view" @keydown.esc="menu = null">
    <header class="kb-page-heading"><div><h1>Kanban board</h1><p>{{ store.tasks.length }} {{ store.tasks.length === 1 ? 'task' : 'tasks' }} across {{ columns.length }} columns</p></div>
      <button class="kb-primary" @click="store.newTask(columns[0]?.id)"><Plus :size="16"/> New task</button>
    </header>
    <TaskFilters :filters="filters" :selected="selected" @clear="clear">
      <button type="button" class="kb-button" aria-controls="kb-column-creator" :aria-expanded="columnName !== null" @click="openColumnForm">
        <Columns3 :size="15"/> New column
      </button>
    </TaskFilters>
    <div v-if="filtered.length === 0 && store.tasks.length > 0 && (filters.search || selected)" class="kb-no-results">No tasks match these filters. <button class="kb-text-action" @click="clear">Clear filters</button></div>
    <div ref="lanes" class="kb-lanes">
      <section v-for="col in columns" :key="col.id" class="kb-lane" :data-status="col.id" :style="{ '--lane-color': col.color }" :aria-label="col.name">
        <header class="kb-lane-head">
          <span class="drag-handle" title="Drag to reorder column"><GripVertical :size="13"/></span>
          <i class="lane-dot"/><h2>{{ col.name }}</h2><span class="lane-count" :title="totals.get(col.id).count + ' tasks'">{{ totals.get(col.id).count }}</span>
          <button class="lane-menu-toggle" :aria-label="'Configure ' + col.name" :aria-expanded="menu === col.id" @click="menu = menu === col.id ? null : col.id"><Ellipsis :size="17"/></button>
          <div v-if="menu === col.id" class="lane-menu"><RouterLink :to="{ path:'/settings', query:{column:col.id} }"><Settings2 :size="14"/> Column settings</RouterLink></div>
        </header>
        <div class="lane-meta"><span><Layers3 :size="12"/> {{ totals.get(col.id).points }} pts</span><span v-if="col.wip_limit != null">WIP {{ totals.get(col.id).count }}/{{ col.wip_limit }}</span></div>
        <div class="kb-lane-body">
          <div class="kb-dropsite" :data-status="col.id">
            <TaskCard v-for="task in grouped.get(col.id)" :key="task.id" :task="task"/>
          </div>
          <button class="lane-add" :aria-label="'Add task to ' + col.name" @click="store.newTask(col.id)"><Plus :size="14"/> Add task</button>
        </div>
      </section>
      <div id="kb-column-creator" class="kb-column-creator">
        <button v-if="columnName === null" ref="addColumnButton" type="button" class="kb-add-column" @click="openColumnForm">
          <Plus :size="16"/> Add column
        </button>
        <form v-else class="kb-column-form" aria-label="New column" :aria-busy="savingColumn"
          @submit.prevent="createColumn" @keydown.esc.stop.prevent="cancelColumn">
          <input ref="columnInput" v-model="columnName" aria-label="Column name" placeholder="Column name"
            autocomplete="off" required :readonly="savingColumn" @input="columnError = ''">
          <div class="kb-column-actions">
            <button type="submit" class="kb-primary" :disabled="savingColumn || !columnName.trim()">Add column</button>
            <button type="button" class="kb-icon" aria-label="Cancel adding a column" title="Cancel"
              :disabled="savingColumn" @click="cancelColumn"><X :size="17"/></button>
          </div>
          <p v-if="columnError" class="kb-column-error" role="alert">{{ columnError }}</p>
        </form>
      </div>
    </div>
  </section>
</template>
