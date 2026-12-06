import { ref, watch } from 'vue'
import { useWorkspace } from '../store.js'

// A new snapshot follows a file change or a reconnect. Ignore superseded responses.
export function useProjectReport(path) {
  const store = useWorkspace()
  const data = ref(null),
    error = ref('')
  watch(
    [() => store.tasks, path],
    async ([, url], previous, onCleanup) => {
      let current = true
      onCleanup(() => {
        current = false
      })
      if (url !== previous?.[1]) data.value = null
      error.value = ''
      if (!url) return
      try {
        const result = await store.get(url)
        if (current) {
          data.value = result
          error.value = ''
        }
      } catch (issue) {
        if (current) error.value = issue.message
      }
    },
    { immediate: true }
  )
  return { data, error }
}
