<script setup>
import { ref } from 'vue'
import { FileText, Pencil, Plus, Trash2 } from 'lucide-vue-next'
import { useWorkspace } from '../store.js'

const store = useWorkspace()
const form = ref(null)
const editing = ref('')
const error = ref('')
const busy = ref(false)
function edit(template) {
  editing.value = template?.id ?? ''
  form.value = { id:editing.value, metadata:JSON.stringify(template?.metadata ?? {},null,2), body:template?.body ?? '' }
  error.value = ''
}
async function save() {
  busy.value = true
  error.value = ''
  try {
    const metadata = JSON.parse(form.value.metadata)
    if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)) throw new Error('Metadata must be a JSON object.')
    const data = { metadata, body:form.value.body }
    if (!editing.value) data.id = form.value.id
    await store.mutate(editing.value ? 'PATCH' : 'POST',editing.value ? '/templates/' + encodeURIComponent(editing.value) : '/templates',data)
    form.value = null
    store.notify('Template saved')
  } catch (cause) { error.value = cause.message } finally { busy.value = false }
}
async function remove(id) {
  if (!window.confirm('Delete template ' + id + '?')) return
  busy.value = true
  error.value = ''
  try {
    await store.mutate('DELETE','/templates/' + encodeURIComponent(id))
    if (editing.value === id) form.value = null
    store.notify('Template deleted')
  } catch (cause) { error.value = cause.message } finally { busy.value = false }
}
</script>
<template>
  <section class="panel">
    <header class="panel-head"><h2>Task templates</h2><button class="minor-action" @click="edit(null)"><Plus :size="15"/>New template</button></header>
    <div class="template-row" v-for="template in store.templates" :key="template.id"><span class="with-icon"><FileText :size="16"/>{{template.id}}.md</span><div class="actions"><button class="icon-action" :aria-label="'Edit '+template.id" @click="edit(template)"><Pencil :size="15"/></button><button class="icon-action" :aria-label="'Delete '+template.id" :disabled="busy" @click="remove(template.id)"><Trash2 :size="15"/></button></div></div>
    <div v-if="!store.templates.length && !form" class="empty"><FileText :size="20"/><h3>No templates</h3><p>Create a template to reuse task sections and metadata.</p></div>
    <form v-if="form" class="panel-body stack" @submit.prevent="save"><h3>{{editing ? 'Edit template' : 'Create template'}}</h3>
      <label class="field">Template ID<input required :disabled="!!editing" v-model.trim="form.id"></label>
      <label class="field">Default metadata (JSON)<textarea required rows="4" v-model="form.metadata" spellcheck="false"/></label>
      <label class="field">Markdown content<textarea rows="10" v-model="form.body"/></label>
      <footer class="form-foot"><button type="button" class="minor-action" @click="form=null">Cancel</button><button class="primary-action" :disabled="busy">Save template</button></footer>
    </form>
    <p v-if="error" class="error" role="alert">{{error}}</p>
  </section>
</template>
<style scoped>
.template-row{display:flex;justify-content:space-between;align-items:center;font-size:13px;padding:12px 18px;border-bottom:1px solid var(--line)}textarea{font-family:ui-monospace,monospace!important}
</style>

