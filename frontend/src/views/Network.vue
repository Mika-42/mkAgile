<script setup>
import { computed, nextTick, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { Download, ArrowUpRight, ZoomIn, ZoomOut, Share2 } from 'lucide-vue-next'
import { layoutNetwork } from '../lib/networkLayout.js'
import { relationTypes } from '../../../shared/alm.js'
import { useProjectReport } from '../lib/useProjectReport.js'
import { useWorkspace } from '../store.js'
import '../components/workspace-views.css'

const { data: graph, error } = useProjectReport(() => '/graph')
const store = useWorkspace(),
  route = useRoute(),
  router = useRouter()
const search = ref(''),
  type = ref(''),
  relation = ref(''),
  zoom = ref(1),
  canvas = ref(null)
const colors = { standard:'#9b685a', task: '#3577af', record: '#956223', template: '#8263ac', guide: '#368676' }
const guide = ref(''),
  guideError = ref('')
watch(
  [() => route.query.node, () => store.tasks],
  async ([key], _, onCleanup) => {
    if (key !== 'guide:AGENTS') return
    let current = true
    onCleanup(() => {
      current = false
    })
    try {
      const result = await store.get('/guide')
      if (current) {
        guide.value = result.body
        guideError.value = ''
      }
    } catch (issue) {
      if (current) guideError.value = issue.message
    }
  },
  { immediate: true }
)
const byKey = computed(() => new Map(graph.value?.nodes.map((n) => [n.key, n])))
const selected = computed(() => byKey.value.get(route.query.node))
const matches = (node) =>
  [node.key, node.title, node.status].some((s) =>
    s?.toLowerCase().includes(search.value.trim().toLowerCase())
  )
const nodes = computed(() => (graph.value?.nodes ?? []).filter((n) => !type.value || n.type === type.value))
const results = computed(() => nodes.value.filter(matches))
const edges = computed(() => {
  const ids = new Set(nodes.value.map((n) => n.key))
  return (graph.value?.edges ?? []).filter(
    (e) => ids.has(e.source) && ids.has(e.target) && (!relation.value || e.relation === relation.value)
  )
})
const layout = computed(() => layoutNetwork(nodes.value, edges.value))
const connections = computed(() =>
  (graph.value?.edges ?? []).filter(
    (e) => e.source === selected.value?.key || e.target === selected.value?.key
  )
)
function neighbor(edge) {
  return byKey.value.get(edge.source === selected.value.key ? edge.target : edge.source)
}
function action(edge) {
  if (!['references','depends_on'].includes(edge.relation)) return (edge.source === selected.value.key ? '→ ' : '← ')+edge.relation.replaceAll('_',' ')
  if (edge.source === selected.value.key) return edge.relation === 'depends_on' ? 'Depends on' : 'References'
  return edge.relation === 'depends_on' ? 'Required by' : 'Referenced by'
}
function select(key) {
  if (!nodes.value.some((n) => n.key === key)) type.value = ''
  router.replace({ path: '/network', query: { node: key } })
}
watch(
  [() => selected.value?.key, zoom],
  async () => {
    await nextTick()
    const p = layout.value.positions.get(selected.value?.key)
    const el = canvas.value
    if (p && el)
      el.scrollTo({
        left: (p.x + 89) * zoom.value - el.clientWidth / 2,
        top: (p.y + 25) * zoom.value - el.clientHeight / 2
      })
  },
  { flush: 'post' }
)
function path(edge) {
  const a = layout.value.positions.get(edge.source),
    b = layout.value.positions.get(edge.target)
  if (edge.source === edge.target) return 'M' + (a.x + 175) + ',' + (a.y + 10) + ' q30,-30 14,12 l-9,3'
  if (a.x === b.x) {
    const x = a.x + 92,
      up = a.y > b.y
    return 'M' + x + ',' + (a.y + (up ? 0 : 52)) + ' L' + x + ',' + (b.y + (up ? 55 : -3))
  }
  const right = a.x < b.x
  const x = a.x + (right ? 180 : 0),
    target = b.x + (right ? -4 : 184),
    mid = (x + target) / 2
  return (
    'M' +
    x +
    ',' +
    (a.y + 26) +
    ' C' +
    mid +
    ',' +
    (a.y + 26) +
    ' ' +
    mid +
    ',' +
    (b.y + 26) +
    ' ' +
    target +
    ',' +
    (b.y + 26)
  )
}
function download() {
  const url = URL.createObjectURL(
    new Blob([JSON.stringify(graph.value, null, 2)], { type: 'application/json' })
  )
  const a = document.createElement('a')
  a.href = url
  a.download = (graph.value.board_id ?? 'project') + '-graph.json'
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}
</script>
<template>
  <div class="workspace-view network-view">
    <header class="view-head">
      <div>
        <h1>Project network</h1>
        <p v-if="graph">{{ graph.nodes.length }} documents · {{ graph.edges.length }} connections</p>
      </div>
      <button class="minor-action" :disabled="!graph" @click="download">
        <Download :size="15" />Export JSON
      </button>
    </header>
    <p v-if="error" class="error" role="alert">{{ error }}</p>
    <p v-if="!graph && !error" role="status">Loading project network…</p>
    <template v-if="graph">
      <div class="network-grid">
        <section class="panel map-panel">
          <div class="map-tools">
            <label
              >Document type<select v-model="type">
                <option value="">All documents</option>
                <option v-for="(_, t) in colors" :key="t" :value="t">{{ t }}</option>
              </select></label
            >
            <label
              >Connection<select v-model="relation">
                <option value="">All connections</option>
                <option v-for="r in relationTypes" :value="r" :key="r">{{ r.replaceAll('_',' ') }}</option>
              </select></label
            >
            <div class="zoom-tools">
              <button class="icon-action" aria-label="Zoom out" :disabled="zoom <= 0.5" @click="zoom -= 0.25">
                <ZoomOut :size="16" />
              </button>
              <button class="icon-action" aria-label="Zoom in" :disabled="zoom >= 2" @click="zoom += 0.25">
                <ZoomIn :size="16" />
              </button>
            </div>
          </div>
          <div ref="canvas" class="canvas" aria-label="Project graph">
            <svg
              v-if="nodes.length"
              :width="layout.width * zoom"
              :height="layout.height * zoom"
              :viewBox="'0 0 ' + layout.width + ' ' + layout.height"
            >
              <defs>
                <marker
                  v-for="r in relationTypes"
                  :id="'arrow-' + r"
                  :key="r"
                  viewBox="0 0 8 8"
                  refX="7"
                  refY="4"
                  markerWidth="7"
                  markerHeight="7"
                  orient="auto-start-reverse"
                >
                  <path d="M0,0 L8,4 L0,8 z" :fill="r === 'depends_on' ? 'var(--accent)' : 'var(--muted)'" />
                </marker>
              </defs>
              <path
                v-for="e in edges"
                :key="[e.source, e.target, e.relation].join('/')"
                :d="path(e)"
                fill="none"
                :class="['edge', e.relation]"
                :marker-end="'url(#arrow-' + e.relation + ')'"
              >
                <title>{{ e.source }} → {{ e.target }} · {{ e.relation }}</title>
              </path>
              <g
                v-for="n in nodes"
                :key="n.key"
                class="vertex"
                :class="{ active: selected?.key === n.key, dim: !matches(n) }"
                :transform="
                  'translate(' + layout.positions.get(n.key).x + ' ' + layout.positions.get(n.key).y + ')'
                "
                role="button"
                tabindex="0"
                :aria-label="n.type + ' · ' + n.title"
                @click="select(n.key)"
                @keydown.enter.prevent="select(n.key)"
                @keydown.space.prevent="select(n.key)"
              >
                <title>{{ n.title }} · {{ n.key }}</title>
                <rect width="180" height="52" rx="8" />
                <circle cx="13" cy="16" r="4" :fill="colors[n.type]" />
                <text x="24" y="20" class="meta">
                  {{ (n.section ?? n.type) + (n.status ? ' · ' + n.status : '') }}
                </text>
                <text x="11" y="39">{{ n.title.length > 23 ? n.title.slice(0, 22) + '…' : n.title }}</text>
              </g>
            </svg>
            <p v-else class="empty">No documents of this type.</p>
          </div>
          <div class="key">
            <span><i />Depends on</span><span><i class="dashed" />References</span>
          </div>
        </section>
        <aside class="panel inspector">
          <div class="panel-head">
            <h2><Share2 :size="16" />Inspect a document</h2>
          </div>
          <div class="panel-body stack">
            <label class="field"
              >Find a document<input v-model="search" type="search" placeholder="Title, ID or status"
            /></label>
            <select
              aria-label="Select a document"
              :value="selected?.key ?? ''"
              @change="select($event.target.value)"
            >
              <option disabled value="">Select a document</option>
              <option v-for="n in results" :value="n.key" :key="n.key">{{ n.title }} · {{ n.id }}</option>
            </select>
            <p v-if="route.query.node && !selected" role="status">This document is missing from the board.</p>
            <p v-if="!results.length" class="muted">No matching documents.</p>
            <template v-if="selected"
              ><h2>{{ selected.title }}</h2>
              <code>{{ selected.path }}</code>
              <p v-if="selected.status" class="muted">
                Status · {{ selected.status }}<strong v-if="selected.blocked"> · Blocked</strong>
              </p>
              <p v-if="selected.rationale || selected.blocked_reason">
                {{ selected.rationale || selected.blocked_reason }}
              </p>
              <p v-for="warning in selected.warnings" :key="warning">{{ warning }}</p>
              <RouterLink v-if="store.modules.impact !== false" :to="{path:'/lifecycle',query:{view:'impact',key:selected.key}}">Analyze impact</RouterLink>
              <button v-if="selected.type === 'task'" class="minor-action" @click="store.openTask(selected)">
                Open task<ArrowUpRight :size="14" />
              </button>
              <RouterLink
                v-if="selected.type === 'record'"
                :to="{ path: '/records/' + selected.section, query: { record: selected.id } }"
                >Open record ↗</RouterLink
              >
              <details v-if="selected.type === 'guide' || selected.type === 'template'">
                <summary>Read Markdown</summary>
                <p v-if="selected.type === 'guide' && guideError" role="alert">{{ guideError }}</p>
                <pre v-else>{{
                  selected.type === 'guide' ? guide : store.templates.find((t) => t.id === selected.id)?.body
                }}</pre>
              </details>
              <h3>Connections</h3>
              <p v-if="!connections.length" class="muted">No connections yet.</p>
              <ul>
                <li v-for="e in connections" :key="[e.source, e.target, e.relation].join('/')">
                  <small>{{ action(e) }} · {{ e.origins.join(', ') }}</small
                  ><button class="text-action" @click="select(neighbor(e).key)">
                    {{ neighbor(e).title }}
                  </button>
                </li>
              </ul>
            </template>
          </div>
        </aside>
      </div>
      <details class="panel panel-body"><summary>Cycles ({{graph.cycles.length}}) and orphans ({{graph.orphans.length}})</summary><div v-for="field in ['cycles','orphans']" :key="field"><h3>{{field}}</h3><button v-for="key in graph[field]" :key="key" class="text-action" @click="select(key)">{{byKey.get(key)?.title ?? key}}</button></div></details>
      <details v-if="graph.unresolved.length" class="panel panel-body">
        <summary>Unresolved links ({{ graph.unresolved.length }})</summary>
        <p v-for="e in graph.unresolved" :key="e.source + e.target">{{ e.source }} → {{ e.target }}</p>
      </details>
    </template>
  </div>
</template>
<style scoped>
.network-grid {
  display: grid;
  grid-template-columns: minmax(0, 2.4fr) minmax(230px, 1fr);
  gap: 16px;
  align-items: start;
}
.network-grid > .panel {
  margin: 0;
  overflow: hidden;
}
.map-tools,
.key,
.zoom-tools,
.key span {
  display: flex;
  align-items: center;
  gap: 8px;
}
.map-tools {
  padding: 14px;
  flex-wrap: wrap;
  border-bottom: 1px solid var(--line);
}
.map-tools label {
  display: grid;
  gap: 3px;
  color: var(--muted);
  font-size: 11px;
}
.zoom-tools {
  margin-left: auto;
}
.canvas {
  height: clamp(300px, 57vh, 680px);
  overflow: auto;
  background-color: var(--canvas);
  background-image: radial-gradient(var(--line) 1px, transparent 1px);
  background-size: 16px 16px;
}
.edge {
  stroke-width: 1.6;
  stroke: var(--accent);
}
.edge.references {
  stroke: var(--muted);
  stroke-dasharray: 5 4;
}
.vertex {
  cursor: pointer;
}
.vertex rect {
  fill: var(--surface);
  stroke: var(--line);
  stroke-width: 1.5;
}
.vertex.active rect,
.vertex:hover rect {
  stroke: var(--accent);
  stroke-width: 2;
}
.vertex text {
  fill: var(--ink);
  font:
    600 12px 'DM Sans Variable',
    sans-serif;
}
.vertex .meta {
  fill: var(--muted);
  font-weight: 450;
  font-size: 10px;
}
.vertex.dim {
  opacity: 0.34;
}
.key {
  border-top: 1px solid var(--line);
  padding: 11px 15px;
  gap: 18px;
  color: var(--muted);
  font-size: 12px;
}
.key i {
  width: 24px;
  border-top: 2px solid var(--accent);
}
.key i.dashed {
  border-top: 2px dashed var(--muted);
}
.inspector pre {
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  max-height: 300px;
  overflow: auto;
  font-size: 12px;
}
.inspector summary {
  cursor: pointer;
}
.inspector code {
  font-size: 11px;
  overflow-wrap: anywhere;
  color: var(--muted);
}
.inspector ul {
  margin: 0;
  padding: 0;
  list-style: none;
  display: grid;
  gap: 9px;
}
.inspector li {
  display: grid;
  justify-items: start;
}
.inspector small {
  color: var(--muted);
}
.inspector strong {
  color: var(--alert);
}
.network-view details {
  margin-top: 16px;
}
@media (max-width: 900px) {
  .network-grid {
    grid-template-columns: minmax(0, 1fr);
  }
  .canvas {
    height: 42vh;
  }
}
</style>
