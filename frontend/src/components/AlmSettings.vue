<script setup>
import { ref, watch } from 'vue'
import { moduleNames } from '../../../shared/alm.js'
import { useWorkspace } from '../store.js'
const store = useWorkspace(),
  form = ref({}),
  strict = ref(false),
  credentials = ref(false),
  error = ref(''),
  busy = ref(false),
  dirty = ref(false)
watch(
  () => store.board,
  () => {
    if (dirty.value) return
    form.value = { ...store.modules }
    strict.value = !!store.board?.alm?.separate_approval
    credentials.value = !!store.board?.alm?.require_credentials
  },
  { immediate: true }
)
async function save() {
  busy.value = true
  try {
    if (store.projectId)
      await store.library('PATCH', '/projects/' + store.projectId + '/configuration', { modules: form.value })
    await store.mutate('PATCH', '/alm/configure', {
      ...(!store.projectId ? { modules: form.value } : {}),
      require_credentials: credentials.value,
      separate_approval: strict.value
    })
    dirty.value = false
    error.value = ''
    store.notify('Lifecycle settings saved')
  } catch (e) {
    error.value = e.message
  } finally {
    busy.value = false
  }
}
</script>
<template>
  <section class="panel">
    <header class="panel-head"><h2>Lifecycle settings</h2></header>
    <form class="panel-body stack" @input="dirty = true" @submit.prevent="save">
      <fieldset>
        <legend>{{ store.projectId ? 'Modules for all boards in this project' : 'Board modules' }}</legend>
        <div class="checks">
          <label v-for="name in moduleNames" :key="name"
            ><input type="checkbox" v-model="form[name]" />{{ name }}</label
          >
        </div>
      </fieldset>
      <label><input type="checkbox" v-model="credentials" /> Require a board credential for MCP calls</label>
      <label
        ><input type="checkbox" v-model="strict" /> Require independent approval for publication and task
        completion</label
      >
      <p v-if="error" class="error" role="alert">{{ error }}</p>
      <footer class="form-foot">
        <button class="primary-action" :disabled="busy">Save lifecycle settings</button>
      </footer>
    </form>
  </section>
</template>
<style scoped>
.checks {
  display: flex;
  flex-wrap: wrap;
  gap: 12px;
}
.checks label {
  text-transform: capitalize;
}
fieldset {
  border: 1px solid var(--line);
  border-radius: 6px;
  padding: 12px;
}
</style>
