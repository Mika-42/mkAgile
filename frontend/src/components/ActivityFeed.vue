<script setup>
import { computed, onUnmounted, ref, watch } from 'vue'
import { ArrowDown, ArrowLeft, ArrowRight, Clock3 } from 'lucide-vue-next'
import { useWorkspace } from '../store.js'

const props = defineProps({
  entityId: String,
  entityType: String,
  actor: String,
  source: String,
  calls: Boolean
})
const store = useWorkspace()
const entries = ref([]),
  cursors = ref([]),
  next = ref(null),
  loading = ref(false),
  error = ref('')
const query = computed(() => ({
  ...(props.entityId ? { entity_id: props.entityId } : {}),
  ...(props.entityType ? { type: props.entityType } : {}),
  ...(props.actor ? { actor: props.actor } : {}),
  ...(props.source ? { source: props.source } : {}),
  calls: props.calls,
  limit: 20
}))
let generation = 0
let refreshPending = false
async function load() {
  const request = ++generation
  loading.value = true
  try {
    const before = cursors.value.at(-1)
    const page = await store.history({ ...query.value, ...(before ? { before } : {}) })
    if (request !== generation) return
    entries.value = page.entries
    next.value = page.next_before
    error.value = ''
  } catch (issue) {
    if (request === generation) error.value = issue.message
  } finally {
    if (request === generation) {
      loading.value = false
      if (refreshPending && !cursors.value.length) {
        refreshPending = false
        load()
      }
    }
  }
}
watch(
  query,
  () => {
    cursors.value = []
    entries.value = []
    load()
  },
  { immediate: true }
)
watch(
  () => store.historyVersion,
  () => {
    if (cursors.value.length) return
    if (loading.value) refreshPending = true
    else load()
  }
)
onUnmounted(() => {
  generation++
})
function older() {
  cursors.value.push(next.value)
  load()
}
function newer() {
  cursors.value.pop()
  load()
}
function latest() {
  cursors.value = []
  load()
}
const labels = {
  mcp: 'MCP',
  cli: 'CLI',
  api: 'API',
  web: 'Browser',
  external: 'File editor',
  import: 'Import',
  system: 'System'
}
const format = (value) =>
  value === undefined ? '—' : typeof value === 'string' ? value : JSON.stringify(value, null, 2)
const formatTime = (value) =>
  new Date(value).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'medium' })
function summary(entry) {
  const change = entry.changes.find((c) => c.type !== 'board') || entry.changes[0]
  if (!change) return entry.operation
  const verb =
    entry.source === 'import'
      ? 'Imported'
      : { created: 'Created', updated: 'Updated', deleted: 'Deleted' }[change.action]
  return verb + ' ' + change.type + ' · ' + change.label
}
</script>

