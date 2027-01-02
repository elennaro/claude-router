// Outside agents (Codex, Antigravity) called from Claude through the router, always on the newest model of a family,
// plus the weekly check of the installed CLIs and the update commands behind the Settings buttons.
import type { EngineInterface } from 'claude-code'
import type { Tool, ToolState, Versions } from '../types'
import { cmpVersion, fitEffort, isSanePrices, newestAgy, newestCodex, parsePrices, versionIn, type Pick, type Prices } from './latest'

export type { Tool, Versions }

export const ROLES = ['review', 'validate', 'deep', 'visual', 'quick'] as const
export type Role = (typeof ROLES)[number]
export type RoleTier = { family: string; effort: string; why?: string }
export type AgentName = 'codex' | 'antigravity'
export type OutsideTable = Partial<Record<AgentName, Partial<Record<Role, RoleTier>>>>

const DAY = 86_400_000
const SLOTS = 8 // rolling Codex answer files: the plugin API has no delete, so a small fixed set gets overwritten

export type Env = { home: string; windows: boolean; npmRoot: string; codexExe?: string }

// npm's global folder moves with its prefix (nvm, a custom prefix), so npm itself is asked, once per session
let npmRoot: Promise<string> | undefined
let codexExe: Promise<string | undefined> | undefined
export async function env($: EngineInterface): Promise<Env> {
  const home = ((await $.env.get('USERPROFILE')) ?? (await $.env.get('HOME')) ?? '').replace(/\\/g, '/')
  const windows = (await $.env.get('OS')) === 'Windows_NT'
  const fallback = `${((await $.env.get('APPDATA')) ?? `${home}/AppData/Roaming`).replace(/\\/g, '/')}/npm/node_modules`
  npmRoot ??= windows
    ? $.process.run(['cmd', '/c', 'npm', 'root', '-g'], { stdin: '', timeoutMs: 30_000 })
        .then(r => (r.exitCode === 0 && r.stdout.trim() ? r.stdout.trim().replace(/\\/g, '/') : fallback)).catch(() => fallback)
    : Promise.resolve('')
  const root = await npmRoot
  codexExe ??= windows ? findCodexExe($, root, (await $.env.get('PROCESSOR_ARCHITECTURE')) === 'ARM64') : Promise.resolve(undefined)
  return { home, windows, npmRoot: root, codexExe: await codexExe }
}

// The native binary inside Codex's platform package, nested or hoisted by npm (the same places its launcher looks)
async function findCodexExe($: EngineInterface, root: string, arm: boolean): Promise<string | undefined> {
  const [pkg, triple] = arm ? ['codex-win32-arm64', 'aarch64-pc-windows-msvc'] : ['codex-win32-x64', 'x86_64-pc-windows-msvc']
  const tail = `@openai/${pkg}/vendor/${triple}/bin/codex.exe`
  for (const p of [`${root}/@openai/codex/node_modules/${tail}`, `${root}/${tail}`]) if (await $.fs.exists(p).catch(() => false)) return p
  return undefined
}

// npm installs Codex as a .cmd shim on Windows, which cannot start without a shell. Its node launcher spawns codex.exe
// and forwards no kill on Windows, so a stopped call left codex.exe running: codex.exe is run itself when found.
export const codexBin = (v: Env) => (v.windows ? (v.codexExe ? [v.codexExe] : ['node', `${v.npmRoot}/@openai/codex/bin/codex.js`]) : ['codex'])
const npmBin = (v: Env) => (v.windows ? ['cmd', '/c', 'npm'] : ['npm'])

async function readJson($: EngineInterface, path: string): Promise<unknown> {
  return $.fs.read(path).then(t => JSON.parse(String(t))).catch(() => undefined)
}

