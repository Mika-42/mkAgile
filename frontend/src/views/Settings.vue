<script setup>
import { onMounted, reactive, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import { useWorkspace } from '../store.js'
import AlmSettings from '../components/AlmSettings.vue'
import ColumnSettings from '../components/ColumnSettings.vue'
import TemplateSettings from '../components/TemplateSettings.vue'
import '../components/workspace-views.css'

const store = useWorkspace()
const route = useRoute()
const form = reactive({})
const error = ref('')
const editing = ref(false)
const connection = ref(null)
const connectionError = ref('')
onMounted(async () => {
  try { connection.value = await store.connectionInfo() }
  catch (issue) { connectionError.value = issue.message }
})
watch(() => store.board, board => {
  if (!editing.value && board) Object.assign(form, {
    name:board.name, description:board.description ?? '', default_claim_minutes:board.default_claim_minutes ?? 60
  })
}, {immediate:true})
async function save() {
  try {
    await store.mutate('PATCH','/board',form)
    editing.value=false
    error.value=''
    store.notify('Board settings saved')
  } catch (cause) { error.value=cause.message }
}
</script>
<template>
  <div class="workspace-view">
    <header class="view-head"><h1>Settings</h1></header>
    <section class="panel"><header class="panel-head"><h2>Board</h2></header>
      <form class="panel-body" @input="editing=true" @submit.prevent="save">
        <div class="fields"><label class="field">Board name<input required v-model.trim="form.name"></label>
          <label class="field">Default claim duration (minutes)<input type="number" step="1" min="1" required v-model.number="form.default_claim_minutes"></label>
          <label class="field wide">Description<textarea v-model="form.description"/></label></div>
        <p v-if="error" role="alert">{{error}}</p><footer class="form-foot"><button class="primary-action">Save board</button></footer>
      </form>
    </section>
    <AlmSettings/>
    <ColumnSettings :focus-id="route.query.column"/><TemplateSettings/>
    <section class="panel"><header class="panel-head"><h2>MCP connection</h2></header>
      <div v-if="connection" class="panel-body fields">
        <label class="field">Board MCP URL (Streamable HTTP)<input readonly :value="connection.mcp_url" @focus="$event.target.select()"></label>
        <label class="field">Board ID<input readonly :value="connection.board_id" @focus="$event.target.select()"></label>
      </div>
      <p v-if="connectionError" class="error" role="alert">{{connectionError}}</p>
    </section>
    <section class="panel"><header class="panel-head"><h2>Preferences</h2></header>
      <div class="panel-body fields"><label class="field">Your name in activity history
        <input :value="store.actor" maxlength="150" placeholder="Local user" @change="store.setActor($event.target.value)">
      </label><label class="field">Theme <select :value="store.theme" @change="store.setTheme($event.target.value)"><option value="light">Light</option><option value="dark">Dark</option></select></label><RouterLink to="/agents">Manage agents</RouterLink></div>
    </section>
    <section class="panel"><header class="panel-head"><h2>Workspace diagnostics</h2></header>
      <div class="panel-body"><p v-if="!store.diagnostics.length">No issues found.</p><ul v-else><li v-for="entry in store.diagnostics" :key="entry.file+entry.message"><code>{{entry.file}}</code> · {{entry.message}}</li></ul></div>
    </section>
  </div>
</template>
