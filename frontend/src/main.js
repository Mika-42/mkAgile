import { createApp } from 'vue'
import { createPinia } from 'pinia'
import { createRouter, createWebHashHistory } from 'vue-router'
import App from './App.vue'
import './base.css'

const views = import.meta.glob('./views/*.vue')
const pages = ['Projects','Overview', 'Kanban', 'Gantt', 'Tasks', 'Agents', 'Records', 'Lifecycle', 'Network', 'Progress', 'History', 'Settings']
const router = createRouter({
  history: createWebHashHistory(),
  routes: [
    { path: '/', redirect: location.pathname === '/projects' ? '/projects' : '/kanban' },
    ...pages.map(name => ({
      path: '/' + name.toLowerCase(),
      name,
      component: views['./views/' + name + '.vue']
    })),
    { path:'/records/:section', name:'Record section', component:views['./views/RecordSection.vue'], props:true },
    { path: '/:pathMatch(.*)*', redirect: '/kanban' }
  ]
})
router.afterEach(to => { document.title = to.name + ' · MKanban' })
createApp(App).use(createPinia()).use(router).mount('#app')
