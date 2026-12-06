<script setup>
import { useRoute, useRouter } from 'vue-router'
import { computed, nextTick, ref, watch } from 'vue'
import { BookOpen, Clock3, FileText, MessageSquare, Pencil, Plus, Search } from 'lucide-vue-next'
import { useWorkspace } from '../store.js'
import { statusesFor } from '../../../shared/records.js'
import { renderMarkdown } from '../lib/markdown.js'
import ActivityFeed from '../components/ActivityFeed.vue'
import DocumentControl from '../components/DocumentControl.vue'
import { recordType, sectionModule } from '../../../shared/alm.js'
import RecordEditor from '../components/RecordEditor.vue'
import '../components/workspace-views.css'

const props = defineProps({section:{type:String, required:true}})
const route = useRoute(), router = useRouter()
const store = useWorkspace()
const definition = computed(() => store.board.record_sections.find(s => s.id === props.section))
const enabled=computed(()=>store.modules[sectionModule(props.section)]!==false)
const decisions = computed(() => props.section === 'ADR')
const noun = computed(() => decisions.value ? 'decision' : 'document')
const entries = computed(() => store.records.filter(record => record.section === props.section))
const recordStatusLabels = computed(() => statusesFor(props.section))
const query = ref('')
const status = ref('')
const selectedId = ref(typeof route.query.record === 'string' ? route.query.record : '')
watch(() => route.query.record, id => { if (typeof id === 'string') selectedId.value = id })
const editor = ref(null)
const heading = ref(null)
const historyOpen = ref(false)
const byId = computed(() => new Map(store.records.map((adr) => [adr.id, adr])))
const filtered = computed(() => {
  const term = query.value.trim().toLowerCase()
  return entries.value.filter(
    (adr) =>
      (!status.value || adr.status === status.value) &&
      (!term ||
        [adr.id, adr.title, adr.rationale, adr.body].some((value) => value?.toLowerCase().includes(term)))
  )
})
watch(
  filtered,
  (items) => {
    if (!items.some((adr) => adr.id === selectedId.value)) selectedId.value = items[0]?.id ?? ''
  },
  { immediate: true }
)
const selected = computed(() => byId.value.get(selectedId.value))
watch(selectedId, () => {
  historyOpen.value = false
})
const notes = computed(() => renderMarkdown(selected.value?.body, {readOnly:true, file:'records/' + selectedId.value + '.md', resolveId:store.resolveDocumentId}))
const date = (value) =>
  new Date(value).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' })

