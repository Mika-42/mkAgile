<script setup>
import { ref } from 'vue'
import ActivityFeed from '../components/ActivityFeed.vue'
import '../components/workspace-views.css'

const source = ref(''),
  entityType = ref(''),
  actor = ref(''),
  entityId = ref(''),
  calls = ref(false)
</script>
<template>
  <div class="workspace-view">
    <header class="view-head"><h1>History</h1></header>
    <div class="history-filters">
      <label
        >Source<select v-model="source">
          <option value="">All sources</option>
          <option
            v-for="[value, label] in [
              ['mcp', 'MCP'],
              ['cli', 'CLI'],
              ['web', 'Browser'],
              ['api', 'API'],
              ['external', 'External file edit'],
              ['import', 'Import'],
              ['system', 'System']
            ]"
            :key="value"
            :value="value"
          >
            {{ label }}
          </option>
        </select></label
      >
      <label
        >Entity<select v-model="entityType">
          <option value="">All entities</option>
          <option v-for="value in ['task', 'column', 'board', 'agent', 'template', 'record', 'section', 'guide', 'file']" :key="value">
            {{ value }}
          </option>
        </select></label
      >
      <label>Entity ID<input v-model.trim="entityId" type="search" placeholder="Exact identifier" /></label>
      <label>Actor<input v-model.trim="actor" type="search" placeholder="Filter by name" /></label>
      <label class="calls"><input v-model="calls" type="checkbox" />Include reads and attempts</label>
    </div>
    <section class="panel" aria-label="Workspace history">
      <ActivityFeed
        :entity-id="entityId"
        :entity-type="entityType"
        :actor="actor"
        :source="source"
        :calls="calls"
      />
    </section>
  </div>
</template>
<style scoped>
.history-filters {
  display: flex;
  flex-wrap: wrap;
  gap: 12px;
  align-items: end;
  margin: 0 0 18px;
}
.history-filters label {
  display: grid;
  gap: 4px;
  font-size: 12px;
  font-weight: 550;
  color: var(--muted);
}
.history-filters .calls {
  display: flex;
  align-items: center;
  align-self: center;
  gap: 6px;
}
.history-filters input[type='search'] {
  width: 165px;
}
</style>
