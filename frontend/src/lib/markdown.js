import MarkdownIt from 'markdown-it'

const renderer = new MarkdownIt({ html: false, linkify: false })
renderer.core.ruler.after('inline', 'task_checkboxes', state => {
  let criteriaLevel = null
  const { tokens } = state
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i]
    if (token.type === 'heading_open') {
      const level = Number(token.tag.slice(1))
      if (level <= criteriaLevel) criteriaLevel = null
      if (tokens[i + 1]?.content.trim().toLowerCase() === 'acceptance criteria') criteriaLevel = level
    }
    if (token.type !== 'inline' || tokens[i - 1]?.type !== 'paragraph_open' || tokens[i - 2]?.type !== 'list_item_open') continue
    const first = token.children[0]
    const marker = first?.type === 'text' && /^\[([ xX])\](?=\s|$)/.exec(first.content)
    if (!marker) continue
    const line = token.map[0]
    const checkbox = new state.Token('html_inline', '', 0)
    const checked = marker[1] !== ' ' ? ' checked' : ''
    const attribute = criteriaLevel !== null && !state.env.readOnly ? 'data-line="' + line + '"' : 'disabled'
    checkbox.content = '<input type="checkbox" aria-label="' + (state.env.readOnly ? 'Checklist item' : 'Task checklist item') + '" ' + attribute + checked + '>'
    first.content = first.content.slice(3)
    token.children.unshift(checkbox)
  }
})
export const renderMarkdown = (source, options = {}) => renderer.render(source || '', options)

export function toggleCriterion(source, lineNumber, checked) {
  const lines = source.split('\n')
  const line = lines[lineNumber]
  if (typeof line !== 'string') return source
  lines[lineNumber] = line.replace(/^(\s*(?:>\s*)*(?:[-+*]|\d+[.)])\s+)\[[ xX]\]/, (_, prefix) => prefix + (checked ? '[x]' : '[ ]'))
  return lines.join('\n')
}
