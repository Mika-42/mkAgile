<script setup>
import { computed, ref, watch } from 'vue'
import { Bot, ChevronRight, Pencil, Plus, Trash2, UserRound, X } from 'lucide-vue-next'
import { useWorkspace } from '../store.js'
import { permissions, roleOptions } from '../../../shared/alm.js'
import ActivityFeed from '../components/ActivityFeed.vue'
import { summarize } from '../../../shared/reporting.js'
import '../components/workspace-views.css'

const store = useWorkspace()
const selectedId = ref('')
const form = ref(null)
const editingId = ref('')
const busy = ref(false)
const error = ref('')
const assignment = ref(''), issued=ref('')
const selected = computed(() => store.agents.find(agent => agent.id === selectedId.value))
const assigned = computed(() => store.tasks.filter(task => task.assignee === selectedId.value))
const unassigned = computed(() => store.tasks.filter(task => !task.assignee && !task.claim))
const stats = computed(() => summarize(assigned.value, store.board?.columns ?? []))
const columns = computed(() => Object.fromEntries((store.board?.columns ?? []).map(column => [column.id,column.name])))
watch(() => store.agents.map(agent => agent.id), ids => {
  if (!ids.includes(selectedId.value)) selectedId.value = ids[0] ?? ''
}, { immediate: true })

function select(agent) {
  issued.value=''
  selectedId.value = agent.id
  form.value = null
  error.value = ''
  assignment.value = ''
}
function openForm(agent) {
  editingId.value = agent?.id ?? ''
  form.value = agent ? { ...agent, skills: agent.skills.join(', ') } : {id:'',name:'',description:'',color:'#178168',skills:'',max_concurrent_tasks:1}
  form.value={kind:'agent',roles:[],permissions:['read','write'],available:true,weekly_capacity:null,responsibilities:'',model:'',...form.value}
  error.value = ''
}
async function perform(operation) {
  if (busy.value) return
  busy.value = true
  error.value = ''
  try { await operation() } catch (cause) { error.value = cause.message } finally { busy.value = false }
}
function save() {
  return perform(async () => {
    const values = { ...form.value, skills: form.value.skills.split(',').map(skill => skill.trim()).filter(Boolean) }
    if(values.weekly_capacity==='') values.weekly_capacity=null
    const id = values.id
    if (editingId.value) delete values.id
    await store.mutate(editingId.value ? 'PATCH' : 'POST', editingId.value ? '/agents/' + encodeURIComponent(id) : '/agents', values)
    selectedId.value = id
    form.value = null
    store.notify('Agent saved')
  })
}
function remove() {
  const agent = selected.value
  if (!agent || !window.confirm('Remove ' + agent.name + ' from this workspace?')) return
  return perform(async () => {
    await store.mutate('DELETE', '/agents/' + encodeURIComponent(agent.id))
    store.notify('Agent removed')
  })
}
function assign() {
  const task = unassigned.value.find(task => task.id === assignment.value)
  if (!task) return
  return perform(async () => {
    await store.mutate('PATCH', '/tasks/' + encodeURIComponent(task.id), {revision:task.revision,assignee:selectedId.value})
    assignment.value = ''
    store.notify('Task assigned')
  })
}
</script>
<template>
  <div class="workspace-view">
    <header class="view-head"><div><h1>Agents</h1><p>{{store.agents.length}} registered · {{store.tasks.filter(task => task.claim && !task.expired).length}} active claims</p></div><button class="primary-action" @click="openForm(null)"><Plus :size="16"/>Add agent</button></header>
    <div class="agent-layout">
      <section class="panel roster">
        <header class="panel-head"><h2>Registered agents</h2></header>
        <button v-for="agent in store.agents" :key="agent.id" class="agent-row" :aria-pressed="selectedId===agent.id && !form" @click="select(agent)">
          <span class="avatar" :style="{ color:agent.color }"><Bot :size="19"/></span><span class="row-text"><strong>{{agent.name}}</strong><small>{{agent.id}}</small></span><ChevronRight :size="15"/>
        </button>
        <div v-if="!store.agents.length" class="empty"><Bot :size="24"/><h3>No registered agents</h3><p>Add an agent to assign tasks.</p></div>
      </section>
      <section v-if="form" class="panel">
        <header class="panel-head"><h2>{{editingId ? 'Edit agent' : 'Register agent'}}</h2><button class="icon-action" aria-label="Close agent form" @click="form=null"><X :size="16"/></button></header>
        <form class="panel-body" @submit.prevent="save">
          <div class="fields">
            <label class="field">Agent ID<input v-model.trim="form.id" required :disabled="!!editingId" placeholder="agent-backend" autocomplete="off"></label>
            <label class="field">Name<input v-model.trim="form.name" required placeholder="Backend engineer"></label>
            <label class="field wide">Description<textarea v-model="form.description" rows="2"/></label>
            <label class="field wide">Skills (comma-separated)<input v-model="form.skills" placeholder="node, testing"></label>
            <label class="field">Resource type<select v-model="form.kind"><option value="agent">AI agent</option><option value="human">Human</option></select></label>
            <label class="field" v-if="form.kind==='agent'">Model<input v-model="form.model"></label>
            <label class="field">Weekly capacity (hours)<input type="number" min="0" max="168" step="any" v-model.number="form.weekly_capacity"></label>
            <label class="field">Responsibilities<input v-model="form.responsibilities"></label><label><input type="checkbox" v-model="form.available"> Available for assignments</label>
            <fieldset><legend>Roles</legend><label v-for="role in roleOptions" :key="role"><input type="checkbox" :value="role" v-model="form.roles">{{role}} </label></fieldset>
            <fieldset><legend>MCP permissions</legend><label v-for="p in permissions" :key="p"><input type="checkbox" :value="p" v-model="form.permissions">{{p}} </label></fieldset>
            <label class="field">Maximum concurrent claims<input type="number" min="1" step="1" required v-model.number="form.max_concurrent_tasks"></label>
            <label class="field">Agent color<input type="color" v-model="form.color"></label>
          </div>
          <p v-if="error" class="error" role="alert">{{error}}</p>
          <footer class="form-foot"><button class="minor-action" type="button" @click="form=null">Cancel</button><button class="primary-action" :disabled="busy">Save agent</button></footer>
        </form>
      </section>
      <section v-else-if="selected" class="panel">
        <header class="panel-head"><h2><UserRound :size="16"/>{{selected.name}}</h2><div class="actions"><button class="icon-action" aria-label="Edit agent" @click="openForm(selected)"><Pencil :size="15"/></button><button class="icon-action" aria-label="Remove agent" :disabled="busy" @click="remove"><Trash2 :size="15"/></button></div></header>
        <div class="panel-body stack">
          <span class="mono muted">{{selected.id}}</span><p v-if="selected.description">{{selected.description}}</p>
          <div v-if="selected.skills.length" class="skills"><span v-for="skill in selected.skills" :key="skill">{{skill}}</span></div>
          <dl class="agent-stats">
            <div><dt>Assigned</dt><dd>{{stats.total}}</dd></div><div><dt>Active claims</dt><dd>{{stats.claims}} / {{selected.max_concurrent_tasks}}</dd></div><div><dt>Blocked</dt><dd>{{stats.blocked}}</dd></div><div><dt>In review</dt><dd>{{stats.review}}</dd></div><div><dt>Completed</dt><dd>{{stats.completed}}</dd></div><div><dt>Points completed</dt><dd>{{stats.completedPoints}} / {{stats.points}}</dd></div>
          </dl>
          <h3>Assigned tasks</h3>
          <button v-for="task in assigned" :key="task.id" class="assigned-task" @click="store.openTask(task)"><span>{{task.title}}</span><small>{{columns[task.status] || task.status}}</small></button>
          <p v-if="!assigned.length" class="muted micro">No tasks assigned.</p>
          <div class="stack"><p>{{selected.kind || 'agent'}} · {{selected.available===false?'Unavailable':'Available'}} · {{selected.weekly_capacity ?? '—'}} hours/week</p>
            <p v-if="selected.responsibilities">{{selected.responsibilities}}</p><button class="minor-action" @click="perform(async()=>{issued=(await store.mutate('POST','/alm/agents/'+selected.id+'/credential',{})).credential})">Issue or rotate MCP credential</button>
            <label v-if="issued" class="field">Credential shown once<input readonly :value="issued" @focus="$event.target.select()"></label>
            <details><summary>Resource activity</summary><ActivityFeed :actor="selected.id" :calls="true"/></details></div>
          <form v-if="unassigned.length" class="actions" @submit.prevent="assign"><select v-model="assignment" aria-label="Unassigned task" required><option value="">Select an unassigned task</option><option v-for="task in unassigned" :key="task.id" :value="task.id">{{task.title}}</option></select><button class="minor-action" :disabled="!assignment || busy">Assign task</button></form>
          <p v-if="error" class="error" role="alert">{{error}}</p>
        </div>
      </section>
    </div>
  </div>
