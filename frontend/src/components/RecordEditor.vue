<script setup>
import { computed, onMounted, reactive, ref } from 'vue'
import { Trash2 } from 'lucide-vue-next'
import { useWorkspace } from '../store.js'
import ProjectReferences from './ProjectReferences.vue'
import { fieldDefaults, recordType } from '../../../shared/alm.js'
import { statusesFor } from '../../../shared/records.js'

const props = defineProps({ record:Object, section:{type:String,required:true} })
const decision = props.section === 'ADR'
const noun = decision ? 'decision' : 'document'
const recordStatusLabels = statusesFor(props.section)
const emit = defineEmits(['saved', 'removed', 'cancel'])
const store = useWorkspace()
const base = ref(props.record)
const form = reactive({})
const titleInput = ref(null)
const busy = ref(false)
const confirming = ref(false)
const error = ref('')
const latest = computed(() => store.records.find((adr) => adr.id === base.value?.id))
const stale = computed(() => Boolean(base.value && latest.value?.revision !== base.value.revision))
const choices = computed(() => {
  const records = store.records.filter((adr) => adr.id !== base.value?.id)
  const ids = new Set(records.map((adr) => adr.id))
  for (const id of base.value?.dependencies ?? []) {
    if (!ids.has(id))
      records.push({ id, title: id === base.value.id ? 'Self reference' : 'Missing record' })
  }
  return records
})

function reset(record) {
  base.value = record
  Object.assign(form, {
    title: record?.title ?? '',
    status: record?.status ?? (decision ? 'pending' : 'draft'),
    attributes:{...fieldDefaults(props.section),...record?.attributes},relations:[...(record?.relations ?? [])],change_reason:'',
    references:[...(record?.references ?? [])],
    rationale: record?.rationale ?? '',
    dependencies: [...(record?.dependencies ?? [])],
    body: record?.body ?? ''
  })
  error.value = ''
  confirming.value = false
}
reset(props.record)
onMounted(() => titleInput.value?.focus())