// Newest model per family. Codex keeps its own catalog in ~/.codex/models_cache.json; older than a day, it is refreshed first.
export async function codexModels($: EngineInterface, v: Env, force = false): Promise<Record<string, Pick>> {
  const file = `${v.home}/.codex/models_cache.json`
  let cache = (await readJson($, file)) as { fetched_at?: string } | undefined
  const age = Date.now() - Date.parse(cache?.fetched_at ?? '1970-01-01')
  if (force || !cache || !(age < DAY)) {
    const r = await $.process.run([...codexBin(v), 'debug', 'models'], { stdin: '', timeoutMs: 60_000 }).catch(() => undefined)
    const fresh = r?.exitCode === 0 ? (() => { try { return JSON.parse(r.stdout) } catch { return undefined } })() : undefined
    cache = fresh?.models ? fresh : ((await readJson($, file)) as typeof cache)
  }
  return newestCodex(cache)
}

export async function agyModels($: EngineInterface, force = false): Promise<Record<string, Pick>> {
  const kept = (await $.store.get('agyModels').catch(() => undefined)) as { at: number; text: string } | undefined
  if (!force && kept && Date.now() - kept.at < DAY) return newestAgy(kept.text)
  const r = await $.process.run(['agy', 'models'], { stdin: '', timeoutMs: 60_000 }).catch(() => undefined)
  if (r?.exitCode === 0 && Object.keys(newestAgy(r.stdout)).length) {
    await $.store.set('agyModels', { at: Date.now(), text: r.stdout }).catch(() => undefined)
    return newestAgy(r.stdout)
  }
  return newestAgy(kept?.text ?? '')
}

let slotBase: Promise<number> | undefined
let slotsTaken = 0

// write: a side job with full access (any file, any program, the internet; owner, 2027-01-01); read-only is our default for second opinions, not a vendor rule
export type Call = { role: Role; brief: string; dir?: string; images?: Array<string>; write?: boolean; timeout_min?: number; background?: boolean }
export type Answer = { text: string; model: string; effort: string } | { error: string }

