<script setup>
import { computed, ref, watch, nextTick } from 'vue'
import { scheduleFor } from '../../../shared/schedule.js'
import Gantt from 'frappe-gantt'
import 'frappe-gantt/dist-css'
import { useWorkspace } from '../store.js'
import '../components/workspace-views.css'

const store = useWorkspace()
const scale = ref('Week')
const element = ref(null)
const schedule = computed(() => scheduleFor(store.tasks,store.records))
const scheduled = computed(() => schedule.value.scheduled)
const unscheduled = computed(() => schedule.value.unscheduled)
const columns = computed(() => new Map(store.board.columns.map(c => [c.id,c.name])))
let chart
const dateLabel = date => [date.getFullYear(),String(date.getMonth()+1).padStart(2,'0'),String(date.getDate()).padStart(2,'0')].join('-')
const duration = t => Math.round((Date.parse(t.due_date)-Date.parse(t.start_date))/86400000)+1
function rows() {
  const ids = new Set(scheduled.value.map(t => t.id))
  return scheduled.value.map(t => ({
    id:t.id, name:t.title.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;'),
    start:t.start_date, end:t.due_date, progress:t.progress, revision:t.revision,
    dependencies:t.warnings.some(w => w.includes('cycle')) ? [] : t.prerequisites.filter(id => ids.has(id))
  }))
}
watch([() => JSON.stringify(rows()),element],async () => {
  await nextTick()
  if (!element.value || !scheduled.value.length) return
  if (chart) return chart.refresh(rows())
  chart = new Gantt(element.value,rows(),{
    view_mode:scale.value, view_modes:['Day','Week','Month'], popup:false, readonly_progress:true,
    infinite_padding:false, move_dependencies:false, scroll_to:'start', today_button:false,
    on_click:t => store.openTask(t),
    async on_date_change(task,start,end) {
      try { await store.mutate('PATCH','/tasks/'+task.id,{revision:task.revision,start_date:dateLabel(start),due_date:dateLabel(end)}) }
      catch (error) { store.notify(error.message); chart.refresh(rows()) }
    }
  })
},{flush:'post'})
watch(scale,value => chart?.change_view_mode(value))
</script>
<template>
  <div class="workspace-view"><header class="view-head"><div><h1>Gantt</h1><p>{{scheduled.length}} scheduled · {{unscheduled.length}} unscheduled</p></div>
    <label>Scale <select v-model="scale"><option>Day</option><option>Week</option><option>Month</option></select></label></header>
    <section class="panel"><header class="panel-head"><h2>Timeline</h2></header>
      <div ref="element" v-show="scheduled.length" class="timeline"></div>
      <div v-if="!scheduled.length" class="empty"><h3>No scheduled tasks</h3><p>Add a start date and a due date to place a task on the timeline.</p></div>
      <div class="view-table-wrap" v-if="scheduled.length"><table><thead><tr><th>Task</th><th>Agent</th><th>Status</th><th>Dates</th><th>Duration</th><th>Float</th><th>Actual dates</th><th>Finish variance</th><th>Progress</th><th>Dependencies</th></tr></thead>
        <tbody><tr v-for="t in scheduled" :key="t.id"><td><button class="text-action" @click="store.openTask(t)">{{t.title}}</button><small>{{t.id}}</small><small v-for="w in t.warnings" :key="w">{{w}}</small></td><td>{{t.assignee || 'Unassigned'}}</td><td>{{columns.get(t.status)}}</td><td>{{t.start_date}} – {{t.due_date}}</td><td>{{duration(t)}} d</td><td>{{t.float_days == null ? '—' : t.float_days+' d'}}<small v-if="t.critical">Critical path</small></td><td>{{t.actual_start || '—'}} – {{t.actual_finish || '—'}}</td><td>{{t.variance_days == null ? '—' : t.variance_days+' d'}}</td><td>{{t.progress}}%</td><td>{{t.prerequisites.join(', ') || '—'}}</td></tr></tbody></table></div>
    </section><section v-if="schedule.milestones.length" class="panel"><header class="panel-head"><h2>Milestones</h2></header><div class="panel-body"><p v-for="m in schedule.milestones" :key="m.id"><RouterLink :to="{path:'/records/MILE',query:{record:m.id}}">{{m.title}}</RouterLink> · Planned {{m.planned || '—'}} · Actual {{m.actual || '—'}}</p></div></section><section class="panel"><header class="panel-head"><h2>Unscheduled</h2></header><div class="panel-body stack"><button v-for="t in unscheduled" :key="t.id" class="text-action" @click="store.openTask(t)">{{t.title}}</button><p v-if="!unscheduled.length">No unscheduled tasks.</p></div></section>
  </div>
</template>
<style scoped>.timeline{overflow:auto;background:white}.timeline :deep(.gantt-container){max-height:50vh}td small{display:block;color:var(--muted);font-size:11px}</style>
