<script setup>
import { computed, ref } from 'vue'
import { BookOpen, DraftingCompass, Files, Folder, ListChecks, ArrowUpRight, Pencil, Plus } from 'lucide-vue-next'
import { useWorkspace } from '../store.js'
import { categories, categoryOf } from '../../../shared/alm.js'
import { defaultSections } from '../../../shared/records.js'
import '../components/workspace-views.css'

const store = useWorkspace()
const sectionIcons = { ADR: BookOpen, SAD: Files, SDD: DraftingCompass, SRS: ListChecks }
const draft = ref(null),
  original = ref(null),
  error = ref(''),
  saving = ref(false)
const confirmDelete = ref(false)
const sections = computed(() =>
  store.board.record_sections.map((section) => ({
    ...section,
    count: store.records.filter((r) => r.section === section.id).length
  }))
)
const category = ref(''), query = ref('')
const groups = computed(() => categories.filter(c => !category.value || c === category.value).map(c => ({
  name:c, sections:sections.value.filter(s => categoryOf(s) === c && (s.id+' '+s.name).toLowerCase().includes(query.value.toLowerCase()))
})).filter(g => g.sections.length))
const removable = computed(() => original.value && !defaultSections.some((s) => s.id === original.value.id))
function edit(section) {
  original.value = section
  draft.value = section
    ? { id: section.id, name: section.name, description: section.description }
    : { id: '', name: '', description: '' }
  draft.value.category = section ? categoryOf(section) : category.value || categories[4]
  error.value = ''
  confirmDelete.value = false
}
async function submit(remove = false) {
  if (saving.value) return
  saving.value = true
  try {
    const { id, name, description, category } = draft.value
    if (remove) await store.mutate('DELETE', '/sections/' + id, {})
    else if (original.value) await store.mutate('PATCH', '/sections/' + id, { name, description, category })
    else await store.mutate('POST', '/sections', { id, name, description, category })
    draft.value = null
  } catch (issue) {
    error.value = issue.message
  } finally {
    saving.value = false
  }
}
</script>
<template>
  <div class="workspace-view record-library">
    <header class="view-head">
      <div>
        <h1>Records</h1>
        <p>{{ sections.length }} sections · {{ store.records.length }} documents</p>
      </div>
      <button class="primary-action" @click="edit(null)"><Plus :size="16" />New section</button>
    </header>
    <div class="record-filters"><label class="field">Category<select v-model="category"><option value="">All categories</option><option v-for="c in categories" :key="c">{{ c }}</option></select></label>
      <label class="field">Find a section<input type="search" v-model="query" placeholder="Name or prefix"></label></div>
    <form v-if="draft" class="panel panel-body" @submit.prevent="submit()">
      <h2>{{ original ? 'Edit section' : 'New section' }}</h2>
      <div class="fields"><label class="field">Section category<select v-model="draft.category"><option v-for="c in categories" :key="c">{{ c }}</option></select></label>
        <label class="field"
          >Section prefix<input
            v-model.trim="draft.id"
            pattern="[A-Z][A-Z0-9]{1,11}"
            maxlength="12"
            required
            :disabled="!!original"
            placeholder="RFC"
            title="2–12 uppercase letters or digits, starting with a letter"
        /></label>
        <label class="field">Section name<input v-model.trim="draft.name" required /></label>
        <label class="field wide">Description<input v-model="draft.description" /></label>
      </div>
      <p v-if="error" class="error" role="alert">{{ error }}</p>
      <div class="form-foot">
        <button
          v-if="removable"
          type="button"
          class="minor-action"
          :disabled="saving"
          @click="confirmDelete ? submit(true) : (confirmDelete = true)"
        >
          {{ confirmDelete ? 'Confirm deletion' : 'Delete section' }}
        </button>
        <button type="button" class="minor-action" :disabled="saving" @click="draft = null">Cancel</button>
        <button class="primary-action" :disabled="saving">Save section</button>
      </div>
    </form>
    <p v-if="!groups.length">No matching sections.</p>
    <section v-for="group in groups" :key="group.name" class="record-category"><h2>{{group.name}}</h2><div class="section-grid">
      <article v-for="s in group.sections" :key="s.id" class="panel section-card">
        <div class="section-tools">
          <span class="section-icon"><component :is="sectionIcons[s.id] ?? Folder" :size="22" /></span>
          <button class="icon-action" :aria-label="'Edit ' + s.id + ' section'" @click="edit(s)">
            <Pencil :size="14" />
          </button>
        </div>
        <RouterLink :to="'/records/' + s.id"
          ><small class="mono">{{ s.id }}</small>
          <h2>{{ s.name }}</h2>
          <ArrowUpRight :size="17"
        /></RouterLink>
        <p>{{ s.description }}</p>
        <small>{{ s.count }} {{ s.count === 1 ? 'document' : 'documents' }}</small>
      </article>
    </div></section>
  </div>
</template>
<style scoped>
.record-filters{display:flex;flex-wrap:wrap;gap:12px;margin:12px 0 24px}.record-category{margin:0 0 28px}.record-category>h2{font-size:18px;margin:0 0 12px}
.section-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(min(265px, 100%), 1fr));
  gap: 16px;
}
.record-library .section-card {
  margin: 0;
  padding: 20px;
  display: grid;
  align-content: start;
  gap: 14px;
}
.section-tools,
.section-card a {
  display: flex;
  align-items: center;
  gap: 9px;
}
.section-tools {
  justify-content: space-between;
}
.section-icon {
  color: var(--accent);
  background: var(--soft);
  border-radius: 8px;
  display: grid;
  place-items: center;
  width: 40px;
  height: 40px;
}
.section-card a {
  flex-wrap: wrap;
  text-decoration: none;
  color: var(--ink);
}
.section-card a:hover h2 {
  text-decoration: underline;
}
.section-card .mono {
  flex-basis: 100%;
}
.section-card p,
.section-card small {
  color: var(--muted);
}
.record-library form {
  margin-bottom: 20px;
}
.record-library form h2 {
  margin-bottom: 16px;
}
</style>
