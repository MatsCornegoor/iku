// Runs one GROQ query from outside in a thread of its own, which groq.ts can stop at any moment.
// Plain JavaScript without imports of our own, so that the same file works in tests, in dist and in a build of Next.js.
import { parentPort, workerData } from 'node:worker_threads'
import { evaluate, parse } from 'groq-js'

const { query, params, documents, maxSize } = workerData
const dataset = JSON.parse(documents)

// A thread has a maximum of memory, but one very big list or text goes past it before Node.js can
// act, which ends the whole process. So those have a maximum too. It only changes this thread.
const MAX_LIST = 500_000
const MAX_TEXT = 5_000_000
const check = (length, max, what) => {
  if (length > max) throw new Error(`It makes a ${what} of more than ${max.toLocaleString('en')} ${what === 'list' ? 'items' : 'characters'}. Filter on _type, and do not repeat a list or text many times`)
}
const { push, concat, join } = Array.prototype
Array.prototype.push = function (...items) {
  check(this.length, MAX_LIST, 'list')
  return push.apply(this, items)
}
Array.prototype.concat = function (...lists) {
  check(lists.reduce((sum, list) => sum + (list?.length ?? 1), this.length), MAX_LIST, 'list')
  return concat.apply(this, lists)
}
Array.prototype.join = function (separator) {
  let length = 0
  for (const item of this) check(length += typeof item === 'string' ? item.length : 1, MAX_TEXT, 'text')
  return join.call(this, separator)
}
// Text grows with `+`, which cannot be replaced like the three above. The evaluator finds out how to
// run a node by looking up its type in an object, so this adds a type that checks what another node gives.
Object.defineProperty(Object.prototype, 'Checked', {
  get() {
    const { Group } = this
    return {
      async executeAsync(node, scope) {
        const value = await Group.executeAsync(node, scope)
        if (value.type === 'string') check(value.data.length, MAX_TEXT, 'text')
        return value
      },
    }
  },
})
const growsText = (node) => (node.type === 'OpCall' && node.op === '+') || (node.type === 'FuncCall' && /^(join|text)$/.test(node.name))
function checked(node) {
  if (node === null || typeof node !== 'object' || node.type === 'Value') return node
  for (const key of Object.keys(node)) node[key] = checked(node[key])
  return growsText(node) ? { type: 'Checked', base: node } : node
}

const known = new Map(dataset.map((d) => [d._id, d]))
/** Nearly all references were loaded before. The others are asked one by one. */
const asked = new Map()
parentPort.on('message', ({ id, document }) => asked.get(id).resolve(document))
function dereference({ _ref: id }) {
  if (known.has(id)) return known.get(id)
  if (!asked.has(id)) {
    asked.set(id, Promise.withResolvers())
    parentPort.postMessage({ id })
  }
  return asked.get(id).promise
}

/** Counts while writing: the same object in many places is small in memory and endless as text. */
function write(result) {
  const tooLong = () => new Error(`The answer is longer than ${maxSize.toLocaleString('en')} characters. Select fewer fields, follow fewer references, or take a part such as [0...100]`)
  let size = 0
  const text = JSON.stringify(result, (key, value) => {
    size += key.length + (typeof value === 'string' ? value.length : 1)
    if (size > maxSize) throw tooLong()
    return value
  }) ?? 'null'
  if (text.length > maxSize) throw tooLong()
  return text
}

try {
  const result = await (await evaluate(checked(parse(query, { params })), { dataset, params, dereference })).get()
  parentPort.postMessage({ text: write(result) })
} catch (error) {
  parentPort.postMessage({ error: error.message })
}
parentPort.close()
