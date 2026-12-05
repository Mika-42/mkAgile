import { createApp } from 'vue'
import { createPinia } from 'pinia'
import { createRouter, createWebHashHistory } from 'vue-router'
import App from './App.vue'
import './base.css'

const views = import.meta.glob('./views/*.vue')
const pages = ['Overview', 'Kanban', 'Gantt', 'Tasks', 'Agents', 'Records', 'History', 'Settings']
const router = createRouter({
  history: createWebHashHistory(),
  routes: [
    { path: '/', redirect: '/kanban' },
    ...pages.map(name => ({
      path: '/' + name.toLowerCase(),
      name,
      component: views['./views/' + name + '.vue']
    })),
    { path: '/:pathMatch(.*)*', redirect: '/kanban' }
  ]
})
router.afterEach(to => { document.title = to.name + ' · MKanban' })
createApp(App).use(createPinia()).use(router).mount('#app')
