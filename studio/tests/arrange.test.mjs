import test from 'node:test'
import assert from 'node:assert/strict'
import { arrange } from '../src/arrange.ts'

const box = (width, height) => ({ width, height })
const apart = (boxes, places, gap) => {
  for (const a of places) for (const b of places) if (a !== b) {
    const [p, q] = [boxes[a.index], boxes[b.index]]
    assert.ok(a.x + p.width + gap <= b.x || b.x + q.width + gap <= a.x || a.y + p.height + gap <= b.y || b.y + q.height + gap <= a.y, `${JSON.stringify([a, b])} touch`)
  }
}

test('small boxes fill the room beside a tall one', () => {
  const { places, height } = arrange([box(50, 100), box(100, 210), box(50, 100)], 160, 10)
  assert.equal(height, 210)
  assert.deepEqual(places, [{ index: 1, x: 0, y: 0 }, { index: 0, x: 110, y: 0 }, { index: 2, x: 110, y: 110 }])
})

test('every box gets one place inside the width, without touching another', () => {
  let s = 7
  const next = n => (s = Math.imul(s, 48271) >>> 0) % n
  for (const width of [90, 300, 601.5]) {
    const boxes = Array.from({ length: 200 }, () => box(8 << next(5), 8 << next(5))).map(b => box(Math.min(width, b.width), b.height))
    const { places, height } = arrange(boxes, width, 10)
    assert.deepEqual(places.map(p => p.index).sort((a, b) => a - b), boxes.map((_, i) => i))
    for (const { index, x, y } of places) {
      assert.ok(x >= 0 && x + boxes[index].width <= width + 0.01)
      assert.ok(y >= 0 && y + boxes[index].height <= height)
    }
    apart(boxes, places, 10)
    const order = places.map(({ x, y }) => y * 1e4 + x)
    assert.deepEqual(order, [...order].sort((a, b) => a - b))
  }
})

test('nothing to place, and a box wider than the window', () => {
  assert.deepEqual(arrange([], 100, 10), { places: [], height: 0 })
  const { places, height } = arrange([box(20, 20), box(300, 40)], 100, 10)
  assert.deepEqual(places, [{ index: 1, x: 0, y: 0 }, { index: 0, x: 0, y: 50 }])
  assert.equal(height, 70)
})
