<script setup>
import { computed, ref } from 'vue'
import { useWorkspace } from '../store.js'
const props = defineProps({ report: Object })
const store = useWorkspace(),
  timeOpen = ref(false)
const series = computed(() => props.report.cumulative_flow ?? [])
const columns = computed(() =>
  [
    ...new Set([
      ...store.board.columns.map((c) => c.id),
      ...series.value.flatMap((d) => Object.keys(d.columns))
    ])
  ].map(
    (id, i) =>
      store.board.columns.find((c) => c.id === id) ?? {
        id,
        name: id,
        color: ['#75809c', '#766594', '#878375'][i % 3]
      }
  )
)
const layers = computed(() => {
  const max = series.value.reduce(
    (m, d) =>
      Math.max(
        m,
        Object.values(d.columns).reduce((a, b) => a + b, 0)
      ),
    1
  )
  const base = series.value.map(() => 0)
  return columns.value.map((c) => {
    const point = (i, y) =>
      (series.value.length === 1 ? 150 : (300 * i) / (series.value.length - 1)) + ',' + (96 - (92 * y) / max)
    const lower = base.map((v, i) => point(i, v)).reverse()
    const upper = base.map((v, i) => {
      base[i] = v + (series.value[i].columns[c.id] ?? 0)
      return point(i, base[i])
    })
    if (series.value.length === 1) {
      const bottom = lower[0].split(',')[1],
        top = upper[0].split(',')[1]
      return { ...c, points: '0,' + bottom + ' 300,' + bottom + ' 300,' + top + ' 0,' + top }
    }
    return { ...c, points: [...upper, ...lower].join(' ') }
  })
})
const days = (n) => (n == null ? '—' : Number(n.toFixed(2)) + ' d')
</script>
<template>
  <section class="panel">
    <header class="panel-head"><h2>Cumulative flow</h2></header>
    <div class="panel-body">
      <svg
        v-if="series.length"
        viewBox="0 0 300 100"
        preserveAspectRatio="none"
        role="img"
        aria-label="Daily number of tasks stacked by Kanban column"
      >
        <polygon v-for="l in layers" :key="l.id" :fill="l.color" :points="l.points">
          <title>{{ l.name }}</title>
        </polygon>
      </svg>
      <div class="legend">
        <span v-for="c in columns" :key="c.id"><i :style="{ background: c.color }" />{{ c.name }}</span>
      </div>
    </div>
  </section>
  <section class="panel">
    <header class="panel-head"><h2>Delivery velocity</h2></header>
    <div class="panel-body">
      <p v-if="!report.velocity?.length">No completions observed in this period.</p>
      <div v-for="v in report.velocity" :key="v.week">
        Week of {{ v.week }} · {{ v.tasks }} completed · {{ v.points }} points
      </div>
      <div v-for="s in report.sprint_velocity?.filter((s) => s.sprint)" :key="s.sprint">
        Sprint {{ s.sprint }} · {{ s.tasks }} completed · {{ s.points }} points
      </div>
      <details @toggle="timeOpen = $event.target.open">
        <summary>Lead time, cycle time and blocked time</summary>
        <div v-if="timeOpen" class="view-table-wrap">
          <table>
            <thead>
              <tr>
                <th>Task</th>
                <th>Lead</th>
                <th>Cycle</th>
                <th>Blocked</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="t in report.timings" :key="t.id">
                <td>{{ store.tasks.find((task) => task.id === t.id)?.title ?? t.id }}</td>
                <td>{{ days(t.lead_days) }}</td>
                <td>{{ days(t.cycle_days) }}</td>
                <td>{{ days(t.blocked_days) }}</td>
              </tr>
            </tbody>
          </table>
        </div>
      </details>
    </div>
  </section>
</template>
<style scoped>
svg {
  width: 100%;
  height: 130px;
  border-bottom: 1px solid var(--line);
}
.legend,
.legend span {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}
.legend {
  gap: 14px;
  font-size: 12px;
}
.legend i {
  width: 9px;
  height: 9px;
  border-radius: 2px;
}
details {
  margin-top: 12px;
}
summary {
  cursor: pointer;
}
</style>
