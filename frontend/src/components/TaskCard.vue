<script setup>
import { computed } from 'vue'
import { CalendarDays, CheckSquare, CircleUserRound, GitPullRequestArrow, LockKeyhole, Layers3, TimerOff, Link2, Signal } from 'lucide-vue-next'
import { displayName, isOverdue, shortId } from '../lib/taskView.js'
import { useWorkspace } from '../store.js'
const props = defineProps({ task: { type: Object, required: true } })
const store = useWorkspace()
const agent = computed(() => store.agents.find(agent => agent.id === props.task.assignee))
const overdue = computed(() => isOverdue(props.task, store.board))
const dependencyStatus = computed(() => {
  const done = props.task.dependencies.filter(id => {
    const dependency = store.tasks.find(task => task.id === id)
    return store.board.columns.some(col => col.id === dependency?.status && col.kind === 'completed')
  }).length
  return done + '/' + props.task.dependencies.length
})
</script>
<template>
  <button class="kb-card" :data-task-id="task.id" @click="store.openTask(task)">
    <span class="card-top"><span class="task-id">{{ shortId(task.id) }}</span><span class="work-type"><GitPullRequestArrow :size="12"/>{{ displayName(task.type) }}</span></span>
    <strong class="card-title">{{ task.title }}</strong>
    <span v-if="task.tags?.length" class="card-tags"><span v-for="tag in task.tags" :key="tag">{{ tag }}</span></span>
    <span class="card-traits">
      <span :class="'priority-' + task.priority" :title="'Priority: ' + task.priority"><Signal :size="13"/>{{ displayName(task.priority) }}</span>
      <span v-if="task.story_points != null" title="Story points"><Layers3 :size="13"/>{{ task.story_points }}</span>
      <span v-if="task.due_date" :class="{ overdue }" :title="'Due ' + task.due_date"><CalendarDays :size="13"/>{{ task.due_date }}</span>
      <span v-if="task.criteria?.total" title="Acceptance criteria"><CheckSquare :size="13"/>{{ task.criteria.done }}/{{ task.criteria.total }}</span>
      <span v-if="task.dependencies?.length" title="Completed dependencies"><Link2 :size="13"/>{{ dependencyStatus }}</span>
    </span>
    <span class="card-bottom"><span><CircleUserRound :size="14" :style="{color:agent?.color}"/> {{ agent?.name || task.assignee || 'Unassigned' }}</span>
      <span v-if="task.claim" :class="{overdue:task.expired}"><component :is="task.expired ? TimerOff : LockKeyhole" :size="12"/>{{ task.expired ? 'Expired' : 'Claimed' }}</span>
    </span>
  </button>
</template>
