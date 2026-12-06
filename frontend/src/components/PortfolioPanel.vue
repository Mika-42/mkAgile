<script setup>
import { computed, ref, watch } from 'vue'
import { useWorkspace } from '../store.js'
import { moduleNames, enabledModules } from '../../../shared/alm.js'
const props = defineProps({ projects: Array, revision: Number }),
  emit = defineEmits(['saved'])
const store = useWorkspace(),
  open = ref(false),
  portfolio = ref(null),
  selected = ref(''),
  deps = ref([]),
  modules = ref({}),
  error = ref(''),
  busy = ref(false),
  credential = ref('')
const groups = computed(() => [
  ...(portfolio.value?.projects ?? []).filter((p) => p.modules.portfolio !== false),
  { name: 'Ungrouped boards', boards: portfolio.value?.ungrouped ?? [] }
])
let request = 0
async function refresh() {
  if (!open.value) return
  const ticket = ++request
  try {
    const data = await store.library('GET', '/portfolio')
    if (ticket === request) {
      portfolio.value = data
      error.value = ''
    }
  } catch (e) {
    if (ticket === request) error.value = e.message
  }
}
watch([open, () => props.revision], refresh)
watch(selected, () => {
  const p = props.projects.find((p) => p.project_id === selected.value)
  deps.value = [...(p?.dependencies ?? [])]
  modules.value = enabledModules(p?.modules)
})
async function save() {
  busy.value = true
  try {
    await store.library('PATCH', '/projects/' + selected.value + '/configuration', {
      dependencies: deps.value,
      modules: modules.value
    })
    emit('saved')
    await refresh()
    selected.value = ''
  } catch (e) {
    error.value = e.message
  } finally {
    busy.value = false
  }
}
</script>
<template>
  <details class="portfolio" @toggle="open = $event.target.open">
    <summary>Portfolio</summary>
    <template v-if="open"
      ><div class="actions">
        <button type="button" class="minor-action" @click="refresh">Refresh portfolio</button
        ><label class="field"
          >Configure project<select v-model="selected">
            <option value="">Select a project</option>
            <option v-for="p in projects" :key="p.project_id" :value="p.project_id">{{ p.name }}</option>
          </select></label
        >
      </div>
      <details>
        <summary>Catalog access</summary>
        <button
          class="minor-action"
          @click="
            async () => {
              try {
                credential = (await store.library('POST', '/credential', {})).credential
              } catch (e) {
                error = e.message
              }
            }
          "
        >
          Issue or rotate catalog manager credential
        </button>
        <label v-if="credential" class="field"
          >Credential shown once<input readonly :value="credential" @focus="$event.target.select()"
        /></label>
      </details>
      <form v-if="selected" class="stack" @submit.prevent="save">
        <fieldset>
          <legend>Prerequisite projects</legend>
          <label v-for="p in projects.filter((p) => p.project_id !== selected)" :key="p.project_id"
            ><input type="checkbox" v-model="deps" :value="p.project_id" />{{ p.name }}</label
          >
        </fieldset>
        <fieldset>
          <legend>Modules</legend>
          <label v-for="m in moduleNames" :key="m"
            ><input type="checkbox" v-model="modules[m]" />{{ m }}</label
          >
        </fieldset>
        <button class="minor-action" :disabled="busy">Save project configuration</button>
      </form>
      <p v-if="error" class="error" role="alert">{{ error }}</p>
      <p v-if="portfolio">
        {{ portfolio.totals.completed }} / {{ portfolio.totals.tasks }} tasks complete ·
        {{ portfolio.totals.risks }} open risks · {{ portfolio.totals.releases }} releases ·
        {{ portfolio.totals.unavailable }} boards unavailable
      </p>
      <section v-for="g in groups" :key="g.project_id ?? 'ungrouped'">
        <h3>{{ g.name }}</h3>
        <p v-if="g.dependencies?.length">
          Depends on
          {{ g.dependencies.map((id) => projects.find((p) => p.project_id === id)?.name ?? id).join(', ') }}
        </p>
        <div v-if="g.boards.length" class="view-table-wrap">
          <table>
            <thead>
              <tr>
                <th>Board</th>
                <th>Completed / scope</th>
                <th>Open risks</th>
                <th>Releases</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="b in g.boards" :key="b.board_id">
                <td>{{ b.name }}</td>
                <template v-if="b.available"
                  ><td>{{ b.completed }} / {{ b.tasks }}</td>
                  <td>{{ b.risks }}</td>
                  <td>{{ b.releases }}</td></template
                >
                <td v-else colspan="3">Unavailable</td>
              </tr>
            </tbody>
          </table>
        </div>
        <p v-else>No boards in this project.</p>
      </section></template
    >
  </details>
</template>
<style scoped>
.portfolio {
  border-top: 1px solid var(--line);
  padding: 16px 0;
}
.portfolio summary {
  cursor: pointer;
}
.portfolio section,
.portfolio .actions,
.portfolio form {
  margin: 14px 0;
}
.portfolio fieldset {
  border: 1px solid var(--line);
}
.portfolio fieldset label {
  display: inline-flex;
  gap: 5px;
  margin: 6px;
}
</style>
