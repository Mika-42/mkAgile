<script setup>
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import { PanelsTopLeft, Columns3, ChartNoAxesGantt, ListChecks, UsersRound, BookOpen, Network, ChartLine, Settings2, LayoutDashboard, ChevronRight, FolderClosed, Menu, X, History, TriangleAlert } from 'lucide-vue-next'
import { useWorkspace } from './store.js'
import TaskEditor from './components/TaskEditor.vue'

const store = useWorkspace()
const route = useRoute()
const mobileNav = ref(false)
const project = computed(() => store.board?.name || 'Workspace')
const links = [
  ['Overview', LayoutDashboard], ['Kanban', Columns3], ['Gantt', ChartNoAxesGantt],
  ['Tasks', ListChecks], ['Agents', UsersRound], ['Records', BookOpen], ['Network', Network], ['Progress', ChartLine], ['History', History], ['Settings', Settings2]
]
onMounted(store.connect)
onUnmounted(store.disconnect)
watch(() => route.path, () => { mobileNav.value = false })
</script>

<template>
  <div class="application">
    <aside class="sidebar" :class="{ expanded: mobileNav }">
      <RouterLink to="/kanban" class="brand"><span class="brand-mark"><PanelsTopLeft :size="22"/></span>MKanban</RouterLink>
      <div class="project-link"><FolderClosed :size="17"/><strong>{{ project }}</strong></div>
      <nav aria-label="Workspace navigation">
        <RouterLink v-for="[name, icon] in links" :key="name" :to="'/' + name.toLowerCase()" :class="{ 'settings-link': name === 'Settings' }">
          <component :is="icon" :size="17"/><span>{{ name }}</span>
        </RouterLink>
      </nav>
      <div class="connection" role="status"><i :class="{online:store.connected}"></i>{{ store.connected ? 'Live sync' : 'Connecting…' }}</div>
    </aside>
    <button v-if="mobileNav" class="mobile-scrim" aria-label="Close navigation" @click="mobileNav=false"></button>
    <main class="work-area">
      <header class="crumbs"><button class="mobile-toggle" aria-label="Toggle navigation" @click="mobileNav=!mobileNav"><Menu :size="19"/></button><FolderClosed :size="15"/><span>{{ project }}</span><ChevronRight :size="13"/><strong>{{ route.params.section ?? route.name }}</strong></header>
      <div v-if="store.loadError" class="status-banner" role="alert">{{ store.loadError }} <button @click="store.reload">Retry</button></div>
      <div v-if="store.diagnostics.length && route.name !== 'Settings'" class="status-banner"><TriangleAlert :size="16"/><RouterLink to="/settings">{{ store.diagnostics.length }} workspace issue(s) · View diagnostics</RouterLink></div>
      <RouterView :key="route.params.section" v-if="store.board || (store.loaded && route.name === 'History')"/>
      <section v-else-if="store.loaded" class="unavailable"><h1>Workspace needs attention</h1><p v-for="entry in store.diagnostics" :key="entry.file">{{ entry.file }} — {{ entry.message }}</p></section>
      <section v-else class="unavailable" aria-live="polite">Loading workspace…</section>
    </main>
    <TaskEditor v-if="store.editor" :key="store.editor.id || 'new'"/>
    <div v-if="store.message" class="notice" role="status">{{ store.message }}<button aria-label="Dismiss notification" @click="store.message=''"><X :size="15"/></button></div>
  </div>
</template>
