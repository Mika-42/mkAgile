import MarkdownIt from 'markdown-it'
import { linkedFile, wikiLinks, wikiTarget } from '../../../shared/markdown-links.js'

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
renderer.core.ruler.after('inline', 'project_links', state => {
  if (!state.env.file) return
  function linkToNode(token, key) {
    token.attrSet('href', '#/network?node=' + encodeURIComponent(key))
    if (state.env.newTab) {
      token.attrSet('target', '_blank')
      token.attrSet('rel', 'noopener')
    }
  }
  for (const block of state.tokens) {
    if (!block.children) continue
    let inLink = false
    block.children = block.children.flatMap(token => {
      if (token.type === 'link_open') {
        inLink = true
        const target = linkedFile(token.attrGet('href'), state.env.file)
        if (target) linkToNode(token, target)
      } else if (token.type === 'link_close') inLink = false
      if (inLink || token.type !== 'text' || !token.content.includes('[[')) return [token]
      let offset = 0
      const tokens = []
      function addText(content) {
        const text = new state.Token('text', '', 0)
        text.content = content
        tokens.push(text)
      }
      for (const match of token.content.matchAll(wikiLinks)) {
        const key = wikiTarget(match[1], state.env.resolveId?.(match[1]))
        if (!key) continue
        addText(token.content.slice(offset,match.index))
        const link = new state.Token('link_open', 'a', 1)
        linkToNode(link, key)
        tokens.push(link)
        addText(match[2] || match[1])
        tokens.push(new state.Token('link_close', 'a', -1))
        offset = match.index + match[0].length
      }
      addText(token.content.slice(offset))
      return tokens
    })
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
