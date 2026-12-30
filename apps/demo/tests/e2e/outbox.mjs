// Stands in for Resend in the tests: keeps what is sent, and gives it back.
import { createServer } from 'node:http'

const mails = []
createServer(async (request, response) => {
  if (request.method === 'POST') mails.push(JSON.parse(Buffer.concat(await request.toArray()).toString()))
  response.setHeader('content-type', 'application/json').end(JSON.stringify(request.method === 'POST' ? { id: String(mails.length) } : mails))
}).listen(Number(process.env.PORT))