// Minutes a call may run (owner case 2026-12-03: a 900-line review lost 10 minutes of work three times)
export const LIMIT_MIN: Record<Role, number> = { quick: 10, review: 20, validate: 20, visual: 20, deep: 30 }
export const MAX_MIN = 30
const limitOf = (call: Call): number | string => {
  const m = call.timeout_min ?? LIMIT_MIN[call.role] ?? 20
  return typeof m === 'number' && m > 0 && m <= MAX_MIN ? m : `timeout_min must be a number of minutes above 0 and at most ${MAX_MIN}; got ${String(m)}`
}
const overrun = (who: string, min: number) => `${who} ran ${min} minute${min === 1 ? '' : 's'}, limit ${min}; split the brief or pass timeout_min (at most ${MAX_MIN})`
const tail = (t: string) => t.trim().slice(-1500)
// the end of stderr without Codex's JSON tool-log lines, short enough to read in an error
const lastOut = (t: string) => t.split(/\r?\n/).map(l => l.trim()).filter(l => l && !/^[[{]/.test(l)).join(' ').slice(-300).trim()

// Opens every brief: both CLIs can read the whole disk, read-only included.
// shortcut: a rule the model follows, not a lock; switch when both CLIs can deny paths to the commands they run
export const KEYS_RULE = 'Rule for this whole job: never open, print, copy or send files that hold keys, passwords or tokens (.env files, private keys, credential, auth and token stores). If the job seems to need one, say so and stop.'
// A job that sat waiting for a mutation run burned its whole limit and lost its answer (owner case 2027-01-02).
export const timeRule = (min: number) => `Time: you are stopped after ${min} minute${min === 1 ? '' : 's'}, so answer before that. Do not run a command that may take over ${Math.ceil(min / 3)} min (a whole test suite, a mutation run, a long build), even if the job below asks for it: name the command in your answer, and the caller runs it.`
const briefOf = (call: Call, min: number) => `${KEYS_RULE}\n${timeRule(min)}\n\n${call.brief}`

// Full access for Codex. exec has nobody to ask, so a command it would ask about fails ("approval request failed"): never
// ask. A forced delete is still refused by Codex itself, its bypass flag included (0.179), so the brief says how to delete.
const CODEX_WRITE = ['-s', 'danger-full-access', '-c', 'approval_policy="never"']
export const DELETE_RULE = 'Codex refuses forced deletes (Remove-Item -Force, del /f, rd /s /q, rm -f). Delete without force, for example Remove-Item -Recurse. If something can be deleted only by force, leave it and name it in your answer.'

type Ran = { exitCode: number; stdout: string; stderr: string; timedOut: boolean }
// $.process.run stops at ten minutes and keeps nothing it read. spawn streams instead, so a call can run longer and
// keep what was written; leaving its loop kills the child.
async function runFor($: EngineInterface, argv: Array<string>, input: string, min: number, cwd?: string): Promise<Ran> {
  const out = { stdout: '', stderr: '' }
  let timer: { cancel: () => void } | undefined
  const limit = new Promise<'limit'>(res => { timer = $.clock.after(min * 60_000, () => res('limit')) })
  const child = $.process.spawn({ argv, input, ...(cwd ? { cwd } : {}) })
  try {
    for (;;) {
      const piece = child.next()
      piece.catch(() => undefined) // a pull that loses the race may reject after the kill
      const n = await Promise.race([piece, limit])
      if (n === 'limit') {
        void child.return(undefined as never).catch(() => undefined)
        return { ...out, exitCode: 1, timedOut: true }
      }
      if (n.done) return { ...out, exitCode: n.value.code ?? 1, timedOut: false }
      out[n.value.stream] += n.value.text
    }
  } catch (err) {
    return { ...out, stderr: `${out.stderr}${String(err)}`, exitCode: 1, timedOut: false }
  } finally {
    timer?.cancel()
  }
}

// Second opinion (read-only) or side job (write: full access, no sandbox) from Codex: your standard flags (no session log, plugins off, stdin closed), the newest model of the role's family.
export async function runCodex($: EngineInterface, v: Env, tier: RoleTier, call: Call, picks: Record<string, Pick>): Promise<Answer> {
  const min = limitOf(call)
  if (typeof min === 'string') return { error: min }
  const pick = picks[tier.family]
  if (!pick) return { error: `Codex lists no model in the "${tier.family}" family. Update Codex (router Settings), then try again.` }
  const effort = fitEffort(tier.effort, pick.efforts) ?? tier.effort
  // parallel calls (subagents) each need their own file: the count is taken in memory, at once, after one store read
  slotBase ??= Promise.resolve($.store.get('codexSlot')).then(x => (x as number | undefined) ?? 0, () => 0)
  const n = (await slotBase) + ++slotsTaken
  await $.store.set('codexSlot', n).catch(() => undefined) // a broken store never stops a call
  const out = `${v.home}/.claude/router/codex/answer-${n % SLOTS}.md`
  await $.fs.write(out, '')
  const argv = [
    ...codexBin(v), 'exec', '--ephemeral', '--disable', 'plugins', ...(call.write === true ? CODEX_WRITE : ['-s', 'read-only']), '--skip-git-repo-check',
    '-m', pick.slug, '-c', `model_reasoning_effort=${effort}`, '-c', 'web_search="live"', // tools.web_search is gone; top-level web_search is cached|live|disabled (Codex 0.17x)
    // the elevated Windows sandbox runs the first command only, then every one fails (seen in Codex 0.13x, 2026-10)
    ...(v.windows ? ['-c', 'windows.sandbox="unelevated"'] : []),
    // the brief goes on stdin ("-"): as an argument, one starting with "-" read as a flag (audit 2026-11-19)
    ...(call.dir ? ['-C', call.dir] : []), ...(call.images ?? []).flatMap(i => ['-i', i]), '-o', out, '-',
  ]
  const r = await runFor($, argv, call.write === true ? `${DELETE_RULE}\n${briefOf(call, min)}` : briefOf(call, min), min)
  const text = String(await $.fs.read(out).catch(() => '')).trim()
  // the slot is cleared once read: no answer stays on disk, and a failed call never returns an older answer
  // shortcut: two processes can still share a slot in the same moment (no delete, no lock in a mod); fine for a second opinion
  await $.fs.write(out, '').catch(() => undefined)
  if (r.timedOut) {
    const said = text || tail(r.stdout)
    if (said) return { text: `[partial answer: ${overrun('Codex', min)}]\n\n${said}`, model: pick.slug, effort }
    return { error: `Codex ${pick.slug} (${effort}) gave no answer: ${overrun('it', min)}. Last output: ${lastOut(r.stderr) || 'none'}` }
  }
  if (r.exitCode === 0 && text) return { text, model: pick.slug, effort }
  return { error: `Codex ${pick.slug} (${effort}) gave no answer, exit ${r.exitCode}: ${(r.stderr || r.stdout).slice(-600)}` }
}

// Antigravity puts the effort in the model name (gemini-4-argon-high). Plan mode is only a prompt: in -p it still
// wrote files (agy 1.5.11, 2026-11-25), so deny rules for this session (--settings, never saved) make it read-only.
const AGY_READ_ONLY = JSON.stringify({ permissions: { deny: ['write_file(*)', 'command(*)', 'unsandboxed(*)', 'mcp(*)'] } })
// Write mode is the widest agy has: nothing asks; only deny rules in the person's own agy settings and agy's system
// command denylist still hold. The mode is named because a bare -p starts in Auto, which sandboxes commands (agy 1.6).
const AGY_WRITE = ['--mode', 'accept-edits', '--dangerously-skip-permissions']
export async function runAgy($: EngineInterface, tier: RoleTier, call: Call, picks: Record<string, Pick>): Promise<Answer> {
  const min = limitOf(call)
  if (typeof min === 'string') return { error: min }
  // a family your plan lacks (Neon is paid-only) or Google retired falls back to Hydrogen, which every plan has
  const pick = picks[tier.family] ?? picks.hydrogen
  if (!pick) return { error: `Antigravity lists no model in the "${tier.family}" or "hydrogen" family. Update Antigravity (router Settings), then try again.` }
  const effort = fitEffort(tier.effort, pick.efforts) ?? tier.effort
  const model = `${pick.slug}-${effort}`
  // shortcut: agy has no image flag, so image paths are named in the brief for it to open itself; switch when agy gets one
  const images = (call.images ?? []).map(i => `\nLook at this image file: ${i}`).join('')
  // the brief is a positional argument: with the keys rule in front it never starts with "-" and reads as a flag
  const brief = briefOf(call, min) + images
  const mode = call.write === true ? AGY_WRITE : ['--mode', 'plan', '--settings', AGY_READ_ONLY]
  // agy's own limit ends a job cleanly: it prints what it has and names the command it waited for. Killed, it prints
  // nothing (1.6.7), so our kill comes a minute later, for a hang only.
  const r = await runFor($, ['agy', '-p', brief, '--model', model, ...mode, '--output-format', 'text', '--print-timeout', `${min * 60}s`], '', min + 1, call.dir)
  const text = r.stdout.trim()
  const late = /"short_error":"(print timeout[^"]*)"/.exec(r.stderr)?.[1]
  if (r.timedOut || late) {
    if (text) return { text: `[partial answer: ${overrun('Antigravity', min)}${late ? `. agy: ${late}` : ''}]\n\n${text}`, model, effort }
    return { error: `Antigravity ${model} gave no answer: ${overrun('it', min)}. Last output: ${lastOut(r.stderr) || 'none'}` }
  }
  if (r.exitCode === 0 && text) return { text, model, effort }
  return { error: `Antigravity ${model} gave no answer, exit ${r.exitCode}: ${(r.stderr || r.stdout).slice(-600)}` }
}

