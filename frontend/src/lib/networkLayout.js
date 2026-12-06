// Place connected components in layers, then pack the components into rows.
export function layoutNetwork(nodes, edges) {
  const stepX = 230,
    stepY = 84
  const neighbors = new Map(nodes.map((node) => [node.key, new Set()]))
  for (const { source, target } of edges) {
    if (!neighbors.has(source) || !neighbors.has(target)) continue
    neighbors.get(source).add(target)
    neighbors.get(target).add(source)
  }
  const starts = [...nodes].sort(
    (a, b) => neighbors.get(b.key).size - neighbors.get(a.key).size || a.key.localeCompare(b.key)
  )
  const positions = new Map()
  const visited = new Set()
  let x = 0,
    y = 0,
    rowHeight = 0,
    width = 0
  for (const node of starts) {
    if (visited.has(node.key)) continue
    const queue = [{ key: node.key, depth: 0 }],
      layers = []
    visited.add(node.key)
    for (let i = 0; i < queue.length; i++) {
      const { key, depth } = queue[i]
      ;(layers[depth] ??= []).push(key)
      for (const next of neighbors.get(key)) {
        if (visited.has(next)) continue
        visited.add(next)
        queue.push({ key: next, depth: depth + 1 })
      }
    }
    const w = stepX * layers.length
    const h = layers.reduce((max, layer) => Math.max(max, layer.length * stepY), stepY)
    if (x && x + w > stepX * 3) {
      y += rowHeight
      x = 0
      rowHeight = 0
    }
    layers.forEach((layer, depth) =>
      layer.forEach((key, index) => {
        positions.set(key, {
          x: x + depth * stepX + 16,
          y: y + index * stepY + (h - layer.length * stepY) / 2 + 14
        })
      })
    )
    x += w
    rowHeight = Math.max(rowHeight, h)
    width = Math.max(width, x)
  }
  return { positions, width: Math.max(stepX, width), height: Math.max(stepY, y + rowHeight) }
}
