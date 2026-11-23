#!/usr/bin/env node
// Sends the sample newsletters in test/fixtures/*.eml to the local Worker's email() handler,
// or triggers the cron (scheduled) handler.
//
//   npm run send:sample                 # all fixtures
//   npm run send:sample -- 03 06        # only fixtures whose name contains "03" or "06"
//   npm run cron                        # run the scheduled handler once
//   BASE_URL=http://localhost:8787 npm run send:sample   (wrangler dev instead of vite)

import { readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'

const BASE = (process.env.BASE_URL || 'http://localhost:5173').replace(/\/$/, '')
const TO = process.env.TO || 'digest@baniamin.com'
const args = process.argv.slice(2)

/** Local trigger endpoints differ between the Vite plugin and older wrangler versions. */
async function post(paths, body) {
  let last
  for (const p of paths) {
    const res = await fetch(`${BASE}${p}`, { method: body === undefined ? 'GET' : 'POST', body, headers: body ? { 'content-type': 'message/rfc822' } : {} }).catch((e) => {
      throw new Error(`Can't reach ${BASE}. Is \`npm run dev\` running? (${e.message})`)
    })
    if (res.status !== 404) return res
    last = res
  }
  return last
}

if (args.includes('--cron')) {
  const res = await post(['/cdn-cgi/handler/scheduled?cron=*/15+*+*+*+*', '/cdn-cgi/local/scheduled', '/__scheduled?cron=*/15+*+*+*+*'])
  console.log(`cron → ${res.status} ${await res.text()}`)
  process.exit(res.ok ? 0 : 1)
}

const dir = join(import.meta.dirname, '..', 'test', 'fixtures')
const filters = args.filter((a) => !a.startsWith('--'))
const files = (await readdir(dir)).filter((f) => f.endsWith('.eml') && (!filters.length || filters.some((x) => f.includes(x)))).sort()
if (!files.length) {
  console.error('No matching .eml fixtures')
  process.exit(1)
}

let failed = 0
for (const f of files) {
  const raw = await readFile(join(dir, f), 'utf8')
  const from = raw.match(/^From:.*?<?([\w.+'-]+@[\w.-]+)>?\s*$/im)?.[1] ?? 'sender@example.com'
  const q = `?from=${encodeURIComponent(from)}&to=${encodeURIComponent(TO)}`
  const res = await post([`/cdn-cgi/handler/email${q}`, `/cdn-cgi/local/email${q}`], raw.replace(/\r?\n/g, '\r\n'))
  const text = (await res.text()).trim().slice(0, 200)
  if (!res.ok) failed++
  console.log(`${res.ok ? '✓' : '✗'} ${f.padEnd(40)} ${res.status} ${text}`)
}
console.log(`\nSent ${files.length - failed}/${files.length}. Open ${BASE} to see them (summaries appear within a few seconds).`)
process.exit(failed ? 1 : 0)
