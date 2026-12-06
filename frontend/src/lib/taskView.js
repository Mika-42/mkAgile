import { computed, reactive } from 'vue'

export const types = ['feature', 'bug', 'refactoring', 'documentation', 'test', 'research', 'chore']
export const priorities = ['none', 'low', 'medium', 'high', 'critical']
export const shortId = id => id?.split('-').slice(0, 2).join('-')
export const displayName = value => value ? value[0].toUpperCase() + value.slice(1).replaceAll('_', ' ') : ''
export function today() {
  const now = new Date()
  return [now.getFullYear(), String(now.getMonth() + 1).padStart(2, '0'), String(now.getDate()).padStart(2, '0')].join('-')
}

export function isOverdue(task, board) {
  const kind = board?.columns.find(column => column.id === task.status)?.kind
  return !!task.due_date && task.due_date < today() && !['completed', 'cancelled'].includes(kind)
}

export function useTaskFilters(store) {
  const defaults = { search: '', assignee: '', priority: '', type: '', tag: '', sprint: '', lifecycle_status:'', epic_id:'', feature_id:'', release_id:'', parent_id:'', status: '', overdue: false, available: false, blocked: false, unassigned: false }
  const filters = reactive({ ...defaults })
  const selected = computed(() => Object.entries(filters).filter(([key, value]) => key !== 'search' && value).length)
  const filtered = computed(() => store.tasks.filter(task => {
    const query = filters.search.trim().toLowerCase()
    if (query && ![task.title, task.id, task.body].some(value => value.toLowerCase().includes(query))) return false
    if (['assignee', 'priority', 'type', 'status', 'sprint','lifecycle_status','feature_id','release_id','epic_id','parent_id'].some(key => filters[key] && task[key] !== filters[key])) return false
    if (filters.tag && !task.tags.includes(filters.tag)) return false
    if (filters.overdue && !isOverdue(task, store.board)) return false
    if (filters.unassigned && task.assignee) return false
    return (!filters.available || task.available) && (!filters.blocked || task.blocked)
  }).sort((a, b) => a.position - b.position || a.id.localeCompare(b.id)))
  return { filters, filtered, selected, clear: () => Object.assign(filters, defaults) }
}
