<script setup>
import { computed, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useWorkspace } from '../store.js'
import { useProjectReport } from '../lib/useProjectReport.js'
import '../components/workspace-views.css'

const tabs = [
  ['traceability', 'Traceability', 'requirements', 'REQ'],
  ['impact', 'Impact analysis', 'affected'],
  ['risks', 'Risk register', 'risks', 'RISK'],
  ['releases', 'Releases', 'releases', 'REL'],
  ['resources', 'Resource workload', 'resources'],
  ['compliance', 'Compliance', 'requirements', 'COMPL'],
  ['standards', 'Shared standards', 'standards'],
  ['control', 'Document control', 'documents'],
  ['context', 'Task context', 'linked'],
  ['automation', 'Workflow rules', 'rules', 'RULE']
]
const columns = {
  traceability: [
    'title',
    'specifications',
    'architecture',
    'tasks',
    'tests',
    'standards',
    'evidence',
    'verified'
  ],
  impact: ['title', 'depth', 'path'],
  risks: ['title', 'likelihood', 'severity', 'score', 'state', 'owner', 'response', 'mitigations'],
  releases: [
    'title',
    'version',
    'target_date',
    'actual_date',
    'state',
    'milestones',
    'deliverables',
    'tasks',
    'notes'
  ],
  resources: [
    'name',
    'kind',
    'skills',
    'roles',
    'available',
    'responsibilities',
    'weekly_capacity',
    'planned_hours',
    'load_percent',
    'assigned'
  ],
  compliance: ['title', 'applicability', 'assessment', 'standards', 'evidence', 'evidence_gap', 'violations'],
  standards: ['title', 'record_id', 'revision', 'status', 'body'],
  control: ['id', 'title', 'stage', 'reviewer', 'approver', 'revision'],
  context: ['title', 'type', 'depth', 'body', 'path'],
  automation: ['id', 'title', 'status', 'attributes']
}
const store = useWorkspace(),
  route = useRoute(),
  router = useRouter()
const available = computed(() =>
  tabs.filter(([k]) => store.modules[k === 'standards' ? 'compliance' : k] !== false)
)
const tab = computed(() => available.value.find((t) => t[0] === route.query.view) ?? available.value[0])
const view = computed(() => tab.value?.[0]),
  selected = ref(''),
  depth = ref(3),
  baseline = ref(''),
  busy = ref(false),
  message = ref('')
