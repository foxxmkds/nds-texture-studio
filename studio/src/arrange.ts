export type Box = { width: number; height: number }
export type Place = { index: number; x: number; y: number }

/**
 * Places boxes so that small ones fill the room beside tall ones. Each time, the tallest box that fits goes to the
 * highest free spot. The places come in reading order: by their top edge, then from the left.
 */
export function arrange(boxes: Box[], width: number, gap: number): { places: Place[]; height: number } {
  const left = boxes.map((_, index) => index).sort((a, b) => boxes[b].height - boxes[a].height || boxes[b].width - boxes[a].width)
  const places: Place[] = []
  let height = 0
  /** The lower edge of what is placed, from left to right. Each part includes the gaps after it. */
  const edge = [{ x: 0, y: 0, width: width + gap }]
  const join = () => {
    for (let i = edge.length - 1; i > 0; i--) if (edge[i].y === edge[i - 1].y) edge[i - 1].width += edge.splice(i, 1)[0].width
  }
  while (left.length) {
    const at = edge.reduce((best, { y }, i) => (y < edge[best].y ? i : best), 0)
    const spot = edge[at]
    // Nothing is wider than all of it, so a box that is too wide still gets a place.
    const fit = edge.length === 1 ? 0 : left.findIndex(i => boxes[i].width + gap <= spot.width)
    if (fit < 0) {
      spot.y = Math.min(edge[at - 1]?.y ?? Infinity, edge[at + 1]?.y ?? Infinity)
      join()
      continue
    }
    const [index] = left.splice(fit, 1)
    const box = boxes[index]
    places.push({ index, x: spot.x, y: spot.y })
    height = Math.max(height, spot.y + box.height)
    const taken = Math.min(box.width + gap, spot.width)
    edge.splice(at, 1, { x: spot.x, y: spot.y + box.height + gap, width: taken })
    if (taken < spot.width) edge.splice(at + 1, 0, { x: spot.x + taken, y: spot.y, width: spot.width - taken })
    join()
  }
  return { places: places.sort((a, b) => a.y - b.y || a.x - b.x), height }
}
