<script setup>
import { computed, ref, watch } from 'vue'
import { ArrowDown, ArrowUp, Pencil, Plus, Trash2, X } from 'lucide-vue-next'
import { useWorkspace } from '../store.js'
const props = defineProps({ focusId: String })
const store = useWorkspace()
const columns = computed(() => store.board?.columns ?? [])
const form = ref(null)
const editing = ref('')
const removing = ref(null)
const destination = ref('')
const busy = ref(false)
const error = ref('')
const count = id => store.tasks.filter(task => task.status === id).length
const kinds = ['pending','active','blocked','review','completed','cancelled']
function edit(column) {
  removing.value = null
  editing.value = column?.id || ''
  form.value = column ? { ...column } : { id:'', name:'', kind:'pending', color:'#178168', wip_limit:null, claimable:false }
  error.value = ''
}
watch(() => [props.focusId, columns.value.some(column => column.id === props.focusId)], ([id,exists]) => {
  if (id && exists) edit(columns.value.find(column => column.id === id))
}, { immediate:true })
async function run(operation) {
  if (busy.value) return
  busy.value = true
  error.value = ''
  try { await operation() } catch (cause) { error.value = cause.message } finally { busy.value = false }
}
function save() {
  return run(async () => {
    const data = { ...form.value, wip_limit: form.value.wip_limit === '' ? null : form.value.wip_limit }
    if (editing.value) delete data.id
    await store.mutate(editing.value ? 'PATCH' : 'POST', editing.value ? '/board/columns/' + encodeURIComponent(editing.value) : '/board/columns', data)
    form.value = null
    store.notify('Column saved')
  })
}
function reorder(index, step) {
  return run(async () => {
    const next = [...columns.value]
    next.splice(index + step, 0, next.splice(index, 1)[0])
    await store.mutate('PATCH','/board',{columns:next.map(col => col.id)})
  })
}
function prepareRemoval(column) {
  form.value = null
  removing.value = column
  destination.value = ''
  error.value = ''
}
function remove() {
  return run(async () => {
    const source = removing.value.id
    const tasks = store.tasks.filter(task => task.status === source)
    if (tasks.length && !destination.value) throw new Error('Choose a destination for these tasks.')
    await store.mutate('DELETE','/board/columns/' + encodeURIComponent(source),
      tasks.length ? {move_to: destination.value} : {})
    removing.value = null
    store.notify('Column removed')
  })
}
</script>
<template>
  <section class="panel">
    <header class="panel-head"><h2>Workflow columns</h2><button class="minor-action" @click="edit(null)"><Plus :size="15"/>Add column</button></header>
    <div class="view-table-wrap">
      <table><thead><tr><th>Column</th><th>Kind</th><th>Tasks / WIP limit</th><th>Claimable</th><th>Actions</th></tr></thead>
        <tbody><tr v-for="(column,index) in columns" :key="column.id">
          <td><span class="with-icon"><i class="dot" :style="{background:column.color}"/>{{column.name}}</span></td><td>{{column.kind}}</td><td>{{count(column.id)}} / {{column.wip_limit ?? '∞'}}</td><td>{{column.claimable ? 'Yes' : 'No'}}</td>
          <td><div class="column-actions"><button class="icon-action" :aria-label="'Move ' + column.name + ' up'" :disabled="busy || index===0" @click="reorder(index,-1)"><ArrowUp :size="14"/></button><button class="icon-action" :aria-label="'Move ' + column.name + ' down'" :disabled="busy || index===columns.length-1" @click="reorder(index,1)"><ArrowDown :size="14"/></button><button class="icon-action" :aria-label="'Edit ' + column.name" @click="edit(column)"><Pencil :size="14"/></button><button class="icon-action" :aria-label="'Remove ' + column.name" @click="prepareRemoval(column)"><Trash2 :size="14"/></button></div></td>
        </tr></tbody>
      </table>
    </div>
    <form v-if="form" class="panel-body subform" @submit.prevent="save">
      <div class="split-line"><h3>{{editing ? 'Edit column' : 'New column'}}</h3><button type="button" class="icon-action" aria-label="Close column form" @click="form=null"><X :size="14"/></button></div>
      <div class="fields">
        <label class="field">Column ID<input required v-model.trim="form.id" :disabled="!!editing"></label>
        <label class="field">Name<input required v-model.trim="form.name"></label>
        <label class="field">Kind<select v-model="form.kind"><option v-for="kind in kinds" :key="kind">{{kind}}</option></select></label>
        <label class="field">WIP limit<input v-model.number="form.wip_limit" type="number" min="1" step="1" placeholder="Unlimited"></label>
        <label class="field">Color<input v-model="form.color" type="color"></label>
        <label class="with-icon"><input type="checkbox" v-model="form.claimable"> Claimable</label>
      </div>
      <footer class="form-foot"><button class="minor-action" type="button" @click="form=null">Cancel</button><button class="primary-action" :disabled="busy">Save column</button></footer>
    </form>
    <form v-if="removing" class="panel-body subform" @submit.prevent="remove">
      <h3>Remove {{removing.name}}?</h3>
      <label v-if="count(removing.id)" class="field">Move {{count(removing.id)}} tasks to<select required v-model="destination"><option value="">Select destination</option><option v-for="column in columns.filter(col => col.id !== removing.id)" :key="column.id" :value="column.id">{{column.name}}</option></select></label>
      <p v-else class="muted micro">This column is empty.</p>
      <footer class="form-foot"><button type="button" class="minor-action" @click="removing=null">Cancel</button><button class="minor-action" :disabled="busy">{{count(removing.id) ? 'Move tasks and remove column' : 'Remove column'}}</button></footer>
    </form>
    <p v-if="error" class="error" role="alert">{{error}}</p>
  </section>
</template>
<style scoped>
.column-actions{display:flex;gap:5px}.subform{border-top:1px solid var(--line)}.subform>.split-line,.subform>h3{margin-bottom:15px}
</style>