<template>
  <div class="activity-feed">
    <p v-if="error" role="alert">{{ error }} <button type="button" @click="load">Retry</button></p>
    <p v-else-if="!entries.length" class="feed-empty">
      <Clock3 :size="17" />{{ loading ? 'Loading history…' : 'No matching activity.' }}
    </p>
    <details v-for="entry in entries" :key="entry.sequence" class="activity-entry">
      <summary>
        <div class="activity-line">
          <strong>{{ summary(entry) }}</strong>
          <span v-if="entry.outcome === 'failed'" class="failed">Failed</span>
          <time :datetime="entry.at" :title="entry.at">{{ formatTime(entry.at) }}</time>
        </div>
        <div class="byline">
          <span class="source">{{ labels[entry.source] || entry.source }}</span
          ><span>{{ entry.actor }}</span
          ><span v-if="entry.reason">{{entry.reason}}</span><code v-if="entry.changes.length">{{ entry.operation }}</code>
        </div>
      </summary>
      <div class="entry-details">
        <p v-if="entry.error_code" role="status">{{ entry.error_code }}</p>
        <p v-if="entry.interrupted_call">
          Observed after an interrupted write. The author of the final file is unknown.
        </p>
        <section v-for="change in entry.changes" :key="change.type + '/' + change.id" class="change">
          <h4>{{ change.type }} · {{ change.id }}</h4>
          <div class="diff-scroll">
            <table>
              <thead>
                <tr>
                  <th>Property</th>
                  <th>Before</th>
                  <th>After</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="item in change.fields" :key="item.field">
                  <th scope="row">{{ item.field }}</th>
                  <td>
                    <pre>{{ format(item.before) }}</pre>
                  </td>
                  <td>
                    <pre>{{ format(item.after) }}</pre>
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </section>
        <dl class="call-metadata">
          <template v-if="entry.target && !entry.changes.length"
            ><dt>Target</dt>
            <dd>{{ entry.target.type }} · {{ entry.target.id }}</dd></template
          >
          <template v-if="entry.file"
            ><dt>File</dt>
            <dd>{{ entry.file }}</dd></template
          >
          <dt>Operation ID</dt>
          <dd>{{ entry.call_id }}</dd>
          <template v-if="entry.session"
            ><dt>Session</dt>
            <dd>{{ entry.session }}</dd></template
          >
        </dl>
      </div>
    </details>
    <div v-if="next || cursors.length" class="feed-pages">
      <button v-if="cursors.length" type="button" :disabled="loading" @click="newer">
        <ArrowLeft :size="14" />Newer
      </button>
      <button v-if="next" type="button" :disabled="loading" @click="older">
        Older<ArrowRight :size="14" />
      </button>
      <button v-if="cursors.length" type="button" @click="latest">
        <ArrowDown :size="14" />Latest
      </button>
    </div>
  </div>
</template>

<style scoped>
.activity-feed {
  min-width: 0;
  color: var(--ink);
}
.feed-empty,
.feed-pages,
.byline,
.activity-line {
  display: flex;
  align-items: center;
  gap: 8px;
}
.feed-empty,
.feed-pages {
  padding: 18px;
}
.feed-empty,
.byline,
time {
  color: var(--muted);
}
.activity-entry {
  border-bottom: 1px solid var(--line);
  background: var(--surface);
}
.activity-entry > summary {
  cursor: pointer;
  display: block;
  padding: 13px 17px;
  border-left: 3px solid transparent;
}
.activity-entry[open] > summary {
  border-left-color: var(--accent);
  background: var(--soft);
}
.activity-entry > summary:hover {
  background: var(--canvas);
}
.activity-line {
  justify-content: space-between;
  align-items: baseline;
  flex-wrap: wrap;
}
.activity-line strong {
  font-size: 14px;
  font-weight: 600;
}
.activity-line time {
  margin-left: auto;
  font-size: 12px;
}
.failed {
  color: #ae3a28;
}
.byline {
  font-size: 12px;
  margin-top: 5px;
  flex-wrap: wrap;
}
.source {
  border: 1px solid var(--line);
  border-radius: 4px;
  padding: 1px 5px;
  color: var(--ink);
}
.byline code {
  font-size: 11px;
}
.entry-details {
  padding: 0 16px 14px;
}
.change h4 {
  font-size: 12px;
  font-weight: 600;
  margin: 13px 0 7px;
  overflow-wrap: anywhere;
}
.diff-scroll {
  overflow: auto;
}
.change table {
  width: 100%;
  border-collapse: collapse;
  table-layout: fixed;
  font-size: 12px;
}
.change th,
.change td {
  padding: 6px 8px;
  border: 1px solid var(--line);
  text-align: left;
  vertical-align: top;
  overflow-wrap: anywhere;
}
.change th {
  font-weight: 550;
  background: var(--canvas);
}
.change th:first-child {
  width: 22%;
}
.change pre {
  margin: 0;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  max-height: 14rem;
  overflow: auto;
  color: var(--ink);
  font:
    12px/1.5 ui-monospace,
    monospace;
}
.call-metadata {
  margin: 12px 0 0;
  display: grid;
  grid-template-columns: max-content minmax(0, 1fr);
  gap: 3px 12px;
  font-size: 11px;
  color: var(--muted);
}
.call-metadata dd {
  margin: 0;
  overflow-wrap: anywhere;
}
.feed-pages button {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}
</style>
