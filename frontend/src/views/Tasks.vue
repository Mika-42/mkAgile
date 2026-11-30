<script setup>
import { ListChecks, Plus } from 'lucide-vue-next'
import { useWorkspace } from '../store.js'
import { useTaskFilters, shortId, displayName } from '../lib/taskView.js'
import TaskFilters from '../components/TaskFilters.vue'
import '../components/tasks.css'
const store = useWorkspace()
const { filters, filtered, selected, clear } = useTaskFilters(store)
</script>
<template>
  <section class="kb-view">
    <header class="kb-page-heading"><div><h1>Tasks</h1><p>{{ store.tasks.length }} {{ store.tasks.length === 1 ? 'task' : 'tasks' }} in this workspace</p></div><button class="kb-primary" @click="store.newTask(store.board?.columns[0]?.id)"><Plus :size="16"/> New task</button></header>
    <TaskFilters :filters="filters" :selected="selected" @clear="clear"/>
    <div class="kb-table-wrap"><table class="kb-task-table"><thead><tr><th>Task</th><th>Status</th><th>Priority</th><th>Agent</th><th>Due date</th><th>Progress</th></tr></thead>
      <tbody><tr v-for="task in filtered" :key="task.id" @click="store.openTask(task)">
        <td><span class="task-id">{{ shortId(task.id) }}</span><button class="task-link" @click.stop="store.openTask(task)">{{ task.title }}</button></td>
        <td><span class="task-state"><i :style="{background:store.board.columns.find(c=>c.id === task.status)?.color}"/>{{ store.board.columns.find(c=>c.id === task.status)?.name || task.status }}</span></td>
        <td>{{ displayName(task.priority) }}</td><td>{{ store.agents.find(a=>a.id === task.assignee)?.name || task.assignee || 'Unassigned' }}</td><td>{{ task.due_date || '—' }}</td><td>{{ task.progress }}%</td>
      </tr></tbody></table>
      <div v-if="!filtered.length" class="kb-list-empty"><ListChecks :size="28"/><h2>{{ store.tasks.length ? 'No matching tasks' : 'No tasks yet' }}</h2><button class="kb-button" @click="store.tasks.length ? clear() : store.newTask(store.board?.columns[0]?.id)">{{ store.tasks.length ? 'Clear filters' : 'Create your first task' }}</button></div>
    </div>
  </section>
</template>
