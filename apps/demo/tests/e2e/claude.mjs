// Stands in for Claude in the tests: answers in the streaming format of the Messages API, with fixed steps.
import { createServer } from 'node:http'

const text = (value) => ({ type: 'text', value })
const use = (name, input) => ({ type: 'tool_use', name, input })

/** What Claude does next, from the last thing the editor wrote and what the tools gave back since. */
function next(messages) {
  const blocks = messages.flatMap((m) => (typeof m.content === 'string' ? [{ type: 'text', text: m.content, role: m.role }] : m.content.map((b) => ({ ...b, role: m.role }))))
  const asked = blocks.findLastIndex((b) => b.role === 'user' && b.type === 'text' && !b.text.startsWith('<sent_at>') && !b.text.startsWith('<looking_at>'))
  const question = blocks[asked].text
  const results = blocks.slice(asked).filter((b) => b.type === 'tool_result').map((b) => JSON.parse(typeof b.content === 'string' ? b.content : b.content[0].text))
  const rename = /^Rename "(.+)" to "(.+)"$/.exec(question)
  if (rename) {
    if (!results.length) return use('find_documents', { search: rename[1] })
    if (results.length === 1) return use('get_document', { id: results[0].documents[0].id })
    if (results.length === 2) return use('update_draft', { id: results[1].id, rev: results[1].rev, fields: { title: rename[2] } })
    return text(`The title is now **${results[2].title}**. Open [the post](doc:${results[2].type}/${results[2].id}) to check it.`)
  }
  const publish = /^Publish (\S+)$/.exec(question)
  if (publish) return !results.length ? use('publish_document', { id: publish[1], type: 'post' }) : text(results[0].done ? 'It is live.' : 'I left it as a draft.')
  // Changes the field that was clicked in the page.
  const change = /^Change this to "(.+)"$/.exec(question)
  if (change) {
    const context = blocks.slice(asked).find((b) => b.type === 'text' && b.text.includes('<looking_at>')).text
    const { selected } = JSON.parse(/<looking_at>(.*)<\/looking_at>/.exec(context)[1])
    if (!results.length) return use('get_document', { id: selected.id })
    if (results.length === 1) return use('update_draft', { id: selected.id, rev: results[0].rev, fields: { [selected.field]: change[1] } })
    return text('Changed what you clicked.')
  }
  // Puts the first added picture in a new author.
  if (question === 'Use this for a new author') {
    if (results.length) return text('Made an author with your picture.')
    const pictures = blocks.slice(0, asked + 2).filter((b) => b.type === 'image').length
    const files = JSON.parse(/<added_files>(.*)<\/added_files>/.exec(blocks.slice(asked).find((b) => b.type === 'text' && b.text.includes('<added_files>')).text)[1])
    return use('create_draft', { type: 'author', fields: { name: `${pictures} seen: ${files.map((f) => f.name).join(', ')}`, photo: { _type: 'image', asset: { _type: 'reference', _ref: files[0].id } } } })
  }
  if (question === 'unsafe answer') return text('![secret](https://evil.example/x.png) <script>alert(1)</script> <img src=x> [bad](javascript:alert(1)) [good](https://example.com/)\n\nThe end')
  return text('Hello!')
}

createServer(async (request, response) => {
  if (request.method !== 'POST') return response.end('ok')
  const raw = Buffer.concat(await request.toArray()).toString()
  const { messages, model } = JSON.parse(raw)
  const status = Number(/fail with (\d{3})/.exec(raw)?.[1])
  if (status) return response.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify({ type: 'error', error: { type: 'authentication_error', message: 'invalid x-api-key' } }))
  const answer = next(messages)
  response.writeHead(200, { 'content-type': 'text/event-stream' })
  const send = (type, data) => response.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`)
  const id = Math.random().toString(36).slice(2)
  send('message_start', { message: { id: `msg_${id}`, type: 'message', role: 'assistant', model, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 10, output_tokens: 1 } } })
  const tool = answer.type === 'tool_use'
  send('content_block_start', { index: 0, content_block: tool ? { type: 'tool_use', id: `toolu_${id}`, name: answer.name, input: {} } : { type: 'text', text: '' } })
  const value = tool ? JSON.stringify(answer.input) : answer.value
  for (let i = 0; i < value.length; i += 12) send('content_block_delta', { index: 0, delta: tool ? { type: 'input_json_delta', partial_json: value.slice(i, i + 12) } : { type: 'text_delta', text: value.slice(i, i + 12) } })
  send('content_block_stop', { index: 0 })
  send('message_delta', { delta: { stop_reason: tool ? 'tool_use' : 'end_turn', stop_sequence: null }, usage: { output_tokens: 20 } })
  send('message_stop', {})
  response.end()
}).listen(Number(process.env.PORT))
