<script setup>
import { computed, ref, watch } from 'vue'
import { useWorkspace } from '../store.js'
import { isStandardSection } from '../../../shared/alm.js'
const props = defineProps({ document: { type: Object, required: true } })
const store = useWorkspace(),
  open = ref(false),
  reason = ref(''),
  versions = ref([]),
  from = ref(''),
  to = ref(''),
  diff = ref(null),
  error = ref(''),
  busy = ref(false),
  shared = ref('')
const key = computed(() => 'record:' + props.document.id)
const actions = computed(
  () =>
    ({
      draft: ['submit'],
      in_review: ['review', 'reopen'],
      reviewed: ['approve', 'reopen'],
      approved: ['obsolete', 'reopen'],
      obsolete: ['reopen']
    })[props.document.control?.stage ?? 'draft'] ?? []
)
let request = 0
watch([open, () => props.document.revision], async () => {
  const ticket = ++request
  if (!open.value || store.modules.control === false) return
  try {
    const data = await store.get('/alm/versions?' + new URLSearchParams({ key: key.value }))
    if (ticket !== request) return
    versions.value = data.versions.filter((v) => v.revision)
    from.value = versions.value[1]?.revision ?? ''
    to.value = versions.value[0]?.revision ?? ''
    diff.value = null
    error.value = ''
  } catch (e) {
    if (ticket === request) error.value = e.message
  }
})
async function run(fn) {
  if (busy.value) return
  busy.value = true
  error.value = ''
  try {
    await fn()
  } catch (e) {
    error.value = e.message
  } finally {
    busy.value = false
  }
}
function decide(action) {
  return run(async () => {
    await store.mutate('POST', '/records/' + props.document.id + '/' + action, {
      revision: props.document.revision,
      reason: reason.value
    })
    reason.value = ''
  })
}
function compare(k, a, b) {
  return run(async () => {
    diff.value = await store.get(
      '/alm/compare?' + new URLSearchParams({ key: k, from: a, ...(b ? { to: b } : {}) })
    )
  })
}
function share() {
  return run(async () => {
    const result = await store.mutate('POST', '/alm/standards/' + props.document.id + '/share', {})
    shared.value = 'Shared standard · ' + result.id
  })
}
</script>
<template>
  <details
    v-if="store.modules.control !== false || store.modules.approvals !== false"
    class="control"
    @toggle="open = $event.target.open"
  >
    <summary>Document control · {{ (document.control?.stage ?? 'draft').replaceAll('_', ' ') }}</summary>
    <div v-if="open" class="stack">
      <p v-if="document.control?.reviewer || document.control?.approver">
        Reviewed by {{ document.control?.reviewer || '—' }} · Approved by
        {{ document.control?.approver || '—' }}
      </p>
      <template v-if="store.modules.approvals !== false && document.section !== 'BASE'"
        ><label class="field">Decision reason<input v-model.trim="reason" maxlength="2000" /></label>
        <div class="actions">
          <button
            v-for="action in actions"
            :key="action"
            class="minor-action"
            :disabled="busy || !reason"
            @click="decide(action)"
          >
            {{ action[0].toUpperCase() + action.slice(1) }}
          </button>
        </div></template
      >
      <div v-if="store.modules.control !== false && versions.length > 1" class="fields">
        <label v-for="side in ['From', 'To']" :key="side" class="field"
          >{{ side }} revision<select
            :value="side === 'From' ? from : to"
            @change="side === 'From' ? (from = $event.target.value) : (to = $event.target.value)"
          >
            <option v-for="v in versions" :key="v.sequence" :value="v.revision">
              {{ v.at }} · {{ v.actor }} · {{ v.revision.slice(0, 8) }}
            </option>
          </select></label
        >
        <button class="minor-action" :disabled="busy || from === to" @click="compare(key, from, to)">
          Compare revisions
        </button>
      </div>
      <ul v-if="document.pins">
        <li v-for="pin in document.pins" :key="pin.key">
          {{ pin.key }} · {{ pin.revision.slice(0, 10) }}
          <button class="text-action" @click="compare(pin.key, pin.revision)">Compare with current</button>
        </li>
      </ul>
      <div v-if="diff">
        <strong>{{ diff.key }}</strong>
        <p v-if="!diff.fields.length">No field changes.</p>
        <div v-for="f in diff.fields" :key="f.field">
          <strong>{{ f.field }}</strong>
          <pre>{{ f.before }}</pre>
          <pre>{{ f.after }}</pre>
        </div>
      </div>
    </div>
  </details>
  <button
    v-if="
      store.modules.compliance !== false &&
      isStandardSection(store.board.record_sections.find((s) => s.id === document.section))
    "
    class="minor-action"
    :disabled="busy"
    @click="share"
  >
    Share standard with projects
  </button>
  <p v-if="shared" role="status">{{ shared }}</p>
  <p v-if="error" class="error" role="alert">{{ error }}</p>
</template>
<style scoped>
.control {
  border-top: 1px solid var(--line);
  padding: 14px 18px;
}
.control summary {
  cursor: pointer;
}
.control .stack {
  margin-top: 12px;
}
.control pre {
  overflow: auto;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  background: var(--soft);
  padding: 6px;
}
</style>
