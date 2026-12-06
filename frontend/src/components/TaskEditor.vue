<script setup>
import { computed, nextTick, onMounted, ref, watch } from 'vue'
import { AlertTriangle, Check, Code2, Columns2, Eye, FileText, LockKeyhole, Trash2, X } from 'lucide-vue-next'
import { useWorkspace } from '../store.js'
import { displayName, priorities, types } from '../lib/taskView.js'
import { renderMarkdown, toggleCriterion } from '../lib/markdown.js'
import { dimensionSections } from '../../../shared/alm.js'
import ProjectReferences from './ProjectReferences.vue'
import ActivityFeed from './ActivityFeed.vue'
import './tasks.css'

const store = useWorkspace()
const id = store.editor.id
const task = computed(() => store.tasks.find(item => item.id === id))
const dialog = ref(null)
const draft = ref({})
const baseline = ref({})
const revision = ref(null)
const mode = ref('Source')
const templateId = ref('')
const saving = ref(false)
const historyOpen = ref(false)
const conflict = ref(false)
const errorText = ref('')
const confirmAction = ref('')
const reason = ref('')

function fields(item = {}) {
  return {
    title: item.title ?? '', type: item.type ?? 'feature', priority: item.priority ?? 'none',
    status: item.status ?? store.editor?.status, assignee: item.assignee ?? '',
    story_points: item.story_points ?? '', start_date: item.start_date ?? '', due_date: item.due_date ?? '',
    dependencies: [...(item.dependencies || [])], references:[...(item.references ?? [])], tags: (item.tags || []).join(', '),
    relations:[...(item.relations ?? [])], lifecycle_status:item.lifecycle_status ?? 'open', parent_id:item.parent_id ?? '', feature_id:item.feature_id ?? '', release_id:item.release_id ?? '', epic_id:item.epic_id ?? '', actual_start:item.actual_start ?? '', actual_finish:item.actual_finish ?? '', effort_hours:item.effort_hours ?? '',
    sprint: item.sprint ?? '', body: item.body ?? ''
  }
}
function initialize() {
  draft.value = fields(task.value)
  baseline.value = fields(task.value)
  revision.value = task.value?.revision || null
  conflict.value = !!id && !task.value
  errorText.value = ''
}
initialize()
onMounted(() => dialog.value.showModal())
const dirty = computed(() => JSON.stringify(draft.value) !== JSON.stringify(baseline.value))
const html = computed(() => renderMarkdown(draft.value.body, {file:'tasks/' + (id ?? 'draft') + '.md', resolveId:store.resolveDocumentId, newTab:true}))
const kind = computed(() => store.board?.columns.find(col => col.id === task.value?.status)?.kind)
const independentApproval = computed(() => store.board?.alm?.separate_approval === true)
watch(() => task.value?.revision, () => {
  if (!id || saving.value || task.value?.revision === revision.value) return
  if (dirty.value || !task.value) conflict.value = true
  else initialize()
})

let previousDefaults = fields()
function selectTemplate() {
  const template = store.templates.find(item => item.id === templateId.value)
  const defaults = fields({ ...template?.metadata, body: template?.body })
  for (const key of Object.keys(defaults)) {
    if (key !== 'status' && JSON.stringify(draft.value[key]) === JSON.stringify(previousDefaults[key])) {
      draft.value[key] = defaults[key]
    }
  }
  previousDefaults = defaults
}

function reconcile() {
  const latest = fields(task.value)
  for (const key of Object.keys(latest)) {
    if (JSON.stringify(draft.value[key]) === JSON.stringify(baseline.value[key])) draft.value[key] = latest[key]
  }
  baseline.value = latest
  revision.value = task.value.revision
  conflict.value = false
  errorText.value = ''
}