</template>
<style scoped>
.agent-layout{display:grid;grid-template-columns:minmax(210px,0.6fr) minmax(0,1.4fr);gap:18px;align-items:start}.agent-layout .panel{margin:0}.agent-row{width:100%;background:transparent;border:0;border-bottom:1px solid var(--line);border-radius:0;display:flex;align-items:center;gap:10px;text-align:left;padding:14px;color:var(--ink);cursor:pointer}.agent-row:last-child{border-bottom:0}.agent-row[aria-pressed=true],.agent-row:hover{background:var(--soft)}.row-text{flex:1;display:grid;gap:3px}.row-text small,.assigned-task small{color:var(--muted);font-size:12px}.avatar{width:33px;height:33px;border:1px solid var(--line);background:var(--surface);border-radius:6px;display:grid;place-items:center}.skills{display:flex;gap:5px;flex-wrap:wrap}.skills span{font-size:12px;background:var(--soft);padding:3px 7px;border-radius:4px}
.agent-stats{margin:0 0 10px;display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:12px;padding:16px 0;border-block:1px solid var(--line)}.agent-stats dt{font-size:12px;color:var(--muted)}.agent-stats dd{font-size:19px;margin:4px 0 0;font-weight:600}.assigned-task{display:flex;align-items:center;justify-content:space-between;gap:10px;border:0;border-bottom:1px solid var(--line);background:transparent;color:var(--ink);border-radius:0;padding:7px 0;cursor:pointer;text-align:left}
@media(max-width:750px){.agent-layout{grid-template-columns:1fr}}
</style>

