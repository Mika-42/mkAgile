<script setup>
import { computed, ref } from 'vue'
import { Search, SlidersHorizontal, X } from 'lucide-vue-next'
import { useWorkspace } from '../store.js'
import { displayName, priorities, types } from '../lib/taskView.js'
defineProps({ filters: Object, selected: Number })
defineEmits(['clear'])
const store = useWorkspace()
const expanded = ref(false)
const tags = computed(() => [...new Set(store.tasks.flatMap(task => task.tags))].sort())
const sprints = computed(() => [...new Set(store.tasks.map(task => task.sprint).filter(Boolean))].sort())
</script>
<template>
  <div class="task-filter-bar">
    <div class="task-filter-row">
      <label class="task-search"><Search :size="16"/><input v-model="filters.search" type="search" aria-label="Search tasks" placeholder="Search tasks…"/></label>
      <button class="kb-button" :aria-expanded="expanded" @click="expanded = !expanded"><SlidersHorizontal :size="15"/> Filters <span v-if="selected" class="filter-count">{{ selected }}</span></button>
      <button v-if="filters.search || selected" class="kb-text-action" @click="$emit('clear')"><X :size="14"/> Clear all</button>
      <div class="filter-extra"><slot/></div>
    </div>
    <div v-if="expanded" class="task-filter-panel">
      <label>Agent<select v-model="filters.assignee"><option value="">Any agent</option><option v-for="agent in store.agents" :key="agent.id" :value="agent.id">{{ agent.name }}</option></select></label>
      <label>Priority<select v-model="filters.priority"><option value="">Any priority</option><option v-for="p in priorities" :key="p" :value="p">{{ displayName(p) }}</option></select></label>
      <label>Type<select v-model="filters.type"><option value="">Any type</option><option v-for="type in types" :key="type" :value="type">{{ displayName(type) }}</option></select></label>
      <label>Tag<select v-model="filters.tag"><option value="">Any tag</option><option v-for="tag in tags" :key="tag">{{ tag }}</option></select></label>
      <label>Sprint<select v-model="filters.sprint"><option value="">Any sprint</option><option v-for="sprint in sprints" :key="sprint">{{ sprint }}</option></select></label>
      <label>Status<select v-model="filters.status"><option value="">Any status</option><option v-for="col in store.board.columns" :key="col.id" :value="col.id">{{ col.name }}</option></select></label>
      <label v-for="(label,key) in {lifecycle_status:'Lifecycle status',epic_id:'Epic',feature_id:'Feature',release_id:'Release',parent_id:'Parent task'}" :key="key">{{label}}<select v-model="filters[key]"><option value="">Any</option>
        <option v-for="v in [...new Set(store.tasks.map(t=>t[key]).filter(Boolean))]" :key="v" :value="v">{{store.records.find(r=>r.id===v)?.title ?? store.tasks.find(t=>t.id===v)?.title ?? v}}</option></select></label>
      <div class="filter-checks"><label v-for="key in ['overdue','available','blocked','unassigned']" :key="key"><input v-model="filters[key]" type="checkbox"/> {{ displayName(key) }}</label></div>
    </div>
  </div>
</template>