function requestClose() {
  if (saving.value) return
  if (dirty.value) confirmAction.value = 'discard'
  else store.closeEditor()
}
function inputData() {
  const data = {}
  for (const [key, value] of Object.entries(draft.value)) {
    if (id && JSON.stringify(value) === JSON.stringify(baseline.value[key])) continue
    if (key === 'tags') data.tags = [...new Set(value.split(',').map(tag => tag.trim()).filter(Boolean))]
    else if (['story_points','effort_hours'].includes(key)) data[key] = value === '' ? null : Number(value)
    else if (['start_date','due_date','actual_start','actual_finish','sprint','assignee','parent_id','feature_id','release_id','epic_id'].includes(key)) data[key] = value || null
    else data[key] = value
  }
  if (id) data.revision = revision.value
  else if (templateId.value) data.template = templateId.value
  return data
}
async function save(close = true) {
  if (saving.value || conflict.value) return
  saving.value = true
  errorText.value = ''
  try {
    await store.mutate(id ? 'PATCH' : 'POST', id ? '/tasks/' + encodeURIComponent(id) : '/tasks', inputData())
    store.notify(id ? 'Task updated' : 'Task created')
    if (close) store.closeEditor()
    else initialize()
  } catch (error) {
    errorText.value = error.message
    if (id && error.status === 409) {
      await store.reload()
      conflict.value = task.value?.revision !== revision.value
    }
  } finally { saving.value = false }
}
function checkCriterion(event) {
  if (!event.target.matches('input[data-line]')) return
  const immediate = id && !dirty.value && !saving.value && !conflict.value
  draft.value.body = toggleCriterion(draft.value.body, Number(event.target.dataset.line), event.target.checked)
  if (immediate) save(false)
}
async function perform() {
  if (confirmAction.value === 'discard') return store.closeEditor()
  if (dirty.value || conflict.value || saving.value) return
  const action = confirmAction.value
  const path = '/tasks/' + encodeURIComponent(id)
  errorText.value = ''
  saving.value = true
  try {
    await store.mutate(action === 'delete' ? 'DELETE' : 'POST', action === 'delete' ? path : path + '/' + action, {
      revision: revision.value, ...(['review', 'reject'].includes(action) ? { reason: reason.value.trim() } : {})
    })
    store.notify(action === 'delete' ? 'Task deleted' : 'Workflow updated')
    store.closeEditor()
  } catch (error) { errorText.value = error.message; confirmAction.value = '' }
  finally { saving.value = false }
}
function confirm(action) {
  reason.value = ''
  confirmAction.value = action
  nextTick(() => dialog.value?.querySelector('.confirm-action input, .confirm-action button')?.focus())
}
</script>
<template>
  <dialog ref="dialog" class="task-dialog" aria-labelledby="editor-heading" @cancel.prevent="requestClose">
    <form class="editor-form" @submit.prevent="save()">
      <header class="editor-header"><div class="editor-headline"><span class="editor-file-icon"><FileText :size="19"/></span>
        <div><h2 id="editor-heading">{{ id ? 'Task details' : 'New task' }}</h2><span v-if="id" class="task-id full-id">{{ id }}</span></div></div>
        <button type="button" class="kb-icon" aria-label="Close editor" @click="requestClose"><X :size="18"/></button>
      </header>
      <div class="editor-body">
        <div v-if="conflict" class="editor-alert" role="alert"><strong><AlertTriangle :size="16"/>{{ task ? 'This task changed on disk.' : 'This task is missing or invalid on disk.' }}</strong>
          <p>Your draft is still here. {{ task ? 'Review the latest values before saving.' : 'Copy any edits you want to keep.' }}</p>
          <template v-if="task"><details><summary>View external version</summary><pre>{{ JSON.stringify(fields(task), null, 2) }}</pre></details>
            <div class="editor-actions"><button class="kb-button" type="button" @click="initialize">Reload external version</button><button class="kb-button" type="button" @click="reconcile">Keep my edits on latest version</button></div></template>
        </div>
        <div v-if="errorText" role="alert" class="editor-alert">{{ errorText }}</div>
        <label v-if="!id && store.templates.length" class="edit-field">Template<select aria-label="Template" v-model="templateId" @change="selectTemplate"><option value="">Blank task</option><option v-for="t in store.templates" :key="t.id" :value="t.id">{{ displayName(t.id) }}</option></select></label>
        <label class="edit-field title-field">Title<input v-model="draft.title" required placeholder="Task title" autocomplete="off" autofocus/></label>
        <div class="editor-grid">
          <label class="edit-field">Status<select v-model="draft.status"><option v-for="col in store.board?.columns" :key="col.id" :value="col.id">{{ col.name }}</option></select></label>
          <label class="edit-field">Assignee<select v-model="draft.assignee"><option value="">Unassigned</option><option v-for="agent in store.agents" :key="agent.id" :value="agent.id">{{ agent.name }}</option></select></label>
          <label class="edit-field">Type<select v-model="draft.type"><option v-for="type in types" :key="type" :value="type">{{ displayName(type) }}</option></select></label>
          <label class="edit-field">Priority<select v-model="draft.priority"><option v-for="p in priorities" :key="p" :value="p">{{ displayName(p) }}</option></select></label>
          <label class="edit-field">Story points<input v-model.number="draft.story_points" type="number" min="0" step="any"/></label>
          <label class="edit-field">Sprint<input v-model="draft.sprint"/></label>
          <label class="edit-field">Start date<input v-model="draft.start_date" type="date"/></label>
          <label class="edit-field">Due date<input v-model="draft.due_date" type="date" :min="draft.start_date || undefined"/></label>
        </div>
        <label class="edit-field">Tags<input v-model="draft.tags" placeholder="Comma-separated tags"/></label>
        <details class="editor-dependencies" :open="draft.dependencies.length > 0"><summary>Dependencies <span>{{ draft.dependencies.length }}</span></summary>
          <div v-if="store.tasks.some(item => item.id !== id)" class="dependency-picker" role="group" aria-label="Dependencies"><label v-for="candidate in store.tasks.filter(item => item.id !== id)" :key="candidate.id"><input v-model="draft.dependencies" type="checkbox" :value="candidate.id"/>{{ candidate.title }}</label></div><p v-else>No other tasks in this workspace.</p>
        </details>
        <details class="task-dimensions"><summary>Planning and lifecycle</summary><div class="fields">
          <label class="edit-field">Lifecycle status<input v-model.trim="draft.lifecycle_status" required></label>
          <label class="edit-field">Parent task<select v-model="draft.parent_id"><option value="">None</option><option v-for="t in store.tasks.filter(t => t.id !== id)" :key="t.id" :value="t.id">{{t.title}}</option></select></label>
          <label v-for="(section,key) in dimensionSections" :key="key" class="edit-field">{{ {feature_id:'Feature',release_id:'Release',epic_id:'Epic'}[key] }}<select v-model="draft[key]"><option value="">None</option><option v-for="r in store.records.filter(r => r.section===section)" :key="r.id" :value="r.id">{{r.title}}</option></select></label>
          <label class="edit-field">Actual start<input type="date" v-model="draft.actual_start"></label><label class="edit-field">Actual finish<input type="date" v-model="draft.actual_finish"></label>
          <label class="edit-field">Planned effort (hours)<input type="number" min="0" step="any" v-model.number="draft.effort_hours"></label></div></details>
        <ProjectReferences v-model="draft.references" v-model:relations="draft.relations" :source="id ? 'task:' + id : undefined"/>
        <RouterLink v-if="id && !dirty" :to="{path:'/network',query:{node:'task:' + id}}" @click="store.closeEditor">View incoming and outgoing links</RouterLink>
        <div v-if="task?.warnings?.length" class="editor-alert"><p v-for="msg in task.warnings" :key="msg">{{ msg }}</p></div>
        <section class="markdown-editor">
          <div class="markdown-head"><h3>Markdown</h3><div class="mode-tabs" aria-label="Markdown view"><button v-for="[name, icon] in [['Source', Code2],['Preview', Eye],['Split', Columns2]]" :key="name" type="button" :aria-pressed="mode === name" @click="mode = name"><component :is="icon" :size="14"/>{{ name }}</button></div></div>
          <div class="markdown-panes" :class="{split:mode === 'Split'}">
            <textarea v-if="mode !== 'Preview'" v-model="draft.body" aria-label="Markdown source" spellcheck="true" placeholder="Describe the work and its acceptance criteria…"/>
            <div v-if="mode !== 'Source'" class="md-preview" aria-label="Rendered Markdown" @change="checkCriterion"><div v-if="html" v-html="html"></div><p v-else class="preview-placeholder">No Markdown content.</p></div>
          </div>
        </section>
        <details v-if="id" class="editor-dependencies" @toggle="historyOpen = $event.target.open">
          <summary>Task history</summary>
          <ActivityFeed v-if="historyOpen" :entity-id="id" entity-type="task"/>
        </details>
        <section v-if="id && (task?.claim || task?.blocked_reason || kind === 'review' || kind === 'blocked')" class="editor-workflow">
          <h3>Workflow</h3><p v-if="task?.claim"><LockKeyhole :size="14"/> {{ task.expired ? 'Expired claim' : 'Claimed' }} · {{ task.claim.agent_id }} · {{ task.claim.expires_at }}</p><p v-if="task?.blocked_reason">{{ task.blocked_reason }}</p>
          <div class="editor-actions"><button v-if="task?.expired" type="button" class="kb-button" :disabled="dirty || conflict" @click="confirm('recover')">Recover expired claim</button>
            <button v-if="kind === 'blocked'" type="button" class="kb-button" :disabled="dirty || conflict" @click="confirm('resolve')">Resolve block</button>
            <template v-if="kind === 'review'">
              <button v-if="independentApproval && !task.reviewed_by" type="button" class="kb-button" :disabled="dirty || conflict" @click="confirm('review')">Record review</button>
              <button type="button" class="kb-button" :disabled="dirty || conflict || (independentApproval && !task.reviewed_by)" @click="confirm('approve')">Approve</button>
              <button type="button" class="kb-button" :disabled="dirty || conflict" @click="confirm('reject')">Request changes</button>
            </template></div>
          <p v-if="kind === 'review' && task.reviewed_by">Reviewed by {{ task.reviewed_by }} · {{ task.review_reason }}</p>
        </section>
      </div>
      <div v-if="confirmAction" class="confirm-action" role="alert"><strong>{{ ({discard:'Discard unsaved changes?',delete:'Delete this task?',recover:'Recover the expired claim?',resolve:'Return this task to pending?',review:'Record your independent review?',approve:'Approve this task?',reject:'Request changes to this task?'})[confirmAction] }}</strong>
        <label v-if="['review','reject'].includes(confirmAction)" class="edit-field">Reason<input v-model="reason" required/></label>
        <div class="editor-actions"><button type="button" class="kb-button" @click="confirmAction = ''">Cancel</button><button type="button" class="kb-primary" :disabled="saving || (['review','reject'].includes(confirmAction) && !reason.trim())" @click="perform">Confirm</button></div>
      </div>
      <footer class="editor-footer"><button v-if="id" type="button" class="kb-icon delete-task" title="Delete task" aria-label="Delete task" :disabled="dirty || conflict || saving" @click="confirm('delete')"><Trash2 :size="16"/></button>
        <span class="draft-status">{{ dirty ? 'Unsaved changes' : (id ? 'Saved to workspace' : '') }}</span>
        <button type="button" class="kb-button" @click="requestClose">Close</button><button type="submit" class="kb-primary" :disabled="saving || conflict || !!confirmAction || (id && !dirty)"><Check :size="15"/>{{ id ? 'Save changes' : 'Create task' }}</button>
      </footer>
    </form>
  </dialog>
</template>
