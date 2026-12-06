<script setup>
import { computed, ref } from 'vue'
import { useProjectReport } from '../lib/useProjectReport.js'
import FlowMetrics from '../components/FlowMetrics.vue'
import BurnChart from '../components/BurnChart.vue'
import '../components/workspace-views.css'

const unit = ref('tasks'),
  from = ref(''),
  to = ref('')
const { data: report, error } = useProjectReport(() => {
  const params = new URLSearchParams({ unit: unit.value })
  if (from.value) params.set('from', from.value)
  if (to.value) params.set('to', to.value)
  return '/progress?' + params
})
const latest = computed(() => report.value?.series.at(-1))
const tableOpen = ref(false)
function resetDates() {
  from.value = ''
  to.value = ''
}
</script>
<template>
  <div class="workspace-view progress-view">
    <header class="view-head">
      <div>
        <h1>Project progress</h1>
        <p v-if="report?.observed_since">Daily history since {{ report.observed_since }} · UTC</p>
      </div>
      <div class="segment" aria-label="Progress unit">
        <button
          v-for="[key, label] in [
            ['tasks', 'Tasks'],
            ['points', 'Story points']
          ]"
          :key="key"
          :aria-pressed="key === unit"
          @click="unit = key"
        >
          {{ label }}
        </button>
      </div>
    </header>
    <div class="range">
      <label>From<input type="date" v-model="from" :max="to || undefined" /></label
      ><label>Through<input type="date" v-model="to" :min="from || undefined" /></label>
      <button
        v-if="from || to"
        class="text-action"
        @click="resetDates"
      >
        All history
      </button>
    </div>
    <p v-if="error" class="error" role="alert">{{ error }}</p>
    <p v-else-if="!report" role="status">Loading history…</p>
    <div v-else-if="!latest" class="panel empty">
      <h2>No observations in this period</h2>
      <p>Choose dates within the board’s recorded history.</p>
    </div>
    <template v-else>
      <dl class="totals">
        <div
          v-for="[key, label] in [
            ['scope', 'Total scope'],
            ['completed', 'Completed'],
            ['remaining', 'Remaining']
          ]"
          :key="key"
        >
          <dt>{{ label }}</dt>
          <dd>{{ latest[key] }}</dd>
        </div>
      </dl>
      <div class="charts">
        <BurnChart
          v-for="kind in ['up', 'down']"
          :key="kind"
          :kind="kind"
          :unit="report.unit"
          :points="report.series"
        />
      </div>
      <p class="muted note">
        Scope includes all work outside cancelled columns. Completed work follows each column’s kind at the
        time. Unestimated tasks contribute zero story points.
      </p>
      <FlowMetrics :report="report"/>
      <details class="panel" @toggle="tableOpen = $event.target.open">
        <summary>Daily values</summary>
        <div v-if="tableOpen" class="view-table-wrap">
          <table>
            <thead>
              <tr>
                <th>Date (UTC)</th>
                <th>Total scope</th>
                <th>Completed</th>
                <th>Remaining</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="p in report.series" :key="p.date">
                <td>{{ p.date }}</td>
                <td>{{ p.scope }}</td>
                <td>{{ p.completed }}</td>
                <td>{{ p.remaining }}</td>
              </tr>
            </tbody>
          </table>
        </div>
      </details>
    </template>
  </div>
</template>
<style scoped>
.range,
.range label {
  display: flex;
  align-items: center;
  gap: 8px;
}
.range {
  gap: 16px;
  flex-wrap: wrap;
  margin-bottom: 18px;
}
.range label,
.note {
  font-size: 12px;
  color: var(--muted);
}
.totals {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  margin: 0 0 16px;
  background: var(--surface);
  border: 1px solid var(--line);
  border-radius: 8px;
}
.totals div {
  padding: 14px 18px;
}
.totals div + div {
  border-left: 1px solid var(--line);
}
.totals dt {
  color: var(--muted);
  font-size: 12px;
}
.totals dd {
  margin: 4px 0 0;
  font-size: 26px;
  font-variant-numeric: tabular-nums;
  font-weight: 650;
}
.charts {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 16px;
}
.charts > .panel {
  margin: 0;
}
.progress-view .note {
  margin: 12px 0 20px;
}
.progress-view summary {
  padding: 14px 18px;
  font-weight: 550;
  cursor: pointer;
}
@media (max-width: 920px) {
  .charts {
    grid-template-columns: 1fr;
  }
}
@media (max-width: 520px) {
  .range label {
    flex-direction: column;
    align-items: start;
  }
  .totals div {
    padding: 10px;
  }
}
</style>