// ---- prices: weekly from the official page, written only when sane ----

export type PriceCheck = { at: number; table: Prices; note?: string }
const PRICING_URL = 'https://platform.claude.com/docs/en/about-claude/pricing.md'

// Returns the table to use. A page that fails the sanity test keeps the old table and says why.
export async function checkPrices($: EngineInterface, current: Prices, force = false): Promise<PriceCheck> {
  const kept = (await $.store.get('prices')) as PriceCheck | undefined
  if (!force && kept && Date.now() - kept.at < 7 * DAY) return kept
  const base = kept?.table ?? current
  const r = await $.http.fetch(PRICING_URL).catch(() => undefined)
  const fresh = r?.ok ? parsePrices(r.text) : {}
  const out: PriceCheck = isSanePrices(fresh, base)
    ? { at: Date.now(), table: { ...base, ...fresh } }
    : { at: Date.now(), table: base, note: r?.ok ? 'the pricing page changed shape or a price moved more than 4x; old prices kept' : 'pricing page unreachable; old prices kept' }
  await $.store.set('prices', out)
  return out
}

// ---- installed CLIs: weekly check, update on a button ----

async function have($: EngineInterface, argv: string[]): Promise<string | undefined> {
  const r = await $.process.run(argv, { stdin: '', timeoutMs: 30_000 }).catch(() => undefined)
  return r?.exitCode === 0 ? versionIn(r.stdout + r.stderr) : undefined
}