async function select(id, clearFilters = false) {
  if (clearFilters) {
    query.value = ''
    status.value = ''
  }
  const record = byId.value.get(id)
  if (record && record.section !== props.section) return router.push({path:'/records/' + record.section, query:{record:id}})
  selectedId.value = id
  await router.replace({path:route.path, query:{record:id}})
  await nextTick()
  heading.value?.focus({ preventScroll: !window.matchMedia('(max-width: 760px)').matches })
}
function saved(id) {
  editor.value = null
  select(id, true)
  store.notify(decisions.value ? 'Decision saved' : 'Document saved')
}
function removed() {
  editor.value = null
  store.notify(decisions.value ? 'Decision deleted' : 'Document deleted')
}
</script>
<template>
  <div class="workspace-view records">
    <RouterLink to="/records" class="back-link">← All record sections</RouterLink>
    <header class="view-head">
      <div>
        <h1>{{ definition?.name ?? 'Unknown section' }}</h1>
        <p v-if="definition">{{ definition.id }} · {{ definition.description }}</p>
      </div>
      <RouterLink v-if="definition?.id==='BASE'" class="minor-action" to="/lifecycle?view=control">Capture baseline</RouterLink>
      <button v-else-if="definition && enabled" class="primary-action" :disabled="Boolean(editor)" @click="editor = {}">
        <Plus :size="16" />New {{ noun }}
      </button>
    </header>
    <p v-if="definition && !enabled" role="status">This module is disabled in this project.</p>
    <p v-if="!definition" role="alert">This section does not exist on this board.</p>
    <section v-else-if="!entries.length && !editor" class="panel empty">
      <BookOpen :size="28" />
      <h2>No {{ noun }}s yet</h2>
      <p>Create the first {{ noun }} in this section.</p>
    </section>
    <div v-else class="journal-layout">
      <aside class="panel journal-index" :aria-label="decisions ? 'Decision journal' : 'Document list'">
        <div class="index-tools">
          <label class="search"
            ><Search :size="15" aria-hidden="true" />
            <input
              v-model="query"
              type="search"
              :aria-label="'Search ' + noun + 's'"
              :placeholder="'Search ' + noun + 's'"
              :disabled="Boolean(editor)"
            />
          </label>
          <select v-model="status" aria-label="Filter by status" :disabled="Boolean(editor)">
            <option value="">All statuses</option>
            <option v-for="(label, value) in recordStatusLabels" :key="value" :value="value">
              {{ label }}
            </option>
          </select>
        </div>
        <div class="decision-list">
          <button
            v-for="adr in filtered"
            :key="adr.id"
            class="decision-row"
            :aria-pressed="selectedId === adr.id"
            :disabled="Boolean(editor)"
            @click="select(adr.id)"
          >
            <span class="row-meta"
              ><span class="mono">{{ adr.id }}</span>
              <span class="status-pill" :data-state="adr.status">{{
                recordStatusLabels[adr.status]
              }}</span></span
            >
            <strong>{{ adr.title }}</strong>
          </button>
          <p v-if="!filtered.length" class="index-empty">
            {{ entries.length ? 'No matching ' + noun + 's.' : 'No ' + noun + 's yet.' }}
          </p>
        </div>
      </aside>
      <RecordEditor
        v-if="editor"
        :section="section"
        :record="editor.record"
        @saved="saved"
        @removed="removed"
        @cancel="editor = null"
      />
      <article v-else-if="selected" class="panel decision-detail" :aria-label="selected.id">
        <header class="decision-head">
          <div class="decision-meta">
            <span class="mono">{{ selected.id }}</span>
            <span class="status-pill" :data-state="selected.status">{{
              recordStatusLabels[selected.status]
            }}</span>
            <button v-if="enabled && selected.section!=='BASE' && (!selected.control?.stage || selected.control.stage==='draft')" class="minor-action" @click="editor = { record: selected }">
              <Pencil :size="14" />Edit {{ noun }}
            </button>
          </div>
          <h2 ref="heading" tabindex="-1">{{ selected.title }}</h2>
          <p class="muted micro">
            Updated
            <time :datetime="selected.updated_at" :title="selected.updated_at">{{
              date(selected.updated_at)
            }}</time>
          </p>
        </header>
        <div class="document-body">
          <aside v-if="selected.rationale" class="rationale" role="note" aria-label="Status rationale">
            <MessageSquare :size="17" aria-hidden="true" />
            <div>
              <h3>Status rationale</h3>
              <p>{{ selected.rationale }}</p>
            </div>
          </aside>
          <div v-if="selected.body" class="decision-notes" :aria-label="decisions ? 'Decision notes' : 'Document body'" v-html="notes" />
          <dl v-if="Object.keys(selected.attributes ?? {}).length" class="record-properties"><template v-for="(value,key) in selected.attributes" :key="key"><dt>{{recordType(section).fields[key]?.label ?? key}}</dt><dd>{{value ?? '—'}}</dd></template></dl>
          <div v-if="selected.relations?.length"><h3>Typed relations</h3><ul><li v-for="r in selected.relations" :key="r.type+r.target">{{r.type.replaceAll('_',' ')}} · <RouterLink :to="{path:'/network',query:{node:r.target}}">{{r.target}}</RouterLink></li></ul></div>
          <div class="relationships">
            <section
              v-for="[field, label] in [
                ['dependencies', 'Depends on'],
                ['dependents', 'Required by']
              ]"
              :key="field"
            >
              <h3>{{ label }}</h3>
              <p v-if="!selected[field].length" class="muted micro">None</p>
              <template v-for="id in selected[field]" :key="id">
                <button v-if="byId.has(id)" class="record-link" @click="select(id, true)">
                  <FileText :size="14" /><span class="mono">{{ id }}</span
                  ><span>{{ byId.get(id).title }}</span>
                </button>
                <span v-else class="muted">{{ id }} · Missing record</span>
              </template>
            </section>
          </div>
          <div class="linked-documents"><h3>Project links</h3>
            <ul v-if="selected.references?.length"><li v-for="key in selected.references" :key="key"><RouterLink :to="{path:'/network',query:{node:key}}">{{ key }}</RouterLink></li></ul>
            <RouterLink :to="{path:'/network',query:{node:'record:' + selected.id}}">View incoming and outgoing links</RouterLink>
          </div>
        </div>
        <DocumentControl :key="'control'+selected.id" :document="selected"/>
        <details :key="selected.id" class="decision-history" @toggle="historyOpen = $event.target.open">
          <summary><Clock3 :size="15" />{{ decisions ? 'Decision history' : 'Document history' }}</summary>
          <ActivityFeed v-if="historyOpen" entity-type="record" :entity-id="selected.id" />
        </details>
      </article>
    </div>
  </div>
