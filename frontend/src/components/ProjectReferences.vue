<script setup>
import { computed, ref } from 'vue'
import { relationTypes } from '../../../shared/alm.js'
import { Link2, X } from 'lucide-vue-next'
import { useWorkspace } from '../store.js'

const links = defineModel({ type: Array, required: true })
const relations = defineModel('relations', {type:Array})
const relation = ref('implements'), target = ref('')
function addRelation() {
  if (target.value && !relations.value.some(r => r.type === relation.value && r.target === target.value))
    relations.value = [...relations.value,{type:relation.value,target:target.value}]
  target.value = ''
}
const props = defineProps({ source: String })
const store = useWorkspace()
const selected = ref('')
const documents = computed(() => [
  ...store.tasks.map((t) => ({ key: 'task:' + t.id, label: 'Task · ' + t.title })),
  ...store.records.map((r) => ({ key: 'record:' + r.id, label: r.id + ' · ' + r.title })),
  ...store.standards.filter(s => s.available).map(s => ({key:'standard:'+s.id,label:s.record_id+' · '+s.title+' (shared)'})),
  ...store.templates.map((t) => ({ key: 'template:' + t.id, label: 'Template · ' + t.id })),
  { key: 'guide:AGENTS', label: 'Workspace guide' }
])
const labels = computed(() => new Map(documents.value.map((doc) => [doc.key, doc.label])))
const choices = computed(() =>
  documents.value.filter((doc) => doc.key !== props.source && !links.value.includes(doc.key))
)
function add() {
  if (selected.value) links.value = [...links.value, selected.value]
  selected.value = ''
}
</script>
<template>
  <div class="project-references">
    <label
      ><span><Link2 :size="14" />Project links</span
      ><select aria-label="Project links" v-model="selected" @change="add">
        <option value="">Link a project document…</option>
        <option v-for="d in choices" :key="d.key" :value="d.key">{{ d.label }}</option>
      </select></label
    >
    <details v-if="relations"><summary>Typed relations</summary><div class="relation-controls">
      <label>Relation<select v-model="relation"><option v-for="r in relationTypes" :key="r" :value="r">{{r.replaceAll('_',' ')}}</option></select></label>
      <label>Target<select v-model="target"><option value="">Select a target</option><option v-for="doc in documents.filter(d => d.key !== props.source)" :key="doc.key" :value="doc.key">{{doc.label}}</option></select></label>
      <button type="button" class="minor-action" :disabled="!target" @click="addRelation">Add relation</button>
    </div><ul><li v-for="(row,i) in relations" :key="row.type+row.target">{{row.type.replaceAll('_',' ')}} · {{ labels.get(row.target) ?? row.target }}
      <button type="button" :aria-label="'Remove relation to '+row.target" @click="relations=relations.filter((_,index)=>index!==i)"><X :size="13"/></button></li></ul></details>
    <ul v-if="links.length">
      <li v-for="key in links" :key="key">
        {{ labels.get(key) ?? key }}
        <button
          type="button"
          :aria-label="'Remove link to ' + (labels.get(key) ?? key)"
          @click="links = links.filter((k) => k !== key)"
        >
          <X :size="13" />
        </button>
      </li>
    </ul>
  </div>
</template>
<style scoped>
.relation-controls{display:flex;flex-wrap:wrap;gap:8px;align-items:end;margin:8px 0}.relation-controls label{min-width:120px;flex:1}.project-references summary{cursor:pointer}
.project-references {
  display: grid;
  gap: 6px;
  margin: 12px 0;
}
.project-references label {
  display: grid;
  gap: 6px;
  font-size: 13px;
  font-weight: 550;
}
.project-references label span,
.project-references li {
  display: flex;
  align-items: center;
  gap: 6px;
}
.project-references ul {
  margin: 0;
  padding: 0;
  display: flex;
  gap: 6px;
  flex-wrap: wrap;
}
.project-references li {
  border: 1px solid var(--line);
  border-radius: 5px;
  padding: 3px 4px 3px 7px;
  font-size: 12px;
}
.project-references button {
  display: grid;
  place-items: center;
  padding: 2px;
}
</style>
