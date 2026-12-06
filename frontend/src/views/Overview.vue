<script setup>
import { computed } from 'vue'
import { ArrowUpRight, Bot, CheckCheck, CircleDashed, Columns3, Diamond, Flag, ListChecks, LockKeyhole, Plus, Timer, TriangleAlert } from 'lucide-vue-next'
import { useProjectReport } from '../lib/useProjectReport.js'
import { useWorkspace } from '../store.js'
import { agentWorkloads, percent, summarize } from '../../../shared/reporting.js'
import '../components/workspace-views.css'

const store = useWorkspace()
const {data:lifecycle} = useProjectReport(()=>'/alm/dashboard')
const columns = computed(() => store.board?.columns ?? [])
const stats = computed(() => summarize(store.tasks, columns.value))
const workloads = computed(() => agentWorkloads(store.agents, store.tasks, columns.value))
const metrics = [
  ['total', 'Total tasks', ListChecks], ['available', 'Available', CircleDashed],
  ['active', 'In progress', Timer], ['completed', 'Completed', CheckCheck],
  ['blocked', 'Blocked', TriangleAlert], ['review', 'In review', Columns3],
  ['overdue', 'Overdue', Flag], ['claims', 'Active claims', LockKeyhole]
]
const progressRows = computed(() => [
  { label: 'Tasks completed', value: stats.value.completed, maximum: stats.value.eligible, unit: 'tasks' },
  { label: 'Story points completed', value: stats.value.completedPoints, maximum: stats.value.eligiblePoints, unit: 'points' }
])
</script>

<template>
  <div class="workspace-view">
    <header class="view-head">
      <div><h1>Overview</h1><p v-if="store.board?.description">{{ store.board.description }}</p></div>
      <button class="primary-action" @click="store.newTask(columns[0]?.id)"><Plus :size="16" /> New task</button>
    </header>
    <div class="metrics">
      <article v-for="[key,label,icon] in metrics" :key="key" class="metric">
        <span class="metric-label"><component :is="icon" :size="15" />{{ label }}</span>
        <strong>{{ stats[key] }}</strong>
      </article>
    </div>
    <div class="overview-panels">
      <section v-if="lifecycle" class="panel"><header class="panel-head"><h2>Lifecycle indicators</h2><RouterLink to="/lifecycle">View lifecycle</RouterLink></header><div class="panel-body actions">
      <RouterLink v-if="store.modules.risks!==false" to="/lifecycle?view=risks">{{lifecycle.critical_risks}} critical / {{lifecycle.open_risks}} open risks</RouterLink>
      <RouterLink v-if="store.modules.traceability!==false" to="/lifecycle?view=traceability">{{lifecycle.test_covered}} / {{lifecycle.requirements}} requirements covered by tests · {{lifecycle.verified}} verified</RouterLink>
      <RouterLink v-if="store.modules.releases!==false" to="/lifecycle?view=releases">{{lifecycle.delivered}} / {{lifecycle.releases}} releases delivered</RouterLink></div></section>
    <section class="panel">
        <header class="panel-head"><h2><Diamond :size="16"/>Project completion</h2></header>
        <div class="panel-body stack">
          <div v-for="row in progressRows" :key="row.label" class="completion">
            <div class="split-line"><strong>{{ row.label }}</strong><b>{{ percent(row.value,row.maximum) }}%</b></div>
            <div class="progress-track"><span :style="{ width: percent(row.value,row.maximum) + '%' }"></span></div>
            <div class="micro muted">{{ row.value }} of {{ row.maximum }} {{ row.unit }}</div>
          </div>
        </div>
      </section>
      <section class="panel">
        <header class="panel-head"><h2><Columns3 :size="16"/>Workflow</h2><RouterLink class="text-action" to="/kanban">Open board <ArrowUpRight :size="14"/></RouterLink></header>
        <div class="panel-body stack">
          <div v-for="column in columns" :key="column.id" class="workflow-row"><span class="with-icon"><i class="dot" :style="{background:column.color}"></i>{{ column.name }}</span><b>{{ store.tasks.filter(task => task.status === column.id).length }}</b></div>
        </div>
      </section>
    </div>
    <section class="panel">
      <header class="panel-head"><h2><Bot :size="17"/>Agent workload</h2><RouterLink class="text-action" to="/agents">Manage agents <ArrowUpRight :size="14"/></RouterLink></header>
      <div v-if="workloads.length" class="view-table-wrap">
        <table><thead><tr><th>Agent</th><th>Assigned</th><th>Claims / limit</th><th>Blocked</th><th>In review</th><th>Completed</th><th>Points completed / assigned</th></tr></thead>
          <tbody><tr v-for="{agent,stats:load} in workloads" :key="agent.id">
            <td><span class="with-icon"><i class="dot" :style="{background:agent.color}"/>{{agent.name}}</span></td><td>{{load.total}}</td><td>{{load.claims}} / {{agent.max_concurrent_tasks}}</td>
            <td>{{load.blocked}}</td><td>{{load.review}}</td><td>{{load.completed}}</td><td>{{load.completedPoints}} / {{load.points}}</td>
          </tr></tbody>
        </table>
      </div>
      <div v-else class="empty"><Bot :size="22"/><h3>No agents registered</h3><p>Register an agent to track assignments and claims.</p></div>
    </section>
  </div>
</template>
<style scoped>
.metrics { display:grid; grid-template-columns:repeat(4,minmax(0,1fr)); border:1px solid var(--line); overflow:hidden; border-radius:8px; background:var(--surface); margin-bottom:20px; }
.metric { padding:16px 18px; border-right:1px solid var(--line); }
.metric:nth-child(4n) { border-right:none; }
.metric:nth-child(n+5) { border-top:1px solid var(--line); }
.metric-label { display:flex; align-items:center; gap:7px; font-size:12px; font-weight:550; color:var(--muted); }
.metric strong { display:block; font-size:28px; line-height:1.2; margin-top:10px; letter-spacing:-.045em; }
.overview-panels { display:grid; grid-template-columns:1fr 1fr; gap:18px; margin-bottom:18px; }
.overview-panels .panel { margin:0; }
.completion { display:grid; gap:10px; font-size:13px; margin:5px 0 12px; }
.completion b { color:var(--accent); }.workflow-row { display:flex; align-items:center; justify-content:space-between; font-size:13px; }
@media(max-width:760px){.overview-panels{grid-template-columns:1fr}.metrics{grid-template-columns:repeat(2,minmax(0,1fr))}.metric:nth-child(2n){border-right:0}.metric:nth-child(n+3){border-top:1px solid var(--line)}}
</style>