</template>
<style scoped>
.record-properties{display:grid;grid-template-columns:auto 1fr;gap:8px 20px}.record-properties dt{color:var(--muted)}.record-properties dd{margin:0;white-space:pre-wrap}
.back-link{display:inline-block;margin-bottom:14px;text-decoration:none}.linked-documents{display:grid;gap:7px;margin:16px 0 0}.linked-documents ul{margin:0;padding-left:20px}
.journal-layout {
  display: grid;
  grid-template-columns: minmax(230px, 0.75fr) minmax(0, 1.65fr);
  gap: 18px;
  align-items: start;
}
.records .journal-layout > .panel {
  margin: 0;
}
.journal-index {
  overflow: hidden;
}
.index-tools {
  display: grid;
  gap: 8px;
  padding: 14px;
  border-bottom: 1px solid var(--line);
}
.search {
  display: flex;
  position: relative;
  align-items: center;
}
.search svg {
  position: absolute;
  left: 10px;
  color: var(--muted);
}
.records .search input {
  width: 100%;
  padding-left: 32px;
}
.decision-list {
  max-height: 65vh;
  overflow-y: auto;
}
.index-empty {
  padding: 18px;
  color: var(--muted);
}
.decision-row {
  display: grid;
  width: 100%;
  min-width: 0;
  gap: 7px;
  padding: 13px 15px;
  border: 0;
  border-bottom: 1px solid var(--line);
  border-radius: 0;
  text-align: left;
}
.decision-row:last-child {
  border-bottom: 0;
}
.decision-row[aria-pressed='true'] {
  background: var(--soft);
  box-shadow: inset 3px 0 var(--accent);
}
.decision-row:hover:enabled {
  background: var(--nav);
}
.decision-row:focus-visible {
  outline-offset: -3px;
}
.decision-row strong,
.record-link {
  overflow-wrap: anywhere;
}
.row-meta,
.decision-meta,
.decision-history summary {
  display: flex;
  gap: 10px;
  align-items: center;
}
.row-meta {
  justify-content: space-between;
}
.mono {
  color: var(--muted);
}
.status-pill {
  display: inline-flex;
  gap: 5px;
  align-items: center;
  padding: 2px 7px;
  border-radius: 12px;
  background: var(--nav);
  color: var(--ink);
  font-size: 11px;
  font-weight: 650;
}
.status-pill::before {
  content: '';
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: var(--dot);
}
[data-state='pending'] {
  --dot: #be8728;
}
[data-state='adopted'] {
  --dot: #20876a;
}
[data-state='rejected'] {
  --dot: #c65a51;
}
.decision-head,
.document-body {
  padding: clamp(16px, 2.4vw, 28px);
}
.decision-head {
  border-bottom: 1px solid var(--line);
}
.decision-meta {
  flex-wrap: wrap;
}
.decision-meta button {
  margin-left: auto;
}
.decision-head h2 {
  font-size: clamp(20px, 2.2vw, 27px);
  margin: 14px 0 7px;
}
.decision-head h2:focus {
  outline: none;
}
.document-body {
  display: grid;
  gap: 22px;
}
.rationale {
  position: relative;
  display: flex;
  align-items: flex-start;
  gap: 10px;
  padding: 14px 16px;
  background: var(--soft);
  border-radius: 0 9px 9px 9px;
}
.rationale::before {
  position: absolute;
  top: -7px;
  left: 0;
  content: '';
  border-bottom: 8px solid var(--soft);
  border-right: 9px solid transparent;
}
.rationale svg {
  color: var(--accent);
}
.rationale h3 {
  margin: 0 0 4px;
}
.rationale p {
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
.decision-notes {
  overflow-wrap: anywhere;
  min-width: 0;
}
.decision-notes :deep(pre) {
  overflow-x: auto;
  padding: 10px;
  background: var(--nav);
  border-radius: 5px;
}
.decision-notes :deep(img) {
  max-width: 100%;
}
.decision-notes :deep(h2),
.decision-notes :deep(h3),
.decision-notes :deep(p) {
  margin: 0 0 0.6em;
}
.relationships {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 18px;
  border-top: 1px solid var(--line);
  padding-top: 16px;
}
.relationships section {
  min-width: 0;
  display: grid;
  align-content: start;
  gap: 6px;
}
.record-link {
  display: flex;
  align-items: baseline;
  flex-wrap: wrap;
  gap: 5px;
  text-align: left;
  width: fit-content;
  color: var(--accent);
}
.decision-history {
  border-top: 1px solid var(--line);
}
.decision-history summary {
  cursor: pointer;
  color: var(--muted);
  padding: 13px 20px;
  font-weight: 550;
}
.decision-history summary::after {
  content: '+';
  margin-left: auto;
}
.decision-history[open] summary::after {
  content: '−';
}
@media (max-width: 760px) {
  .journal-layout {
    grid-template-columns: minmax(0, 1fr);
  }
  .decision-list {
    max-height: 230px;
  }
  .relationships {
    grid-template-columns: minmax(0, 1fr);
  }
}
</style>