const choices = computed(() => [
  ...store.tasks.map((t) => ({ key: 'task:' + t.id, title: t.title })),
  ...(view.value === 'context'
    ? []
    : [
        ...store.records.map((r) => ({ key: 'record:' + r.id, title: r.title })),
        ...store.standards
          .filter((s) => s.available)
          .map((s) => ({ key: 'standard:' + s.id, title: s.title })),
        ...store.templates.map((t) => ({ key: 'template:' + t.id, title: t.id })),
        { key: 'guide:AGENTS', title: 'Workspace guide' }
      ])
])
watch(
  [view, choices, () => route.query.key],
  () => {
    const keys = choices.value.map((c) => c.key)
    selected.value = keys.includes(route.query.key)
      ? route.query.key
      : keys.includes(selected.value)
        ? selected.value
        : (keys[0] ?? '')
  },
  { immediate: true }
)
const needsKey = computed(() => view.value === 'impact' || view.value === 'context')
const path = computed(() =>
  !view.value || (needsKey.value && !selected.value)
    ? null
    : '/alm/' +
      view.value +
      (needsKey.value ? '?' + new URLSearchParams({ key: selected.value, depth: depth.value }) : '')
)
const { data, error } = useProjectReport(() => path.value)
const rows = computed(() => (tab.value ? (data.value?.[tab.value[2]] ?? []) : []))
function select(v) {
  router.replace({ path: '/lifecycle', query: { view: v } })
}
function valueText(value) {
  if (value == null || value === '') return '—'
  if (Array.isArray(value))
    return (
      value
        .map((v) => (v?.relation ? v.source + ' ' + v.relation + ' ' + v.target : String(v)))
        .join(' → ') || '—'
    )
  if (typeof value === 'object')
    return Object.entries(value)
      .map(([k, v]) => k.replaceAll('_', ' ') + ' · ' + v)
      .join('\n')
  if (typeof value === 'boolean') return value ? 'Yes' : 'No'
  return String(value)
}
function recordPath(id) {
  return { path: '/records/' + id.split('-')[0], query: { record: id } }
}
async function capture() {
  busy.value = true
  try {
    const b = await store.mutate('POST', '/alm/baselines', { title: baseline.value })
    baseline.value = ''
    router.push(recordPath(b.id))
  } catch (e) {
    message.value = e.message
  } finally {
    busy.value = false
  }
}
</script>
<template>
  <div class="workspace-view lifecycle">
    <header class="view-head">
      <div>
        <h1>Lifecycle</h1>
        <p>{{ store.board?.name }}</p>
      </div>
    </header>
    <div v-if="tab" class="layout">
      <nav aria-label="Lifecycle modules" class="panel module-nav">
        <button
          v-for="[key, label] in available"
          :key="key"
          :aria-current="key === view ? 'page' : undefined"
          @click="select(key)"
        >
          {{ label }}
        </button>
      </nav>
      <section class="panel">
        <header class="panel-head">
          <h2>{{ tab[1] }}</h2>
          <RouterLink v-if="tab[3]" class="text-action" :to="'/records/' + tab[3]">Manage records</RouterLink
          ><RouterLink v-if="view === 'resources'" to="/agents">Manage resources</RouterLink>
        </header>
        <div class="panel-body stack">
          <div v-if="needsKey" class="fields">
            <label class="field"
              >{{ view === 'context' ? 'Task' : 'Changed element'
              }}<select v-model="selected">
                <option v-for="c in choices" :key="c.key" :value="c.key">{{ c.title }}</option>
              </select></label
            >
            <label class="field"
              >Relationship depth<input type="number" min="1" max="12" v-model.number="depth"
            /></label>
          </div>
          <form v-if="view === 'control'" class="actions" @submit.prevent="capture">
            <label class="field">Baseline name<input v-model.trim="baseline" required /></label
            ><button class="minor-action" :disabled="busy || !baseline">Capture baseline</button>
          </form>
          <p v-if="message || error" role="alert" class="error">{{ message || error }}</p>
          <template v-if="data && path">
            <div v-if="view === 'risks'" class="heat">
              <h3>Risk criticality</h3>
              <table aria-label="Risk counts by likelihood and severity">
                <thead>
                  <tr>
                    <th>Likelihood / severity</th>
                    <th v-for="s in 5" :key="s">{{ s }}</th>
                  </tr>
                </thead>
                <tbody>
                  <tr v-for="l in [5, 4, 3, 2, 1]" :key="l">
                    <th>{{ l }}</th>
                    <td
                      v-for="s in 5"
                      :key="s"
                      :class="{ high: s * l >= 15, moderate: s * l >= 6 && s * l < 15 }"
                    >
                      {{ data.matrix?.[l - 1]?.[s - 1] ?? 0 }}
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
            <article v-if="view === 'context' && data.task">
              <h3>{{ data.task.title }}</h3>
              <p class="pre">{{ data.task.body }}</p>
            </article>
            <div v-if="rows.length" class="view-table-wrap">
              <table>
                <thead>
                  <tr>
                    <th v-for="c in columns[view]" :key="c">{{ c.replaceAll('_', ' ') }}</th>
                  </tr>
                </thead>
                <tbody>
                  <tr v-for="r in rows" :key="r.id ?? r.key">
                    <td v-for="c in columns[view]" :key="c">
                      <RouterLink
                        v-if="c === 'title' && r.id && !['standards', 'resources'].includes(view)"
                        :to="recordPath(r.id)"
                        >{{ r.title }}</RouterLink
                      >
                      <RouterLink
                        v-else-if="c === 'title' && r.key"
                        :to="{ path: '/network', query: { node: r.key } }"
                        >{{ r.title }}</RouterLink
                      >
                      <template v-else>{{ valueText(r[c]) }}</template>
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
            <p v-else>{{ needsKey ? 'No related elements at this depth.' : 'No entries yet.' }}</p>
          </template>
          <p v-else-if="!path">Create a task to build its context.</p>
          <p v-else-if="!error" role="status">Loading…</p>
        </div>
      </section>
    </div>
    <p v-else>No lifecycle modules are enabled. <RouterLink to="/settings">Open settings</RouterLink></p>
  </div>
</template>
<style scoped>
.layout {
  display: grid;
  grid-template-columns: minmax(135px, 190px) minmax(0, 1fr);
  gap: 16px;
  align-items: start;
}
.module-nav {
  display: grid;
  padding: 6px;
  gap: 2px;
}
.module-nav button {
  text-align: left;
  border: 0;
  background: transparent;
}
.module-nav [aria-current] {
  background: var(--soft);
  color: var(--accent);
  font-weight: 650;
}
.pre,
td {
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
td {
  min-width: 76px;
  max-width: 320px;
}
.heat {
  max-width: 520px;
}
.heat td,
.heat th {
  text-align: center;
}
.heat td {
  min-width: 30px;
  background: var(--soft);
}
.heat .moderate {
  background: #e8c98d;
  color: #423418;
}
.heat .high {
  background: #a85047;
  color: white;
}
.view-table-wrap {
  max-width: 100%;
  overflow: auto;
}
th {
  text-transform: capitalize;
}
@media (max-width: 800px) {
  .layout {
    grid-template-columns: 1fr;
  }
  .module-nav {
    display: flex;
    overflow: auto;
  }
  .module-nav button {
    white-space: nowrap;
  }
}
</style>