function changeStatus(event) {
  form.status = event.target.value
  if (decision && base.value && form.status !== base.value.status && form.rationale === base.value.rationale)
    form.rationale = ''
}
async function save() {
  if (busy.value || stale.value) return
  error.value = ''
  busy.value = true
  try {
    const adr = base.value
    const saved = adr
      ? await store.mutate('PATCH', '/records/' + adr.id, { ...form, change_reason:form.change_reason || undefined, revision: adr.revision })
      : await store.mutate('POST', '/records', { ...form, change_reason:form.change_reason || undefined, section:props.section })
    emit('saved', saved.id)
  } catch (issue) {
    error.value = issue.message
    if (issue.code === 'REVISION_CONFLICT') await store.reload()
  } finally {
    busy.value = false
  }
}
async function remove() {
  if (busy.value || stale.value || !confirming.value) return
  busy.value = true
  error.value = ''
  try {
    const adr = base.value
    await store.mutate('DELETE', '/records/' + adr.id, { revision: adr.revision })
    emit('removed')
  } catch (issue) {
    error.value = issue.message
    if (issue.code === 'REVISION_CONFLICT') await store.reload()
  } finally {
    busy.value = false
  }
}
</script>
<template>
  <section class="panel" aria-labelledby="record-editor-heading">
    <header class="panel-head">
      <h2 id="record-editor-heading">{{ base ? 'Edit ' + base.id : 'New ' + noun }}</h2>
    </header>
    <form class="panel-body" @submit.prevent="save">
      <div v-if="stale" class="error" role="alert">
        {{
          latest
            ? 'This ' + noun + ' changed while you were editing.'
            : 'This ' + noun + ' was deleted while you were editing.'
        }}
        <button v-if="latest" type="button" @click="reset(latest)">Reload latest version</button>
      </div>
      <label class="field">Title<input ref="titleInput" v-model.trim="form.title" required /></label>
      <label class="field"
        >Status<select :value="form.status" @change="changeStatus">
          <option v-for="(label, value) in recordStatusLabels" :key="value" :value="value">
            {{ label }}
          </option>
        </select></label
      >
      <label class="field"
        >Status rationale<textarea
          v-model.trim="form.rationale"
          rows="2"
          :required="decision"
          :placeholder="decision ? 'Why does this decision have this status?' : 'Optional context for this status'"
        />
      </label>
      <label class="field"
        >{{ decision ? 'Decision notes (Markdown)' : 'Document body (Markdown)' }}<textarea
          v-model="form.body"
          rows="6"
          :placeholder="decision ? 'Context, alternatives and consequences' : 'Write the document in Markdown'"
        />
      </label>
      <div class="fields"><label v-for="(spec,key) in recordType(section).fields" :key="key" class="field">{{spec.label}}
        <select v-if="spec.choices" v-model="form.attributes[key]"><option v-for="v in spec.choices" :key="v" :value="v">{{v.replaceAll('_',' ')}}</option></select>
        <input v-else-if="spec.type==='integer'" type="number" step="1" :min="spec.min" :max="spec.max" v-model.number="form.attributes[key]">
        <input v-else-if="spec.type==='date'" type="date" v-model="form.attributes[key]"><input v-else-if="spec.type==='boolean'" type="checkbox" v-model="form.attributes[key]">
        <textarea v-else v-model="form.attributes[key]" rows="2"/>
      </label></div>
      <label class="field" v-if="base">Reason for change<input v-model.trim="form.change_reason" maxlength="2000"></label>
      <fieldset v-if="choices.length">
        <legend>Depends on</legend>
        <label v-for="adr in choices" :key="adr.id" class="dependency-choice">
          <input v-model="form.dependencies" type="checkbox" :value="adr.id" />
          <span class="mono">{{ adr.id }}</span> {{ adr.title }}
        </label>
      </fieldset>
      <ProjectReferences v-model="form.references" v-model:relations="form.relations" :source="base && 'record:' + base.id"/>
      <p v-if="error" class="error" role="alert">{{ error }}</p>
      <div v-if="confirming" class="remove-confirmation" role="group" aria-label="Confirm deletion">
        <p>Delete {{ base.id }}? Its history will stay in the journal.</p>
        <button type="button" :disabled="busy" @click="confirming = false">Keep {{ noun }}</button>
        <button type="button" :disabled="busy || stale" @click="remove">Confirm deletion</button>
      </div>
      <footer v-else class="form-foot">
        <button
          v-if="base"
          type="button"
          class="text-action remove"
          :disabled="busy || stale"
          @click="confirming = true"
        >
          <Trash2 :size="14" />Delete {{ noun }}
        </button>
        <button type="button" class="minor-action" :disabled="busy" @click="emit('cancel')">Cancel</button>
        <button type="submit" class="primary-action" :disabled="busy || stale">Save {{ noun }}</button>
      </footer>
    </form>
  </section>
</template>
<style scoped>
.field + .field,
fieldset,
.error,
.remove-confirmation {
  margin-top: 15px;
}
.field:first-of-type {
  margin-top: 0;
}
.error + .field {
  margin-top: 16px;
}
fieldset {
  border: 1px solid var(--line);
  border-radius: 6px;
  padding: 8px 12px;
  min-width: 0;
  max-height: 225px;
  overflow: auto;
}
legend {
  padding-inline: 5px;
  font-size: 13px;
  font-weight: 600;
}
.dependency-choice {
  display: flex;
  align-items: baseline;
  gap: 7px;
  padding: 4px 0;
  overflow-wrap: anywhere;
}
.dependency-choice .mono {
  white-space: nowrap;
  color: var(--muted);
}
.remove {
  margin-right: auto;
}
.remove-confirmation {
  padding: 12px;
  border: 1px solid var(--line);
  border-radius: 6px;
}
.remove-confirmation button {
  margin: 8px 6px 0 0;
}
</style>