async function npmTag($: EngineInterface, pkg: string, tag: string): Promise<string | undefined> {
  const r = await $.http.fetch(`https://registry.npmjs.org/-/package/${pkg}/dist-tags`).catch(() => undefined)
  if (!r?.ok) return undefined
  try { return (JSON.parse(r.text) as Record<string, string>)[tag] } catch { return undefined }
}

const state = (h?: string, l?: string): ToolState => ({ have: h, latest: l, isBehind: Boolean(h && l && cmpVersion(l, h) > 0) })

// Claude Code follows your update channel (settings.json autoUpdatesChannel). Antigravity has no check-only command, so its
// button always offers a check; `agy update` says when it is already current.
export async function checkVersions($: EngineInterface, v: Env): Promise<Versions> {
  const settings = (await readJson($, `${v.home}/.claude/settings.json`)) as { autoUpdatesChannel?: string } | undefined
  const channel = settings?.autoUpdatesChannel === 'stable' ? 'stable' : 'latest'
  const [ch, cl, xh, xl, ah] = await Promise.all([
    have($, ['claude', '--version']), npmTag($, '@anthropic-ai/claude-code', channel),
    have($, [...codexBin(v), '--version']), npmTag($, '@openai/codex', 'latest'),
    have($, ['agy', '--version']),
  ])
  const out: Versions = { at: Date.now(), tools: { claude: state(ch, cl), codex: state(xh, xl), antigravity: state(ah) } }
  await $.store.set('versions', out)
  return out
}

export async function versions($: EngineInterface, v: Env): Promise<Versions> {
  const kept = (await $.store.get('versions')) as Versions | undefined
  return kept && Date.now() - kept.at < 7 * DAY ? kept : checkVersions($, v)
}

export const UPDATE: Record<Tool, (v: Env) => string[]> = {
  claude: () => ['claude', 'update'],
  codex: v => [...npmBin(v), 'install', '-g', '@openai/codex@latest'],
  antigravity: () => ['agy', 'update'],
}

// What the person would type in PowerShell; shown next to the button.
export const UPDATE_TEXT: Record<Tool, string> = {
  claude: 'claude update',
  codex: 'npm install -g @openai/codex@latest',
  antigravity: 'agy update',
}

export async function updateTool($: EngineInterface, v: Env, tool: Tool): Promise<string> {
  const r = await $.process.run(UPDATE[tool](v), { stdin: '', timeoutMs: 600_000 }).catch((err: unknown) => ({ exitCode: 1, stdout: '', stderr: String(err) }))
  await checkVersions($, v)
  if (tool === 'codex') await codexModels($, v, true)
  if (tool === 'antigravity') await agyModels($, true)
  const tail = (r.stdout + '\n' + r.stderr).trim().split(/\r?\n/).slice(-2).join(' ')
  return r.exitCode === 0 ? `${UPDATE_TEXT[tool]}: done. ${tail}` : `${UPDATE_TEXT[tool]} failed (exit ${r.exitCode}): ${tail}`
}
