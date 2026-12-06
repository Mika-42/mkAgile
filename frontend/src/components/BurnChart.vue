<script setup>
import { computed } from 'vue'
const props = defineProps({
  kind: { type: String, required: true },
  points: { type: Array, required: true },
  unit: String
})
const up = computed(() => props.kind === 'up')
const series = computed(() =>
  up.value
    ? [
        { key: 'scope', name: 'Total scope', color: 'var(--scope)' },
        { key: 'completed', name: 'Completed', color: 'var(--accent)' }
      ]
    : [{ key: 'remaining', name: 'Remaining', color: 'var(--remaining)' }]
)
const max = computed(() => props.points.reduce((peak, p) => Math.max(peak, p.scope), 1))
const x = (i) => (props.points.length === 1 ? 270 : 50 + (440 * i) / (props.points.length - 1))
const y = (value) => 157 - (value / max.value) * 128
const ticks = computed(() => [
  ...new Set([0, max.value / 2, max.value].map((n) => (props.unit === 'tasks' ? Math.round(n) : n)))
])
const compact = new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 })
function path(key) {
  return props.points.map((p, i) => (i ? 'H' + x(i) + 'V' : 'M' + x(i) + ',') + y(p[key])).join(' ')
}
</script>
<template>
  <section class="panel burn-chart">
    <div class="panel-head">
      <h2>{{ up ? 'Burn-up' : 'Burn-down' }}</h2>
      <span class="unit">{{ unit === 'points' ? 'Story points' : 'Tasks' }}</span>
    </div>
    <div class="plot">
      <svg
        viewBox="0 0 520 191"
        role="img"
        :aria-label="up ? 'Total scope and completed work over time' : 'Remaining work over time'"
      >
        <g v-for="tick in ticks" :key="tick">
          <line x1="50" x2="490" :y1="y(tick)" :y2="y(tick)" class="grid" />
          <text x="40" :y="y(tick) + 4" text-anchor="end">{{ compact.format(tick) }}</text>
        </g>
        <g v-for="s in series" :key="s.key">
          <path
            :d="path(s.key)"
            fill="none"
            :stroke="s.color"
            stroke-width="2.6"
            :stroke-dasharray="s.key === 'scope' ? '6 3' : undefined"
          />
          <circle :cx="x(points.length - 1)" :cy="y(points.at(-1)[s.key])" r="4" :fill="s.color">
            <title>{{ s.name }} · {{ points.at(-1)[s.key] }}</title>
          </circle>
        </g>
        <text :x="x(0)" y="182" :text-anchor="points.length === 1 ? 'middle' : 'start'">
          {{ points[0].date }}
        </text>
        <text v-if="points.length > 1" x="490" y="182" text-anchor="end">{{ points.at(-1).date }}</text>
      </svg>
      <div class="legend">
        <span v-for="s in series" :key="s.key"><i :style="{ background: s.color }" />{{ s.name }}</span>
      </div>
    </div>
  </section>
</template>
<style scoped>
.burn-chart {
  --scope: #7586ac;
  --remaining: #bb7337;
}
.unit,
.legend {
  font-size: 12px;
  color: var(--muted);
}
.plot {
  padding: 10px 12px 16px;
}
.plot svg {
  width: 100%;
  display: block;
}
.grid {
  stroke: var(--line);
  stroke-dasharray: 3 4;
}
.plot text {
  fill: var(--muted);
  font:
    11px 'DM Sans Variable',
    sans-serif;
}
.legend,
.legend span {
  display: flex;
  align-items: center;
  gap: 6px;
}
.legend {
  gap: 16px;
  justify-content: center;
}
.legend i {
  width: 13px;
  height: 3px;
  border-radius: 4px;
}
</style>
