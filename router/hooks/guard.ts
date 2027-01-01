// A hook that gates the person's work (a prompt, a tool call, a subagent, a compaction) never blocks it on the router's
// own bug: an error passes the event on unchanged, or keeps the result already given, and says so once per module life.
// The engine wants each hook a function literal that calls `next` by that name, so a hook wraps its body:
//   on('prompt.submit', async ($, e, next) => shield($, e, next, async go => { ... go(e) ... }))
import type { EngineInterface } from 'claude-code'

type Toaster = { ui: { toast: (text: string) => unknown } }

/**
 * Replaces a store file the engine cannot read with an empty one. A power cut or a Windows crash can leave it full of
 * zeros; every read then throws for good, and the session started with no /route and no outside-agent tools (owner case
 * 2026-12-23 to 2027-01-01). What was in it is already lost: switches go back to their defaults, and the person is told.
 */
export async function healStore($: EngineInterface) {
  try {
    await $.store.get('features')
  } catch (err) {
    const file = /store file (.+\.json) is malformed/.exec(String(err))?.[1]
    if (!file) return
    await $.fs.write(file, '{}').catch(() => undefined)
    $.ui.toast('The router settings file was damaged (a crash or power cut), so Settings start from their defaults')
  }
}

let shown = false

export async function shield<E, R>($: Toaster, e: E, next: (x: E) => Promise<R>, fn: (go: (x: E) => Promise<R>) => Promise<R>): Promise<R> {
  let out: Promise<R> | undefined
  try {
    return await fn(x => (out = next(x)))
  } catch (err) {
    if (!shown) $.ui.toast(`Skipped routing after an internal error (${String(err).slice(0, 100)})`)
    shown = true
    return out ?? next(e)
  }
}
