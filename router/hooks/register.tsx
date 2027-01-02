import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register, SessionMessage } from 'claude-code'

import type { Advice, Away, Cache, ChatModel, Cold, Features, Hint, Mix, Plan, Switch, Tally, RouterView, TurnLog, Why } from '../types'
import { BOARD, SWEEP, cleanupSteps, effortRow, type EffortOf, livesQuery, livesOf, type Step, type Totals, addCache, bucketsOf, dayRow, labelOf, run, sessionRow, spawnRow, spendOf, spendSinceQuery, totalsOf, totalsQuery, usageRow, switchRow, labelRow, moodRow, adjustRow, adjustModelRow } from './db'
import { type ChatMode, awakeHoursSetting, awakeSetting, compactAtSetting, effortRange, everywhere, followEverywhere, forgetPrefs, keepPrefs, mayNudge, restorePrefs, savedPrefs, setAwakeHours, setEffortRange, setEverywhere, setOwnAwake, setOwnCompactAt, setUnits, unitsSetting } from './chat-settings'
import { decideEffort, decideModel, modeSwitches } from './decide'
import { advise, claudeLimits, readLimits, report } from './balance'
import { healStore, shield } from './guard'
import { type SliderProps, sliderSvg } from './slider'
import { VERSION } from './version'
import { claudeFamily } from './latest'
import {
  type AgentName, type Call, type Role, type Env, type PriceCheck, type Tool, type Versions, ROLES, agyModels, checkPrices, checkVersions, codexModels,
  LIMIT_MIN, MAX_MIN, env, runAgy, runCodex, updateTool, versions,
} from './outside'
import {
  type Ask, AUTO, BUILTIN, DELEGATE_ID, delegateSection, wantsDelegate, CLASS_LABELS, type Config, type Usage, type SessionWindow, adviseSwitch, agentTier, autoModel, classifierPrompt, firstModel, parseSessionCheck, sessionCheckPrompt, sessionCheckSystem, classifierSystem, classifyByRules, costUsd, explicitAsk, namesModel, family,
  classifyPlan, isCacheBreak, merge, settleAnswers, readLabel, prices, rank, setPrices, briefHash, isHarder, needsSecondSample, spawnPick, withoutRouter,
  type Mood, longRun, moodPrompt, moodSystem, parseMood, inRange, moveRange, shiftEffort, stepUp, rebuildUsd, stepUsd, switchMath, FAMILIES, coldMath,
  AWAKE_HOURS, AWAKE_MIN, AWAKE_PING_MS, AWAKE_TEXT, AWAY_COMPACT, awakeNext, isNudgeReply, type Gap, GAPS_KEPT, returnCurve, nudgePays, backAtAll, writeOverRead, doneSystem, donePrompt, parseDone, COMPACT_KEEP, COMPACT_OUT, compactUsd, compactsFirst,
  cheapestPoint, engineCompactAt, ENGINE_WINDOW_MIN, engineWindowFor, windowIn, withWindow, compactPoints, compactTone, compactStepUsd,
  SIZED, briefPaths, bucket, sizeOf, cacheSheet, PASTE_MIN, estTokens, keepsRaw, pasteModel, pasteSystem, pastePrompt, offloaded,
} from './policy'
import { type BandPart, type Cell, DESK_PAD, NAMES, TOOL_NAMES, about, addWhy, awayWords, bandFit, cacheClock, minutesLeft, coldWords, whyWords, barsSvg, boardHtml, cardLayout, hitPct, switchCost, svgSize, isExtra, modelColor, money, shade, net, netPct, netWords, planFmt, planRate, savedUsd, statsSvg, toneColor, withMode } from './view'

const PANE = 'router'
const hint = atom({ plugin: 'router', key: 'hint' } as const, null)
const isHidden = atom({ plugin: 'router', key: 'isHidden' } as const, false)
const EMPTY_TALLY: Tally = { actualUsd: 0, baselineUsd: 0, extraUsd: 0 }
const tally = atom({ plugin: 'router', key: 'tally' } as const, EMPTY_TALLY, { shape: 'tally-2' } /* 0.5: baseline is the no-router cost, extra split out */)
const EMPTY_VIEW: RouterView = { isOn: true, autoEffort: true, routeModels: true, lastClass: null, lastEffort: null, pickerEffort: null, rerouted: 0, routedAgents: 0 }
const view = atom({ plugin: 'router', key: 'view' } as const, EMPTY_VIEW, { shape: 'view-3' })
const log = atom({ plugin: 'router', key: 'log' } as const, [] as Array<TurnLog>, { shape: 'log-2' })
const mix = atom({ plugin: 'router', key: 'mix' } as const, {} as Mix)
const cacheOf = (u: Usage): Cache => ({ input: u.input_tokens, read: u.cache_read_input_tokens, write: u.cache_creation_input_tokens })
const panel = atom({ plugin: 'router', key: 'panel' } as const, 'cache' as Tab, { shape: 'panel-2' }) // 0.9.2: the band no longer expands; a tab of the Router panel
type Tab = 'cache' | 'stats' | 'settings' | 'switches'
const PANEL = 'router-panel' // the full panel: tabs for the cache, Stats, Settings and Switches (PANE is the small widget)
const isWidgetOpen = atom({ plugin: 'router', key: 'isWidgetOpen' } as const, false)
const modes = atom({ plugin: 'router', key: 'modes' } as const, { global: null as string | null, project: null as string | null, isProject: false })
const tools = atom({ plugin: 'router', key: 'tools' } as const, null as Versions | null)
const updating = atom({ plugin: 'router', key: 'updating' } as const, null as Tool | null)
const chat = atom({ plugin: 'router', key: 'chat' } as const, { model: null, by: null } as ChatModel) // the chat's model: picked on its first prompt, or by the person
const advice = atom({ plugin: 'router', key: 'advice' } as const, null as Advice | null)
const cold = atom({ plugin: 'router', key: 'cold' } as const, null as Cold | null)
const away = atom({ plugin: 'router', key: 'away' } as const, null as Away | null)
const plan = atom({ plugin: 'router', key: 'plan' } as const, null as Plan | null)
const switches = atom({ plugin: 'router', key: 'switches' } as const, [] as Array<Switch>)
// the settings' atoms (features, units, keep-awake hours, this chat's keep awake and compact point) live in chat-settings
const SWITCHES_SHOWN = 10
// The cells the arrows add to the lead ("● Opus high", counted with one space between words), less bandFit's 2-cell gap:
// effort: two 1-cell buttons, and 2-cell gaps for the lead's spaces plus two more; model: two buttons and two gaps. A
// desktop button is 2 cells of text (1.1 rounded up) plus its padding.
const arrowCells = (desk: boolean) => {
  const buttons = desk ? 2 * (2 + DESK_PAD) : 2
  return { effort: buttons + 6 - 2, model: buttons + 4 - 2 }
}
const WARN_UNDO_USD = 0.1 // 👎 on a model pick: a rebuild above this is said first (a toast), below it goes back silently

// The plan's usage windows as Claude Code reports them (nothing on an API key), and how many API-price dollars this
// machine spent per weekly point: this week's ledger spend (from the window's start day) over the week's percent.
// shortcut: spend elsewhere (claude.ai, another machine) moves the percent but not the ledger, so the % reads high there.
type RateWindow = { kind: string; percentUsed: number; resetsAt?: string }
type PlanStart = { at: number; total: number; isExact: boolean } // at: the window's start, in hours since 1970
async function refreshPlan($: EngineInterface, s: State, limits?: ReadonlyArray<RateWindow>) {
  const got = limits ?? (await $.session.usage().catch(() => undefined))?.rateLimits
  const win = (k: string) => { const w = got?.find(x => x.kind === k); return w ? { pct: w.percentUsed, resetsAt: w.resetsAt } : undefined }
  const week = win('seven_day'), five = win('five_hour')
  if (!week && !five) return
  let rate: number | undefined
  const reset = week?.resetsAt ? Date.parse(week.resetsAt) : NaN
  if (week && Number.isFinite(reset) && s.home) {
    // The week starts at a clock time, the ledger keeps days: the spend on the reset day before the reset would count
    // (review 2026-11-25: up to 9x off on that day). So the ledger's total when this machine first sees the new window
    // is the week's zero; spend only happens in turns, which refresh this, so nothing after the reset is missed. The
    // first window ever seen (a fresh install) falls back to the window's first day.
    const start = reset - 7 * 86_400_000
    const rows = await run($, s.home, [spendSinceQuery(''), spendSinceQuery(dayOf(start))]).catch(() => undefined)
    if (rows) {
      const total = spendOf(rows)
      const key = Math.round(start / 3_600_000)
      let zero = (await $.store.get('planStart').catch(() => undefined)) as PlanStart | undefined
      if (zero?.at !== key) {
        zero = { at: key, total, isExact: zero !== undefined }
        await $.store.set('planStart', zero).catch(() => undefined)
      }
      rate = planRate(zero.isExact ? total - zero.total : spendOf(rows.slice(1)), week.pct)
    }
  }
  await update($, plan, (): Plan => ({ week, five, rate }))
}
// How a dollar figure reads in the chosen units: dollars, or ≈% of the week once the rate is known.
async function fmtOf($: EngineInterface): Promise<(usd: number) => string> {
  const p = await read($, plan)
  return (await unitsSetting($)) === 'plan' && p?.rate ? planFmt(p.rate) : money
}
const TODO_TOOLS = ['TodoWrite', 'mcp__ccd_turn__update_plan'] // the task list as Claude Code and the desktop app keep it

const pretty = (m: string) => NAMES[family(m)] ?? m
const kt = (n: number) => `${Math.round(n / 1000)}K`

type Def = { model?: string; effort?: string }

// Session state; module variables start over on a reload, which is fine for all of these.
type State = {
  cfg: Config
  home: string
  root: string
  project: string
  sources: string // which routing.json files loaded
  scopeAt: number // when routing.json's mode was last read for a change made in another session
  scopeQueued: boolean // a draw has asked for that check and it has not run yet
  lastClass: string | null
  lastHintModel: string | null
  hasClassified: boolean // any prompt classified yet (continuations skip Haiku after that)
  hadClass: boolean // any class found yet (the first one may show a hint)
  aside: boolean // an ultrathink or ultracode turn: the router steps aside for it and its agents, and only measures (owner 2026-11-26)
  asideAgents: Set<string> // agents started while the router stood aside (a workflow's, an aside turn's): their children too
  unavailable: Set<string> // model families this account refused (Fable with usage credits off): never offered or sent again in this process
  sure: boolean // the last class came from a rule or a confident (>= 0.85) classifier answer
  switchTurn: boolean // this prompt's own turn may run on its class model (a follow-up goes back to the picked model)
  headless: boolean // claude -p runs (scripts, agent harnesses): their frontmatter decides, the router only counts
  agentEffort: Map<string, string>
  defs: Map<string, Def>
  prev: { effort: string; read: number; at: number; model: string } // main-loop cache guard; read: the cache after that step (read + written)
  lastContext: number // prompt tokens of the last main-loop step
  mainSteps: number // main-loop steps in this chat: its age, for the switch-down math
  mainOut: number // output tokens of those steps: the typical answer size
  baseEffort: string // the effort the session started on: the app picker's default, routed like main.effort
  rerouted: number // main-loop turns sent at another effort than the picker's
  lastRerouted: string // turnId last counted in rerouted
  lastSwitch: string // the main chat's last logged model switch (from>to), so the same state logs once
  lastEffortSwitch: string // the same for its effort
  lastQuick: string // the turn whose quick move was logged (one row per turn, not per step)
  promptText: string // with Training on: this turn's prompt, masked (labelOf), stored with its switch rows
  turnRows: Array<string> // switch rows this main turn logged, and the turn before's (lastRows): your next message labels those
  lastRows: Array<string>
  lastStay: number // the prompt (turnCount) whose stay row was logged: once per turn
  agentType: Map<string, string> // agentId -> subagent type, for the dashboard log
  agentAsked: Map<string, string> // agentId -> the model it would have run on with no router (the parent's, before any move of the parent), when that differs from what it runs on
  agentSpend: Map<string, { usd: number; base: number; extra: number; model: string }> // agentId -> the run's recorded totals
  pasted: boolean // a big paste was saved this session (its file is deleted at the end)
  coldTimer: { cancel: () => void } | undefined // keep-awake: fires 50 minutes after the main chat's last step
  minuteTick: { cancel: () => void } | undefined // redraws the Stats card's cache clock once a minute while it is open
  awakeSince: number // the main chat's last step that was not a keep-awake nudge: the away window starts there
  pinging: boolean // the turn running now is the router's own keep-awake nudge
  gapStart: number // this chat's open idle gap (it went idle then, and the person is not back yet); 0: none
  doneChecked: number // the idle stretch (its awakeSince) the "is anything pending" check already read
  awakeStop: '' | 'done' | 'unlikely' // why keep-awake stopped early in this idle stretch
  ownPrompt: boolean // the running turn came from the person's own message (not a notification or a peer)
  openTurn: string // the main chat's turn still running ('' when idle): keep-awake waits while one is open
  windowAsk?: number | 'auto' // a compaction window on its way to Claude Code (it takes commands between turns)
  waiting?: { model: string | null; label: string; how?: How }  // a switch button pressed during a turn: it runs when the turn ends
  compactions: number // the main chat's compactions so far, whoever asked: tells our own /compact went through
  ownSwitch?: string // the family our own /model is moving to: its model-switch event is ours, not the person's
  answered?: number // the chat's answered turns: a long chat compacts before a model switch
  effortMine?: boolean // the person changed the picker's effort in this chat: it stays theirs
  effortBreaks?: Array<boolean> // the last three effort changes on one model: did each break the prompt cache
  effortPausedUntil?: number // auto effort pauses in this chat until this main step (cache breaks after effort changes)
  askedEffort?: string // the app picker's effort on the main chat's last step (in memory: the next step tells it again)
  adjust?: number // the band's effort arrows: steps from the router's pick, for this task (a new task starts at 0)
  autoTarget?: string // the effort the router picked at the last main step, before the arrows ('' when it did not route it)
  adjustRow?: { id: string; turn: number } // this prompt's training row for the arrows, so more presses change one row
  modelRow?: { id: string; turn: number; from: string } // the same for the Settings move buttons
  modelAim?: string // the model the band's model arrows point at, waiting for the switch press (in memory: a restart may drop it)
  keptGrowth?: number // the growth per step last kept for this chat, for after a restart (until 3 new steps tell it again)
  seg: { ctx: number; steps: number } // where the chat stood at its first step since the last compaction or clear: its growth per step
  briefRun: Map<string, string> // brief hash -> the agentId of its latest run
  wastedRuns: Set<string> // runs a re-spawn replaced: no saving counts for them
  paneOpened: boolean
  session: string // session id, the ledger's key
  label: string // the first prompt, shortened: how the Board names the session
  lastLedgerTurn: string
  pending: Array<Step> // ledger rows not yet in router.db
  scheduled: boolean // a flush is on the clock
  warned: boolean // the "could not save" toast was shown
  trimmed: boolean // this session ran the ledger cleanup (cleanupSteps)
  totals: Totals // this project across chats, from router.db's last flush
  routeModels: boolean
  chatMode: ChatMode | null // Settings > This chat, when set: it wins over the routing.json switches for this chat
  ask: Ask | undefined // a model or effort named in this prompt (or kept "from now on")
  stickyAsk: Ask | undefined
  seenPrompt: boolean // a prompt reached the router in this session (the first one may pick the chat's model)
  samples: Array<string | null | undefined> // this prompt's classifier answers (3 on the first prompt)
  turnCount: number // prompts the router saw in this session
  quietUntil: number // no new session-check offer before this turn
  declined: string | null // the trigger whose offer was turned down: quiet until another trigger fires
  switching: boolean // a switch button is compacting or clearing: its own compaction is no trigger
  queue: Promise<unknown> // serial(): router.db batches, one at a time
  briefs: Map<string, string> // brief hash -> the model its subagent ran on: a repeat goes one tier up
  savedAgents: string // the subagent memory last written to the store (keepAgents)
  unhappy: number // replies in this task Haiku read as unhappy with the answer: each raises the turn's effort a step
  v: Env | undefined
}

// The subagent memory (which runs were moved, their type, effort and spend, repeats) lives in this process.
// It goes to the plugin store per session, so a restart or a reload that resumes the chat still knows what it moved.
// The chat's Stats (tally, turn rows, model mix) go with it: $.state survives a hot reload, not a restart.
const AGENTS_KEPT = 30 // sessions; older ones are dropped
const AGENTS_MAX = 400 // entries per map; shortcut: a longer session forgets its oldest runs, raise if that ever shows
type AgentMemory = Record<'asked' | 'type' | 'effort' | 'briefRun' | 'briefs', Array<[string, string]>> & {
  spend: Array<[string, { usd: number; base: number; extra: number; model: string }]>
  wasted: Array<string>
  stats: { tally: Tally; log: Array<TurnLog>; mix: Mix }
}
async function agentMemory($: EngineInterface, s: State): Promise<AgentMemory> {
  const last = <T,>(it: Iterable<T>) => [...it].slice(-AGENTS_MAX)
  return {
    asked: last(s.agentAsked), type: last(s.agentType), effort: last(s.agentEffort), briefRun: last(s.briefRun),
    briefs: last(s.briefs), spend: last(s.agentSpend), wasted: last(s.wastedRuns),
    stats: { tally: await read($, tally), log: await read($, log), mix: await read($, mix) },
  }
}
const NO_AGENTS = ''

// Called from flush (inside serial): writes only when the memory changed. Never throws: routing must not wait on it.
async function keepAgents($: EngineInterface, s: State) {
  try {
    const m = await agentMemory($, s)
    const json = JSON.stringify(m)
    if (json === s.savedAgents || !s.session || s.session === 'session' || (!m.stats.log.length && !m.type.length)) return
    s.savedAgents = json
    const at = await $.clock.now()
    await $.store.set(`agents:${s.session}`, { at, ...JSON.parse(json) })
    const index = (((await $.store.get('agents')) as Array<[string, number]> | undefined) ?? []).filter(([id]) => id !== s.session)
    index.push([s.session, at])
    for (const [id] of index.splice(0, Math.max(0, index.length - AGENTS_KEPT))) await $.store.delete(`agents:${id}`)
    await $.store.set('agents', index)
  } catch { /* a full or broken store only costs the memory after a restart */ }
}

// A chat that ran before the mix existed (an update loaded mid-chat) starts its model band from the turn log.
// shortcut: the log keeps the last 30 turns and runs, so an older chat's band covers only those until new steps add up
async function seedMix($: EngineInterface) {
  if (Object.keys(await read($, mix)).length) return
  const rows = await read($, log)
  if (!rows.length) return
  await update($, mix, (): Mix => {
    const m: Mix = {}
    for (const r of rows) {
      const k = `${r.model}:${r.effort}`
      m[k] = { usd: (m[k]?.usd ?? 0) + r.usd, steps: (m[k]?.steps ?? 0) + r.steps, cache: r.cache ? addCache(m[k]?.cache, r.cache) : (m[k]?.cache ?? { input: 0, read: 0, write: 0 }) }
    }
    return m
  })
}

async function restoreAgents($: EngineInterface, s: State) {
  try {
    const id = await $.session.id()
    const m = (await $.store.get(`agents:${id}`)) as Partial<AgentMemory> | undefined
    if (!m) return
    const fill = <V,>(map: Map<string, V>, rows?: Array<[string, V]>) => { for (const [k, v] of rows ?? []) if (!map.has(k)) map.set(k, v) }
    fill(s.agentAsked, m.asked); fill(s.agentType, m.type); fill(s.agentEffort, m.effort); fill(s.briefRun, m.briefRun)
    fill(s.briefs, m.briefs); fill(s.agentSpend, m.spend)
    for (const w of m.wasted ?? []) s.wastedRuns.add(w)
    // a fresh process starts from zero; after a hot reload the atoms already hold this chat
    const st = m.stats
    if (st && (await read($, tally)).actualUsd === 0 && (await read($, log)).length === 0 && Array.isArray(st.log)) {
      await update($, tally, (): Tally => ({ ...EMPTY_TALLY, ...st.tally }))
      await update($, log, (): Array<TurnLog> => st.log)
      await update($, mix, (): Mix => st.mix ?? {})
    }
    s.savedAgents = JSON.stringify(await agentMemory($, s))
  } catch { /* nothing kept: runs from before the restart are booked as asked, as before */ }
}

async function readJson($: EngineInterface, path: string): Promise<any> {
  try {
    if (!(await $.fs.exists(path))) return undefined
    return JSON.parse(String(await $.fs.read(path)))
  } catch {
    $.ui.toast(`${path} is not valid JSON, ignored`)
    return undefined
  }
}

// Frontmatter `model:` / `effort:` of an agent definition.
function frontmatter(text: string): Def {
  const head = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text)?.[1] ?? ''
  const pick = (k: string) => new RegExp(`^${k}:\\s*["']?([\\w.\\[\\]-]+)`, 'm').exec(head)?.[1]
  return { model: pick('model'), effort: pick('effort') }
}

async function load($: EngineInterface, s: State) {
  s.home = ((await $.env.get('USERPROFILE')) ?? (await $.env.get('HOME')) ?? '').replace(/\\/g, '/')
  s.root = (await $.session.root()).replace(/\\/g, '/')
  s.project = s.root.split('/').filter(Boolean).pop() ?? 'unknown'
  const g = await readJson($, `${s.home}/.claude/routing.json`)
  const p = s.root.toLowerCase() === s.home.toLowerCase() ? undefined : await readJson($, `${s.root}/.claude/routing.json`)
  s.cfg = merge(merge(BUILTIN, g), p)
  s.sources = [g ? 'global' : '', p ? 'project' : ''].filter(Boolean).join(' + ') || 'built-in only'
  const m = { global: typeof g?.mode === 'string' ? g.mode : null, project: typeof p?.mode === 'string' ? p.mode : null, isProject: s.root.toLowerCase() !== s.home.toLowerCase() }
  await update($, modes, () => m)
  s.session = await $.session.id().catch(() => s.session)
  void flush($, s) // this project's totals for the band
  const checked = (await $.store.get('prices').catch(() => undefined)) as PriceCheck | undefined
  if (checked?.table) setPrices(checked.table) // last week's check of the pricing page
  // before 0.9.29 the cache guard kept a global per-message effort state; a pause now lives in the chat only (owner, 2026-12-10)
  if ((await $.store.get('perMessage').catch(() => undefined)) !== undefined) await $.store.delete('perMessage').catch(() => undefined)
  await update($, view, (v): RouterView => ({ ...v, isOn: s.cfg.mode !== 'off', autoEffort: s.cfg.autoEffort }))
  // a reload starts the module empty while the session's atoms stay: take the chat's switches back from them
  const v = await read($, view)
  s.routeModels = v.routeModels
  s.baseEffort ||= v.pickerEffort ?? ''
  if (s.chatMode) await applyChat($, s, s.chatMode) // this chat's own switch beats the files just read
}

async function definition($: EngineInterface, s: State, type: string): Promise<Def> {
  const known = s.defs.get(type)
  if (known) return known
  let found: Def = {}
  for (const dir of [`${s.root}/.claude/agents`, `${s.home}/.claude/agents`]) {
    const path = `${dir}/${type}.md`
    try {
      if (await $.fs.exists(path)) { found = frontmatter(String(await $.fs.read(path))); break }
    } catch { /* unreadable definition: treat as unpinned */ }
  }
  s.defs.set(type, found)
  return found
}

const pad = (n: number) => String(n).padStart(2, '0')
const dayOf = (t: number) => { const d = new Date(t); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}` }

const NO_PREV = { effort: '', read: 0, at: 0, model: '' }
const MAX_PENDING = 6000 // shortcut: with node missing for good, the oldest unsaved rows drop; raise if a day ever needs more

// The ledger row's day and session: a /clear's new chat reads its new id here.
async function stamp($: EngineInterface, s: State): Promise<{ day: string; now: number }> {
  const now = await $.clock.now()
  if (!s.session) s.session = await $.session.id().catch(() => 'session')
  return { day: dayOf(now), now }
}

// Rows wait in memory and go to router.db in one batch about every 2 s, at the session's end, and before the Board.
function later($: EngineInterface, s: State, steps: Array<Step>) {
  s.pending.push(...steps)
  if (s.pending.length > MAX_PENDING) s.pending.splice(0, s.pending.length - MAX_PENDING)
  if (s.scheduled) return
  s.scheduled = true
  $.clock.after(2_000, async () => { await flush($, s) })
}

// One batch: the waiting rows, then this project's totals back. A failed run keeps the rows for the next one.
function flush($: EngineInterface, s: State) {
  return serial(s, async () => {
    s.scheduled = false
    // the session's first batch also trims the ledger (cleanupSteps); after the waiting rows, so a new session keeps its own
    const waiting = s.pending
    const now = await $.clock.now()
    const steps = [...waiting, ...(s.trimmed ? [] : cleanupSteps(n => dayOf(now - n * 86_400_000)))]
    s.pending = []
    try {
      const rows = await run($, s.home, [...steps, ...totalsQuery(s.project)])
      s.trimmed = true
      s.totals = totalsOf(rows.slice(steps.length))
    } catch (err) {
      s.pending = [...waiting, ...s.pending].slice(-MAX_PENDING)
      if (!s.warned) $.ui.toast(`Savings stats need Node.js 22.13 or newer on PATH; routing works without it. (${String(err).slice(0, 100)})`)
      s.warned = true
    }
    await keepAgents($, s)
  })
}

// One subagent run: per type only (runs, routed, re-spawned), never its brief.
async function countAgent($: EngineInterface, s: State, type: string, routed: boolean, respawned: boolean) {
  const { day } = await stamp($, s)
  later($, s, [spawnRow(day, s.session, type, Number(routed), Number(respawned))])
}

// One at a time: flushes take the waiting rows and hand back totals; hooks run at once (parallel subagents).
// A unit must never call serial itself.
function serial<T>(s: State, fn: () => Promise<T>): Promise<T> {
  const r = s.queue.then(fn, fn)
  s.queue = r.catch(() => undefined)
  return r
}

// One step's spend. who: 'main', a subagent type, or 'router' (the classifier and session check: spend with no
// baseline, since without the router they would not run). baseline: what the step would have cost with no router.
// longCache: a main-thread step, whose cache writes are 1-hour entries (costUsd).
// moved: a main step on another model than with no router (else its difference came from effort).
// detail: the step's effort, its no-router effort, class and why, for the efforts table (model steps only).
async function record($: EngineInterface, s: State, model: string, u: Usage, who: string, baseline: number, turnId?: string, longCache = false, moved = false, detail?: EffortOf) {
  const actual = costUsd(model, u, longCache)
  const extra = Math.max(0, actual - baseline)
  const why: Why = who === 'main' ? (moved ? 'model' : 'effort') : who === 'router' || who === 'paste' || who === 'awake' ? who : 'agents'
  await update($, tally, (t): Tally => ({ actualUsd: t.actualUsd + actual, baselineUsd: t.baselineUsd + baseline, extraUsd: t.extraUsd + extra, by: addWhy(t.by, why, Math.max(0, baseline - actual), extra) }))
  const { day, now } = await stamp($, s)
  const isNewTurn = Boolean(turnId && turnId !== s.lastLedgerTurn)
  if (isNewTurn) s.lastLedgerTurn = turnId!
  later($, s, [
    sessionRow(s.session, s.project, s.label),
    dayRow(day, s.session, Number(isNewTurn), now),
    usageRow(day, s.session, who, family(model), actual, baseline, extra, 1, cacheOf(u)),
    ...(detail ? [effortRow(day, s.session, who, family(model), detail, actual, baseline, extra)] : []),
  ])
}

// A saving with no spend of its own: keep-awake's avoided rebuild, booked when you come back (no step: steps stay real).
async function bookSaving($: EngineInterface, s: State, model: string, base: number) {
  await update($, tally, (t): Tally => ({ ...t, baselineUsd: t.baselineUsd + base, by: addWhy(t.by, 'awake', base, 0) }))
  const { day } = await stamp($, s)
  later($, s, [usageRow(day, s.session, 'awake', family(model), 0, base, 0, 0)])
}

// A run a re-spawn replaced: its booked baseline goes, and all it spent counts as extra.
async function takeBack($: EngineInterface, s: State, who: string, id: string) {
  s.wastedRuns.add(id)
  const a = s.agentSpend.get(id)
  if (!a) return
  s.agentSpend.delete(id)
  const extra = a.usd - a.extra
  const why: Why = who === 'paste' ? 'paste' : 'agents'
  await update($, tally, (t): Tally => ({ ...t, baselineUsd: t.baselineUsd - a.base, extraUsd: t.extraUsd + extra, by: addWhy(t.by, why, -(a.base - a.usd + a.extra), extra) }))
  const { day } = await stamp($, s)
  later($, s, [usageRow(day, s.session, who, a.model, 0, -a.base, extra, 0)])
}

async function probeLog($: EngineInterface, path: string, line: object) {
  let old = ''
  try { old = (await $.fs.exists(path)) ? String(await $.fs.read(path)) : '' } catch { old = '' }
  await $.fs.write(path, old + JSON.stringify(line) + '\n')
}

// A cache entry of the main chat lives an hour after its last read.
const CACHE_LIFE_MS = 60 * 60 * 1000

// Big pastes are saved here, one file per paste, named by session; deleted at the session's end, and a day later by a
// sweep at start for a session that ended without its hook. $.fs has no delete, so node does it (no shell).
const pasteDir = (s: State) => `${s.home}/.claude/router/pastes`
const sweep = ($: EngineInterface, s: State, prefix: string, ageMs: number) =>
  $.process.run(['node', '-e', SWEEP, pasteDir(s), prefix, String(ageMs)], {}).catch(() => undefined)
const normPath = (p: string) => p.replace(/\\/g, '/').replace(/^[A-Za-z]:/, '').toLowerCase()

// A prompt over PASTE_MIN tokens: save it, have a cheaper model read it, and send the chat the analysis instead
// (docs/PLAN-v3.md, slice 3). undefined: send the prompt as typed (small, "raw", or anything failed: fail open).
async function offload($: EngineInterface, s: State, text: string): Promise<string | undefined> {
  if (estTokens(text) <= PASTE_MIN || keepsRaw(text)) return undefined
  const model = pasteModel(text)
  const tokens = estTokens(text)
  const fail = (why: string) => { $.ui.toast(`Couldn't read your paste first (${why}); sent as typed.`); return undefined }
  const path = `${pasteDir(s)}/${s.session}-${await $.clock.now()}.txt`
  try { await $.fs.write(path, text) } catch (err) { return fail(`saving it: ${String(err).slice(0, 80)}`) }
  s.pasted = true
  $.ui.toast(`Your message is about ${Math.round(tokens / 1000)}K tokens; ${model} is reading it so the chat keeps only what matters. Put "raw" in it to skip this.`)
  const r = await $.model.complete({ model, effort: 'low', maxTokens: 2000, timeoutMs: 120_000, system: pasteSystem, prompt: pastePrompt(text) }).catch(() => undefined)
  if (!r?.isAnswered || !r.text.trim()) return fail('no answer from the reader')
  if (r.usage) {
    // with no router the chat's model would have written the paste into its cache once
    // shortcut: later turns re-reading it are not counted, so saved is understated; count them if the Board needs it
    const base = rebuildUsd(await $.session.model(), tokens)
    const usd = costUsd(model, r.usage)
    await record($, s, model, r.usage, 'paste', base)
    s.agentSpend.set(`paste:${normPath(path)}`, { usd, base, extra: Math.max(0, usd - base), model })
  }
  return offloaded(text, path, model, r.text)
}

// The bytes of the files a brief names; undefined when it names none, or one is missing, a folder or unreadable.
async function namedBytes($: EngineInterface, paths: Array<string>, cwd: string, home: string): Promise<number | undefined> {
  if (!paths.length) return undefined
  let bytes = 0
  for (const p of paths) {
    const full = /^([A-Za-z]:)?[\\/]/.test(p) ? p : p.startsWith('~/') ? `${home}/${p.slice(2)}` : `${cwd}/${p}`
    const st = await $.fs.stat(full).catch(() => undefined)
    if (st?.kind !== 'file') return undefined
    bytes += st.size
  }
  return bytes
}

// The chat's typical answer per main step, in tokens (1,000 before the first answer).
const typicalOut = (s: State) => (s.mainSteps ? s.mainOut / s.mainSteps : 1000)

// The model this step runs on in the main chat: the class model for a sure AUTO class on the prompt's own turn,
// only ever cheaper than the requested one, never a floor class, never on ultrathink.
function stepModel(s: State, requested: string): string | undefined {
  if (s.cfg.mode === 'off' || s.headless || !s.routeModels || !s.switchTurn || s.aside || !s.lastClass) return undefined
  return autoModel(s.lastClass, s.lastContext, requested, s.cfg, typicalOut(s))
}

// One Haiku label: Jev-style, a class with its confidence; an unsure answer routes nothing.
// -> { cls: class | null (no clear class) | undefined (failed or late), sure }
async function haiku($: EngineInterface, s: State, text: string): Promise<{ cls: string | null | undefined; sure: boolean }> {
  const labels = CLASS_LABELS.filter(c => s.cfg.classes[c])
  try {
    const r = await $.model.complete({
      model: s.cfg.classifier.model,
      effort: 'low',
      maxTokens: 40, // eval 2026-11-18: at 20, 16 of 41 Haiku replies ran out while still thinking
      timeoutMs: 4000, // never hold the prompt long; a late answer routes nothing
      system: classifierSystem(labels, s.cfg),
      prompt: classifierPrompt(text),
    })
    if (r.isAnswered && r.usage) await record($, s, s.cfg.classifier.model, r.usage, 'router', 0) // routing's own cost counts as extra spend
    if (!r.isAnswered) return { cls: undefined, sure: false }
    return readLabel(r.text, labels, s.cfg)
  } catch {
    return { cls: undefined, sure: false } // classifier failed: keep the current class
  }
}

// Is the person unhappy with the last answer? One Haiku sample reads the last request, the end of the answer and the
// new prompt; undefined when there is no answer yet, Haiku is unsure, late or failed (nothing changes then).
async function mood($: EngineInterface, s: State, next: string): Promise<Mood | undefined> {
  const msgs = ((await $.session.messages().catch(() => [])) as Array<SessionMessage>) ?? []
  const typed = (m: SessionMessage) => m.role === 'user' && m.text.trim() && !m.toolResults?.length
  const a = msgs.findLastIndex(m => m.role === 'assistant' && m.text.trim())
  const asked = a < 0 ? undefined : msgs.slice(0, a).findLast(typed)
  if (!asked) return undefined
  try {
    const r = await $.model.complete({
      model: s.cfg.classifier.model, effort: 'low', maxTokens: 40, timeoutMs: 4000,
      system: moodSystem, prompt: moodPrompt({ asked: asked.text, answer: msgs[a]!.text, next }),
    })
    if (r.isAnswered && r.usage) await record($, s, s.cfg.classifier.model, r.usage, 'router', 0)
    return r.isAnswered ? parseMood(r.text) : undefined
  } catch {
    return undefined
  }
}

// A subagent's brief: rules first (they only raise), then one Haiku sample; only a sure answer moves the agent,
// and a move below the parent needs a second sample to agree.
async function briefClass($: EngineInterface, s: State, text: string, parentModel: string): Promise<{ cls: string | null | undefined; sure: boolean; byRule?: true }> {
  const byRule = classifyByRules(text, s.cfg)
  if (byRule) return { cls: byRule, sure: true, byRule: true }
  if (text.trim().length < 12) return { cls: undefined, sure: false }
  const first = await haiku($, s, text)
  if (!needsSecondSample(first.cls, first.sure, parentModel, s.cfg)) return first
  const second = await haiku($, s, text)
  return { cls: first.cls, sure: second.sure && second.cls === first.cls }
}

// Rules always run (free); Haiku for a new task of 12+ characters (follow-ups like "ok, do it" skip it).
// The chat's first prompt asks Haiku 3 times at once: only an answer all three agree on may move the chat (firstModel).
// -> a class; null = a new task with no class (back to the default); undefined = keep the current class.
// strict (the chat runs on the router's own cheaper pick): a long prompt is read even when it opens like a follow-up
// ("now rebuild the billing engine"), and a failed classifier counts as no class, so the chat goes back to the default.
async function classify($: EngineInterface, s: State, text: string, isFirst = false, strict = false): Promise<string | null | undefined> {
  const plan = classifyPlan(text, s.hasClassified, isFirst, strict, s.cfg)
  if ('keep' in plan) return undefined
  s.hasClassified = true
  if ('rule' in plan) { s.sure = true; s.samples = []; return plan.rule }
  const r = settleAnswers(await Promise.all(Array.from({ length: plan.ask }, () => haiku($, s, text))), strict)
  s.samples = r.samples
  s.sure = r.sure
  return r.cls
}

// What the session check reads: the last 8 typed prompts and the newest todo list and plan, from the transcript.
async function sessionWindow($: EngineInterface, s: State): Promise<SessionWindow> {
  const msgs = ((await $.session.messages().catch(() => [])) as Array<SessionMessage>) ?? []
  const prompts = msgs.filter(m => m.role === 'user' && m.text.trim() && !m.toolResults?.length).map(m => m.text.trim()).slice(-8)
  let todos: string | undefined
  let plan: string | undefined
  for (const m of msgs) {
    for (const t of m.toolUses ?? []) {
      const items = t.input.todos ?? t.input.items // Claude Code's TodoWrite, the desktop app's task list
      if (TODO_TOOLS.includes(t.tool) && Array.isArray(items)) todos = (items as Array<{ content?: string; status?: string }>).map(x => `[${x.status ?? '?'}] ${x.content ?? ''}`).join('\n')
      if (t.tool === 'ExitPlanMode' && typeof t.input.plan === 'string') plan = t.input.plan
    }
  }
  return { prompts, todos, plan, turns: s.turnCount, model: (await read($, chat)).model ?? (await $.session.model()), lastClass: s.lastClass }
}

// The session check: Haiku judges the work still ahead 3 times; adviseSwitch decides; the band offers it, never acts.
// Quiet for 10 turns after an offer, and a declined trigger stays quiet until a different trigger fires.
async function sessionCheck($: EngineInterface, s: State, trigger: string) {
  if (s.cfg.mode === 'off' || s.headless || !s.routeModels || s.switching) return
  if (s.turnCount < s.quietUntil || s.declined === trigger) return
  if (s.declined && s.declined !== trigger) s.declined = null
  const w = await sessionWindow($, s)
  if (w.prompts.length < 2) return
  const ask = () => $.model.complete({ model: s.cfg.classifier.model, effort: 'low', maxTokens: 40, timeoutMs: 8000, system: sessionCheckSystem, prompt: sessionCheckPrompt(w) }).catch(() => undefined)
  const runs = await Promise.all([ask(), ask(), ask()])
  for (const r of runs) if (r?.isAnswered && r.usage) await record($, s, s.cfg.classifier.model, r.usage, 'router', 0)
  const advised = adviseSwitch(runs.map(r => (r?.isAnswered ? parseSessionCheck(r.text) : undefined)), w.model, trigger, s.cfg, s.lastClass)
  const a = advised && { ...advised, model: offerable(advised.model, await everywhere($)) }
  if (!a || family(a.model) === family(w.model) || s.unavailable.has(family(a.model))) return
  s.quietUntil = s.turnCount + 10
  if (a.action === 'down' && a.kind === 'compact' && (await everywhere($)).autoSwitch) {
    // the same work on a cheaper model: the router moves by itself only when the move pays back its cache rebuild
    // (docs/PLAN-v3.md); a new topic keeps the offer, since starting fresh is the owner's call
    const now = await $.clock.now()
    const free = trigger === 'compact' || (s.prev.at > 0 && now - s.prev.at > CACHE_LIFE_MS)
    const lives = await serial(s, () => run($, s.home, [livesQuery(s.session)])).then(r => livesOf(r, now)).catch(() => undefined)
    const m = switchMath({ from: w.model, to: a.model, cache: s.lastContext, out: typicalOut(s), age: s.mainSteps, lives, free })
    if (!m.pays) return
    // routed + from: the no-router baseline stays on the model before the move, and the move is never undone by itself
    await update($, chat, (c): ChatModel => ({ ...c, model: a.model, by: 'auto', routed: true, from: c.routed ? (c.from ?? null) : (c.model ?? w.model) }))
    $.ui.toast(free
      ? `${pretty(a.model)} for the same work from the next request (the cache was rebuilt anyway, so the move costs almost nothing)`
      : `${pretty(a.model)} for the same work from the next request (re-reading the chat costs about ${money(m.rebuild)}, paid back in about ${Math.ceil(m.breakEven)} steps)`)
    return
  }
  await update($, advice, () => ({ ...a, usd: rebuildUsd(a.model, s.lastContext) }))
}

// Framed buttons that wrap need air between lines on the desktop, where a frame fills its line (owner case 2026-11-29);
// a terminal button is one line of text, and a blank line there would read as a break (tests/uikit.ts wrapGapIssues).
const rowAir = (e: { surface?: string }) => (e.surface === 'desktop' ? { rowGap: 1 } : {})

// Our own compaction, as /compact: the engine's direct call ($.session.compact) is always refused in the desktop app
// (owner case 2026-12-23). Our session.compact hook counts it and resets the sizes; no count means Claude Code said no.
async function compactChat($: EngineInterface, s: State, instructions = 'Keep the goal, the plan, open tasks, decisions made, file paths and the next step.') {
  const before = s.compactions
  const { text } = await $.command.run({ command: 'compact', args: instructions })
  if (s.compactions === before) throw new Error(text?.trim().slice(0, 100) || 'Claude Code did not compact this chat')
}

// Keep awake: 50 minutes after each main step (a nudge's too), nudge the chat so its cache stays warm, until the away
// window ends; then compact it while warm into a handoff and stop. Off, too small, or past the hour (the machine slept):
// the compact-first offer once the cache has lapsed. Deterministic and in the background: nothing waits on it.
function arm($: EngineInterface, s: State, model: string, delay = AWAKE_PING_MS) {
  s.coldTimer?.cancel()
  // a timer that outlives its session must not throw
  s.coldTimer = $.clock.after(delay, () => { void tick($, s, model).catch(() => undefined) })
}
async function tick($: EngineInterface, s: State, model: string) {
  // a turn still open (a question or a permission waiting on you): a nudge would only queue behind it; its next step re-arms
  if (s.switching || s.cfg.mode === 'off' || s.headless || s.openTurn) return
  const now = await $.clock.now()
  // an idle stretch past the first nudge's time is a gap, whatever keep-awake then does: it teaches when people come back
  if (!s.gapStart && s.awakeSince && s.session) {
    s.gapStart = s.awakeSince
    await putGap($, { s: s.session, start: s.awakeSince, end: null })
  }
  const hours = await awakeHoursSetting($)
  const on = await mayNudge($, s.session)
  const next = awakeNext({ on, now, lastStep: s.prev.at, since: s.awakeSince, hours, cache: s.lastContext })
  if (next === 'ping') {
    const last = s.prev.at
    const stop = await awakeStop($, s, model, now, hours)
    if (s.prev.at !== last || s.openTurn || s.switching) return // the chat was used while Haiku read it: that step re-arms the timer
    if (stop) {
      s.awakeStop = stop
      // kept even with no nudge sent, so the band can say why none came (owner ask 2026-11-29)
      await update($, away, (a): Away => ({ pings: a?.pings ?? 0, usd: a?.usd ?? 0, rebuild: a?.rebuild ?? rebuildUsd(model, s.lastContext), compacted: a?.compacted ?? false, stop }))
      // unlikely back soon but likely later: a warm handoff still beats re-reading it all on return
      const fam = family(model)
      if (stop === 'unlikely') {
        const curve = returnCurve(await gapsOf($), now)
        const gain = (curve ? backAtAll(curve, now) : 0) * (rebuildUsd(fam, s.lastContext) - rebuildUsd(fam, Math.min(s.lastContext, COMPACT_KEEP)))
        if (gain > compactUsd(fam, s.lastContext) && (await awayCompact($, s))) return
      }
      // no nudges from here: a return after the hour still gets the compact-first offer, as with keep-awake off
      return armCold($, s, model, now)
    }
  }
  if (next === 'cold') return armCold($, s, model, now)
  if (next === 'ping') {
    if (!(await mayNudge($, s.session))) return armCold($, s, model, now) // switched off while the stop check was asked
    // marked here, not in our prompt hook: a plugin's own prompt need not pass through its own hooks
    s.pinging = true
    s.switchTurn = false
    await $.prompt.submit({ text: AWAKE_TEXT }).catch(() => { s.pinging = false })
    return
  }
  await awayCompact($, s)
}

// The cache lapses an hour after the last step: show the compact-first offer then.
async function armCold($: EngineInterface, s: State, model: string, now: number) {
  const left = 60 * 60_000 - (now - s.prev.at)
  if (left > 0) s.coldTimer = $.clock.after(left, () => { void coldOffer($, s, model) })
  else await coldOffer($, s, model)
}

// The window is over (or nudges stopped paying): a warm compaction (a cached read and a summary) leaves a short chat to come back to.
// The report keeps why nudging stopped, also when no nudge ran (review 2026-11-25). true: compacted.
async function awayCompact($: EngineInterface, s: State): Promise<boolean> {
  s.switching = true
  try {
    await compactChat($, s, AWAY_COMPACT)
    const stop = s.awakeStop || undefined
    await update($, away, (a): Away => ({ ...a, pings: a?.pings ?? 0, usd: a?.usd ?? 0, rebuild: a?.rebuild ?? 0, compacted: true, ...(stop ? { stop } : {}) }))
    return true
  } catch { return false /* refused: the next step re-arms the timer */ } finally { s.switching = false }
}

// Idle gaps, across sessions (the plugin's store): the open one per chat is replaced when it closes.
const gapsOf = async ($: EngineInterface) => ((await $.store.get('gaps').catch(() => undefined)) as Array<Gap> | undefined) ?? []
async function putGap($: EngineInterface, g: Gap) {
  const all = (await gapsOf($)).filter(x => !(x.s === g.s && x.end === null))
  await $.store.set('gaps', [...all, g].slice(-GAPS_KEPT))
}

// Before a nudge: stop when the work looked finished (asked once per idle stretch), or when, by how often people came
// back at these hours, the nudges ahead cost more than the rebuild they could save. Undefined: nudge.
async function awakeStop($: EngineInterface, s: State, model: string, now: number, hours: number): Promise<'done' | 'unlikely' | undefined> {
  if (s.doneChecked !== s.awakeSince) {
    s.doneChecked = s.awakeSince
    if (await isDone($, s)) return 'done'
  }
  const curve = returnCurve(await gapsOf($), now)
  if (!curve) return undefined // too few gaps yet: the fixed window
  const left = Math.floor((hours * 60 * 60_000 - AWAKE_PING_MS - (now - s.awakeSince)) / AWAKE_PING_MS) + 1
  return nudgePays(curve, now, left, writeOverRead(model)) ? undefined : 'unlikely'
}

// Is the work finished with nothing pending? One Haiku sample on the last message and the end of the last answer.
async function isDone($: EngineInterface, s: State): Promise<boolean> {
  const msgs = ((await $.session.messages().catch(() => [])) as Array<SessionMessage>) ?? []
  const a = msgs.findLastIndex(m => m.role === 'assistant' && m.text.trim())
  const asked = a < 0 ? undefined : msgs.slice(0, a).findLast(m => m.role === 'user' && m.text.trim() && !m.toolResults?.length && !isOurs(m.text))
  if (!asked) return false
  const r = await $.model.complete({ model: s.cfg.classifier.model, effort: 'low', maxTokens: 20, timeoutMs: 8000, system: doneSystem, prompt: donePrompt(asked.text, msgs[a]!.text) }).catch(() => undefined)
  if (r?.isAnswered && r.usage) await record($, s, s.cfg.classifier.model, r.usage, 'router', 0)
  return Boolean(r?.isAnswered && parseDone(r.text))
}

// The cache lapsed: offer to compact first when that pays back soon.
async function coldOffer($: EngineInterface, s: State, model: string) {
  if (s.switching) return
  const m = coldMath(model, s.lastContext)
  if (m.pays) await update($, cold, (): Cold => ({ cache: s.lastContext, resume: m.resume, extra: m.extra, perStep: m.perStep, payback: m.payback }))
}

// The band's switch buttons (owner 2026-11-28): a long chat compacts, then swaps; any other just swaps; never a /clear.
// model null: compact only (the cold offer). The engine compacts and switches models only between turns, so a press
// during one waits for its end, and a refusal the router did not see coming waits for the next end with its reason.
// how: the Settings move buttons say it themselves (now, or after a compaction, whatever the chat's length), and leave
// the model to auto (the router may move it again); the band's offers decide by length and make the pick yours.
type How = { compact: boolean; by: 'auto' }
const switchLabel = (s: State, from: string, model: string | null, how?: How) => (model === null ? 'Compact first' : `${(how ? how.compact : compactsFirst(from, model, s.lastContext, s.answered ?? 0)) ? 'Compact and switch' : 'Switch'} to ${pretty(model)}`)
async function switchChat($: EngineInterface, s: State, model: string | null, isRetry = false, how?: How) {
  const from = await $.session.model()
  const label = switchLabel(s, from, model, how)
  if (s.openTurn) return wait($, s, { model, label, ...(how ? { how } : {}) })
  s.switching = true
  try {
    if (label.startsWith('Compact')) await compactChat($, s)
    if (model === null) return void (await update($, cold, () => null))
    await update($, chat, (c): ChatModel => ({ ...c, model, by: how?.by ?? 'you', routed: true, from: c.routed ? (c.from ?? null) : (c.model ?? from) }))
    await update($, advice, () => null)
    await update($, hint, () => null)
    await syncPicker($, s)
  } catch (err) {
    const why = err instanceof Error ? err.message : String(err)
    if (isRetry) $.ui.toast(`${label} did not run: ${why}`)
    else wait($, s, { model, label, ...(how ? { how } : {}) }, why)
  } finally {
    s.switching = false
  }
}
function wait($: EngineInterface, s: State, w: NonNullable<State['waiting']>, why?: string) {
  s.waiting = w
  $.ui.toast(why ? `${w.label} is queued: it runs when Claude's next reply finishes (now: ${why})` : `${w.label} is queued: it runs when Claude's reply finishes`)
  $.ui.invalidate('ui.render')
}
// A turn ended: the queued switch runs once.
async function runWaiting($: EngineInterface, s: State) {
  const w = s.waiting
  if (!w || s.openTurn) return
  s.waiting = undefined
  $.ui.invalidate('ui.render')
  if (s.cfg.mode !== 'off') await switchChat($, s, w.model, true, w.how)
}

// The app's model picker shows what runs (owner 2026-11-28): the chat's model, set by the router or in the band, becomes
// the session's own through /model (this session only, no model call, between turns), so a pick in the picker is always
// the person's. With no model of its own, the chat goes back to the one it had before the router moved it.
async function syncPicker($: EngineInterface, s: State) {
  if (s.cfg.mode === 'off' || s.headless || s.openTurn) return
  const c = await read($, chat)
  const want = c.model ?? c.from
  if (!want || family(want) === family(await $.session.model())) return
  s.ownSwitch = family(want)
  await $.command.run({ command: 'model', args: family(want) }).catch(() => { s.ownSwitch = undefined })
}

// After a /clear the process goes on with a new chat: its ledger file, label, asks, first-prompt pick, subagent memory,
// cache guard and session-check state start over. The on/off and effort/models switches stay. A switch button that
// cleared keeps the model it is about to set.
async function clearChat($: EngineInterface, s: State) {
  Object.assign(s, {
    session: '', label: '', lastLedgerTurn: '', stickyAsk: undefined, ask: undefined, seenPrompt: false, hasClassified: false,
    hadClass: false, lastClass: null, lastHintModel: null, switchTurn: false, sure: false, samples: [], turnCount: 0, quietUntil: 0, declined: null, unhappy: 0,
    prev: NO_PREV, lastContext: 0, mainSteps: 0, mainOut: 0, rerouted: 0, lastRerouted: '', lastSwitch: '', lastEffortSwitch: '', lastQuick: '', promptText: '', turnRows: [], lastRows: [], lastStay: -1,
    waiting: undefined, answered: 0, effortMine: false, adjust: 0, autoTarget: '', adjustRow: undefined, modelAim: undefined,
    modelRow: undefined, effortBreaks: [], effortPausedUntil: 0,
  })
  for (const m of [s.briefs, s.asideAgents, s.agentEffort, s.agentType, s.agentAsked, s.agentSpend, s.briefRun, s.wastedRuns]) m.clear()
  s.savedAgents = NO_AGENTS // the old chat's memory stays in the store, for a resume of it
  s.coldTimer?.cancel()
  s.awakeSince = 0
  s.pinging = false
  s.gapStart = 0
  s.awakeStop = ''
  await forgetPrefs($)
  s.seg = { ctx: 0, steps: 0 }
  await update($, cold, () => null)
  await update($, away, () => null)
  if (!s.switching) await update($, chat, (c): ChatModel => ({ ...c, model: null, by: null, effort: null }))
  await update($, advice, () => null)
  await update($, hint, () => null)
  await update($, tally, () => EMPTY_TALLY)
  await update($, log, (): Array<TurnLog> => [])
  await update($, mix, (): Mix => ({}))
  await update($, switches, (): Array<Switch> => [])
  await update($, view, (v): RouterView => ({ ...v, lastClass: null, rerouted: 0, routedAgents: 0 }))
}

// Settings: the person picks this chat's model (no auto moves for the chat then), or Auto gives it back to the router.
async function pickModel($: EngineInterface, s: State, v: string) {
  if (v === 'auto') { await update($, chat, (c): ChatModel => ({ ...c, model: null, by: null, routed: false })); return syncPicker($, s) }
  const from = await $.session.model()
  await update($, chat, (c): ChatModel => ({ ...c, model: v, by: 'you', routed: false, from: c.from ?? from }))
  await update($, advice, () => null)
  await update($, hint, () => null)
  const isNew = (await $.session.usage().catch(() => undefined))?.context.tokens === undefined
  if (!isNew) $.ui.toast(`${pretty(v)} from the next request; it reads this chat once without cache`)
  await syncPicker($, s)
}

// "Not now": the same trigger stays quiet until a different one fires.
// The band's effort arrows (owner ask 2026-11-28): a step under or over the router's pick for this task, from the next
// request (an effort change keeps the cache); auto stays on, and a new task starts on auto again. With Training on, this
// prompt's row says the router's effort was wrong and which way, for the classifier to learn from.
async function adjustEffort($: EngineInterface, s: State, dir: 1 | -1) {
  if (effortLock(s, '_', await chatModel($))) return // the band draws the arrows off with the reason; a press can't change it now
  const pick = s.autoTarget
  if (!pick) return pinEffort($, s, dir)
  const range = await effortRange($)
  const now = shiftEffort(pick, s.adjust ?? 0, range)
  if (shiftEffort(pick, (s.adjust ?? 0) + dir, range) === now) return void $.ui.toast(`Effort is already ${now}`)
  s.adjust = (s.adjust ?? 0) + dir
  const to = shiftEffort(pick, s.adjust, range)
  $.ui.toast(`Effort ${to} for this task`)
  $.ui.invalidate('ui.render')
  if (s.headless || !(await everywhere($)).labels) return
  const why = s.adjust === 0 ? 'right' : s.adjust < 0 ? 'lower' : 'higher'
  const at = await stamp($, s)
  if (s.adjustRow?.turn !== s.turnCount) {
    const model = family([...(await read($, log))].reverse().find(x => x.who === 'main')?.model ?? s.cfg.main.model)
    s.adjustRow = { id: `${s.session}:${at.now}:adjust`, turn: s.turnCount }
    later($, s, [switchRow(at.day, s.session, { id: s.adjustRow.id, at: at.now, who: 'main', kind: 'adjust', fromModel: model, fromEffort: pick, toModel: model, toEffort: to, cls: s.lastClass ?? 'default', why, undoUsd: 0, label: null }, s.promptText || null)])
  }
  later($, s, [adjustRow(s.adjustRow.id, to, why, at.now)])
}
// The effort the band shows when the router does not set it: this chat's own pick, else the app picker's.
const ownEffort = (s: State, c: ChatModel) => c.effort ?? s.askedEffort ?? ''
// The router does not set the effort (auto effort off, or an effort of yours): an arrow sets this chat's effort a step
// from the one running.
async function pinEffort($: EngineInterface, s: State, dir: 1 | -1) {
  const now = ownEffort(s, await read($, chat))
  if (!now) return
  const to = shiftEffort(now, dir, await effortRange($))
  if (to === now) return void $.ui.toast(`Effort is already ${now}`)
  await setChatEffort($, s, to)
  $.ui.toast(`Effort ${to} for this chat`)
}
// Why both effort arrows are off now, '' when they work (owner ask 2026-12-10: a control that can't act stays in place,
// grey, and says why on hover). Paused: a change now would rewrite the cache, which the pause exists to avoid.
function effortLock(s: State, shown: string, model: string): string {
  if (!shown) return 'No effort yet: it shows after the first answer'
  if (s.ask?.effort) return 'Set by your prompt'
  if (heldEffort(s, model)) return `Held ${(s.effortPausedUntil ?? 0) - s.mainSteps} more steps: a change now rewrites the cache (${money(rebuildUsd(s.prev.model || s.cfg.main.model, s.lastContext))})`
  return ''
}

// The chat's model now: its own pick, else the session's.
const chatModel = async ($: EngineInterface) => family((await read($, chat)).model ?? (await $.session.model()))
// One family step from a model (Haiku, Sonnet, Opus, Fable); undefined past either end. A click may reach Fable: it is
// the person's own choice, never the router's.
const nextFamily = (from: string, dir: 1 | -1): string | undefined => FAMILIES[FAMILIES.indexOf(family(from)) + dir]
const endToast = ($: EngineInterface, cur: string, dir: 1 | -1) => $.ui.toast(`${pretty(cur)} is already the ${dir < 0 ? 'lowest' : 'highest'} model`)

// The band's model arrows (owner ask 2026-12-10): each press aims one family further from the chat's model; nothing
// switches until the offer row's button, which says what the re-read costs (a model switch re-reads the chat).
async function aimModel($: EngineInterface, s: State, dir: 1 | -1) {
  const cur = await chatModel($)
  const from = s.modelAim ?? cur
  const to = nextFamily(from, dir)
  if (!to) return void endToast($, from, dir)
  s.modelAim = to === cur ? undefined : to
  $.ui.invalidate('ui.render')
}

// Settings > This chat > Move (owner ask 2026-11-28) and the band's model arrows: the chat to another model, now or after
// a compaction, queued while Claude answers; the model stays on auto. With Training on, the prompt's row says the
// router's model was wrong and which way.
async function moveModel($: EngineInterface, s: State, to: string, compact: boolean) {
  const cur = await chatModel($)
  s.modelAim = undefined
  if (!s.headless && (await everywhere($)).labels) {
    const at = await stamp($, s)
    if (s.modelRow?.turn !== s.turnCount) {
      const effort = s.autoTarget ? shiftEffort(s.autoTarget, s.adjust ?? 0, await effortRange($)) : ''
      s.modelRow = { id: `${s.session}:${at.now}:move`, turn: s.turnCount, from: cur }
      later($, s, [switchRow(at.day, s.session, { id: s.modelRow.id, at: at.now, who: 'main', kind: 'adjust', fromModel: cur, fromEffort: effort, toModel: to, toEffort: effort, cls: s.lastClass ?? 'default', why: 'model', undoUsd: 0, label: null }, s.promptText || null)])
    }
    const why = to === s.modelRow.from ? 'right' : FAMILIES.indexOf(to) < FAMILIES.indexOf(s.modelRow.from) ? 'lower' : 'higher'
    later($, s, [adjustModelRow(s.modelRow.id, to, why, at.now)])
  }
  await switchChat($, s, to, false, { compact, by: 'auto' })
}

async function decline($: EngineInterface, s: State) {
  s.declined = (await read($, advice))?.trigger ?? null
  await update($, advice, () => null)
}

// The model a tip or offer names: with Fable tips off (Settings), Opus is the top.
const offerable = (model: string, feats: Features) => (family(model) === 'fable' && !feats.fable ? 'opus' : model)

async function suggest($: EngineInterface, s: State, cls: string) {
  const isFirst = !s.hadClass
  s.hadClass = true
  const feats = await everywhere($)
  const prevRank = s.lastClass ? rank(offerable(s.cfg.classes[s.lastClass]?.model ?? s.cfg.main.model, feats)) : null
  s.lastClass = cls
  const tier = s.cfg.classes[cls]
  if (!tier) return
  const best = offerable(tier.model, feats)
  if (AUTO.includes(cls) && s.sure) { await update($, hint, () => null); return } // the turn itself moves to that model: no tip
  const current = (await read($, chat)).model ?? (await $.session.model()) // the chat's own pick, when it has one
  const isShift = prevRank !== null && prevRank !== rank(best)
  if (family(best) === family(current) || s.unavailable.has(family(best))) {
    await update($, hint, () => null)
  } else if ((isFirst || isShift) && rank(best) > rank(current) && s.lastHintModel !== best) {
    // upgrades only: one prompt's class can't judge a whole session, so it never proposes a cheaper model for the chat (owner, 2026-11-18)
    s.lastHintModel = best
    const h: Hint = { cls, model: best, why: tier.why ?? '', current: family(current), usd: rebuildUsd(best, s.lastContext) }
    await update($, hint, () => h)
    await update($, isHidden, () => false)
  }
}

// Unhappy four times in one task: the tip offers the next model up. Opus and Fable stay, so Fable is never offered on its own.
async function unhappyTip($: EngineInterface, s: State) {
  const current = (await read($, chat)).model ?? (await $.session.model())
  const up = stepUp(current)
  if (family(up) === family(current)) return
  s.lastHintModel = up
  await update($, hint, (): Hint => ({ cls: 'this task', model: up, why: 'four answers missed', current: family(current), usd: rebuildUsd(up, s.lastContext) }))
  await update($, isHidden, () => false)
}

async function status($: EngineInterface, s: State): Promise<string> {
  const v = await read($, view)
  const t = await read($, tally)
  return [
    `Router ${v.isOn ? 'on' : 'off'} · project ${s.project} · auto effort ${v.autoEffort ? 'on' : 'off'}`,
    `Routing: ${s.sources} · ${Object.keys(s.cfg.classes).length} classes · main ${s.cfg.main.model}/${s.cfg.main.effort}`,
    `Last class: ${v.lastClass ?? '-'} · last effort: ${v.lastEffort ?? '-'} (picker ${s.baseEffort || '-'}) · turns re-routed: ${s.rerouted} · agents routed: ${v.routedAgents}`,
    `This session (API-equivalent): spent ${money(t.actualUsd)}, about ${money(t.baselineUsd)} with no router → ${netWords(t)} (${money(savedUsd(t))} saved, ${money(t.extraUsd)} extra)`,
    `Cache: ${Math.round(s.lastContext / 1000)}K tokens. Switching model re-reads it once: ${FAMILIES.map(m => `${pretty(m)} ${money(rebuildUsd(m, s.lastContext))}`).join(', ')}`,
  ].join('\n')
}

// A person is here once a surface draws the session (the REPL, or the desktop app attaching later): route,
// and bring back the widget if they kept it open last time. The band above the prompt needs nothing.
async function seat($: EngineInterface, s: State) {
  if (s.headless && (await $.session.surfaces()).length > 0) s.headless = false
  if (s.headless) return
  await resumeAwake($, s)
  if (s.paneOpened) return
  s.paneOpened = true
  if ((await $.store.get('widget')) === true) await showWidget($, true)
}

// A compaction leaves the kept last step stale (its size and time): a restart must not offer to compact it again.
const forgetLast = ($: EngineInterface, s: State) => (s.headless ? undefined : keepPrefs($, s.session, { last: undefined }))
// This chat's own keep awake, and an Everywhere switch flipped here: the timer follows at once.
async function setChatAwake($: EngineInterface, s: State, isOn: boolean | null) {
  await setOwnAwake($, s.session, isOn)
  await rearmAwake($, s)
}
async function setEverywhereHere($: EngineInterface, s: State, k: keyof Features, on: boolean) {
  if (await setEverywhere($, s.session, k, on)) await rearmAwake($, s)
}

// Run from seat(): once a surface is there (the desktop starts with none) and after the settings are loaded.
async function resumeAwake($: EngineInterface, s: State) {
  const p = await savedPrefs($, s.session)
  // A restart or a plugin reload starts this module over: without its last step the chat had no nudges and no Stop
  // nudges button until you typed in it again (owner case 2026-11-29). Warm: nudge on time; past the hour: the offer.
  const l = p.last
  if (l && !s.prev.at) { // a chat already stepping in this copy (another app attaching) keeps its own time
    s.prev = { ...NO_PREV, at: l.at, model: family(l.model) }
    s.lastContext = l.ctx
    s.awakeSince = l.since
    await armFromLastStep($, s)
  }
}
// Keep-awake's timer from the main chat's last step: warm, the nudge on time (at once when it is overdue); past the
// hour, the compact-first offer.
async function armFromLastStep($: EngineInterface, s: State) {
  const now = await $.clock.now()
  if (now - s.prev.at < CACHE_LIFE_MS) arm($, s, s.prev.model, Math.max(0, s.prev.at + AWAKE_PING_MS - now))
  else await armCold($, s, s.prev.model, now)
}
// A keep-awake switch flipped (this chat, Everywhere, or Everywhere from another session): the timer follows at once,
// not at the next message (owner case 2026-12-09). An open turn's end arms it anyway.
async function rearmAwake($: EngineInterface, s: State) {
  const hasStep = s.prev.at > 0
  if (!hasStep || s.openTurn || s.headless || s.cfg.mode === 'off') return
  s.awakeStop = '' // a switch pressed on purpose starts the stretch's checks over
  await armFromLastStep($, s)
}

// The band's buttons open the Router panel on a tab: a pane of its own, so nothing grows above the prompt.
async function openPanel($: EngineInterface, tab: Tab) {
  await update($, panel, () => tab)
  // a terminal needs `focus` for its keys. The desktop app scrolls a pane opened with it back to the button last pressed
  // on every redraw (app 19.56994; owner case 2026-12-29)
  const isTerminal = (await $.session.surfaces()).includes('terminal')
  await $.ui.open({ id: PANEL, title: 'Router', ...(isTerminal ? { focus: true } : {}), closeOnEscape: true, rows: 30, columns: 72 })
}

// The widget is the pane in its small form: the person drags it into the session rail; no call can.
async function showWidget($: EngineInterface, isShown: boolean) {
  await $.store.set('widget', isShown)
  await update($, isWidgetOpen, () => isShown)
  if (isShown) void $.ui.open({ id: PANE, title: 'Router', placement: 'widget' })
  else await $.ui.close({ id: PANE }).catch(() => undefined)
}

// This chat's growth per main step since its last compaction or clear; unknown until a few steps have run.
const chatGrowth = (s: State) => (s.seg.ctx && s.mainSteps - s.seg.steps >= 3 ? (s.lastContext - s.seg.ctx) / (s.mainSteps - s.seg.steps) : undefined)

// The chat passed its own auto-compact point: compact between turns (the engine refuses while one runs).
async function autoCompact($: EngineInterface, s: State) {
  const at = await compactAtSetting($)
  if (!at || s.lastContext <= at || s.switching) return
  const was = s.lastContext
  s.switching = true
  try {
    await compactChat($, s)
    $.ui.toast(`Compacted this chat at ${Math.round(was / 1000)}K (your point: ${at / 1000}K)`)
  } catch { /* refused: the next turn's end tries again */ } finally { s.switching = false }
}

// Claude Code's compaction window for this model, in every chat: 'auto' (it picks) or a size. Its own /autocompact keeps it
// per model, where the older top-level autoCompactWindow in settings.json no longer reaches (owner case 2026-12-22).
// A refusal may come back as plain text, so what counts is the window it reports after. It runs apart from the press,
// since a command waits for the turn's end and the panel would not redraw meanwhile. `point`: this chat's own, dropped
// once Claude Code compacts there itself.
function askEngineWindow($: EngineInterface, s: State, to: number | 'auto', point?: number) {
  if (s.windowAsk === to) return
  s.windowAsk = to
  $.clock.after(0, async () => {
    const now = async () => (await $.session.usage({ breakdown: 'summary' }).catch(() => undefined))?.context.breakdown
    const ask = () => $.command.run({ command: 'autocompact', args: String(to) }).then(r => r.text ?? '', () => '')
    const isTaken = async () => {
      const bd = await now()
      return !!bd && (to === 'auto' ? bd.autocompactSource !== 'settings' : bd.autocompactSource === 'settings' && bd.rawMaxTokens === to)
    }
    const isEnv = (await now())?.autocompactSource === 'env'
    let said = isEnv ? '' : await ask()
    if (s.windowAsk !== to) return // a later press took over
    let isSet = !isEnv && await isTaken()
    const isOverridden = !isEnv && !isSet && await projectWindow($) && await overrideProjectWindow($, s, to)
    if (s.windowAsk !== to) return
    if (isOverridden) {
      said = await ask() // Claude Code works its window out again only on the command
      isSet = await isTaken()
      if (s.windowAsk !== to) return
      if (isSet) $.ui.toast('router: this project sets its own window, so your pick is saved for you alone in its .claude/settings.local.json')
    }
    s.windowAsk = undefined
    if (isEnv) $.ui.toast('router: CLAUDE_CODE_AUTO_COMPACT_WINDOW sets this window. Remove that variable to change it here')
    else if (!isSet) $.ui.toast(`router: Claude Code did not take it. ${said.slice(0, 100) || `Type /autocompact ${to}, or update Claude Code`}`)
    else if (point && await compactAtSetting($) === point) await setOwnCompactAt($, s.session, null)
    $.ui.invalidate('ui.render')
  })
}

// Whether the project's own settings files hold a window for this model. They win over the person's, where /autocompact
// saves, so it alone changes nothing there (owner case 2026-12-24).
async function projectWindow($: EngineInterface): Promise<boolean> {
  const model = await $.session.model()
  for (const source of ['local', 'project'] as const) if (windowIn(await $.settings.read({ source }).catch(() => undefined), model) !== undefined) return true
  return false
}

// Saves the window where it wins over the project's: per model in settings.local.json, the person's own file there (a
// top-level "auto" in it does not win). True once Claude Code has read it, about 3 s later (2.1.355).
async function overrideProjectWindow($: EngineInterface, s: State, to: number | 'auto'): Promise<boolean> {
  const path = `${s.root}/.claude/settings.local.json`
  const model = await $.session.model()
  try {
    await $.fs.write(path, withWindow((await $.fs.exists(path)) ? String(await $.fs.read(path)) : undefined, model, to))
  } catch { return false }
  for (let i = 0; i < 20; i++) {
    if (windowIn(await $.settings.read({ source: 'local' }).catch(() => undefined), model) === to) return true
    await $.clock.sleep(500)
  }
  return false
}

// Training data (Settings > Training, off by default): one row per switch the router makes, or per main turn it kept as
// it was (stay; not in the Switches list), with the masked prompt for main-chat rows (owner-approved exception to rule 5;
// a subagent's brief is the model's text and is never stored).
async function logSwitch($: EngineInterface, s: State, w: Omit<Switch, 'id' | 'at' | 'label'>) {
  if (s.headless || !(await everywhere($)).labels) return // claude -p (evals, scripts) is not your work
  const { day, now } = await stamp($, s)
  const sw: Switch = { ...w, id: `${s.session}:${now}:${Math.random().toString(36).slice(2, 8)}`, at: now, label: null }
  if (w.kind !== 'stay') await update($, switches, (xs): Array<Switch> => [...xs, sw].slice(-SWITCHES_SHOWN))
  const main = w.who === 'main'
  if (main) s.turnRows.push(sw.id)
  later($, s, [switchRow(day, s.session, sw, main ? s.promptText || null : null)])
}
// A short thanks or "good", in English or Russian, labels what the router did last turn 👍 (no model call)
const HAPPY = /^\s*(good|great|perfect|nice|thanks?|thank you|thx|works|awesome|excellent|well done|отлично|спасибо|супер|класс|круто|работает|хорошо|идеально)(?=$|[\s,.!)])/iu

// 👍 keeps the switch. 👎 also goes back where something is left to go back to: a model pick as Undo does, an effort
// pinned back as in Settings, each only while the chat is still on the router's choice (a pick of yours since stays).
// A quick turn or a subagent run is over already: the label is all a press records.
// shortcut: the list lives in this process only, so after a restart or resume earlier rows can't be rated here (their
// rows stay in router.db); keep it in the session's agent memory if that matters
async function rateSwitch($: EngineInterface, s: State, id: string, label: 'good' | 'bad') {
  const w = (await read($, switches)).find(x => x.id === id)
  if (!w || w.label) return
  await update($, switches, (xs): Array<Switch> => xs.map(x => (x.id === id ? { ...x, label } : x)))
  later($, s, [labelRow(id, label, await $.clock.now())])
  if (label === 'good') return
  const c = await read($, chat)
  if (w.kind === 'pick' && c.model && family(c.model) === w.toModel && (c.by !== 'you' || c.routed)) {
    const usd = rebuildUsd(w.fromModel, s.lastContext)
    if (usd > WARN_UNDO_USD) $.ui.toast(`Back to ${pretty(w.fromModel)}; the next request re-reads this chat once, about ${money(usd)}`)
    await update($, chat, (x): ChatModel => ({ ...x, model: null, by: 'you', routed: false }))
  }
  if (w.kind === 'effort' && w.fromEffort && !c.effort) await setChatEffort($, s, w.fromEffort)
}

// Turns routing on or off in the global or the project routing.json, keeping the rest of the file as written.
// Another session's Settings may have switched routing on or off in a routing.json: follow it here too.
// Read at most every 10 s (each prompt and band draw asks); only a changed mode reloads the rules.
async function followScope($: EngineInterface, s: State) {
  const now = await $.clock.now()
  if (now - s.scopeAt < 10_000 || !s.home) return
  s.scopeAt = now
  if (await followEverywhere($)) await rearmAwake($, s)
  const modeOf = async (path: string) => {
    try { return (await $.fs.exists(path)) ? (JSON.parse(String(await $.fs.read(path))) as { mode?: unknown }).mode ?? null : null } catch { return undefined } // a half-written file: look again later
  }
  const m = await read($, modes)
  const g = await modeOf(`${s.home}/.claude/routing.json`)
  const p = m.isProject ? await modeOf(`${s.root}/.claude/routing.json`) : null
  if (g === undefined || p === undefined || (g === m.global && p === m.project)) return
  s.defs.clear()
  await load($, s)
}

async function setScope($: EngineInterface, s: State, scope: 'global' | 'project', mode: 'on' | 'off') {
  const path = scope === 'global' ? `${s.home}/.claude/routing.json` : `${s.root}/.claude/routing.json`
  try {
    const old = (await $.fs.exists(path)) ? String(await $.fs.read(path)) : undefined
    await $.fs.write(path, withMode(old, mode))
  } catch {
    $.ui.toast(`Could not update ${path} (is it valid JSON?)`)
    return
  }
  // switched from this chat: it should follow the switch just made, not its own older choice
  s.chatMode = null
  await keepPrefs($, s.session, { mode: null })
  s.defs.clear()
  await load($, s)
}

// Edit rules: routing.json holds only your overrides, so an empty one gets a note on how it works, and the built-in
// rules are written beside it to read (never copied into routing.json: a copy there would pin today's defaults).
const RULES_NOTE = (ref: string) => `${JSON.stringify({ $help: `Your overrides of the router's rules. Anything here wins over the built-in rule of the same name; leave a key out to keep the built-in one, which updates with the plugin. The built-in rules are in ${ref} (rewritten each time you press Edit rules, so edit here, not there). Examples: "main": { "model": "opus", "effort": "high" }, "classes": { "docs": { "model": "sonnet" } }. Run /route reload after saving.` }, null, 2)}\n`
async function editRules($: EngineInterface, s: State) {
  const path = `${s.home}/.claude/routing.json`
  const ref = `${s.home}/.claude/router/builtin-rules.json`
  await $.fs.write(ref, `${JSON.stringify(BUILTIN, null, 2)}\n`)
  const old = (await $.fs.exists(path)) ? String(await $.fs.read(path)).trim() : ''
  if (!old || old === '{}') await $.fs.write(path, RULES_NOTE(ref))
  await openFile($, path)
}

async function openFile($: EngineInterface, file: string) {
  const windows = (await $.env.get('OS')) === 'Windows_NT'
  const mac = !windows && (await $.process.run(['uname'])).stdout.trim() === 'Darwin'
  // explorer, not `cmd /c start`: cmd would read & ^ | in a user's path as commands
  await $.process.run(windows ? ['explorer', file.replace(/\//g, '\\')] : [mac ? 'open' : 'xdg-open', file])
}

// Builds the Board fresh from every project's tally and opens it in the browser.
async function openBoard($: EngineInterface, s: State) {
  await flush($, s)
  const buckets = bucketsOf(await serial(s, () => run($, s.home, BOARD)))
  const file = `${s.home}/.claude/router/board.html`
  const now = await $.clock.now()
  const since = s.totals.since ?? now
  const priceNote = ((await $.store.get('prices')) as PriceCheck | undefined)?.note
  await $.fs.write(file, boardHtml(buckets, await read($, log), s.session, pretty(s.cfg.main.model), new Date(now).toLocaleString(), dayOf(since), await read($, tools), priceNote))
  await openFile($, file)
}

// Everything the band, the widget and the Stats card show.
async function facts($: EngineInterface, s: State) {
  const v = await read($, view)
  const turns = await read($, log)
  const chat = await read($, tally)
  const proj = s.totals.proj
  const m = await read($, modes)
  const main = [...turns].reverse().find(x => x.who === 'main')
  const where = m.project === 'off' ? 'in this project' : m.global === 'off' && m.project !== 'on' ? 'everywhere' : 'in this chat'
  const now = main ? `${pretty(main.model)} ${main.effort || ''}${main.asked ? ' (you asked)' : main.auto ? ' (auto)' : ''}`.trim() : `${pretty(s.cfg.main.model)} ${s.cfg.main.effort}`
  const since = new Date(s.totals.since ?? (await $.clock.now())).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })
  const chatMode: ChatMode = !v.isOn ? 'off' : !v.autoEffort ? 'models' : v.routeModels ? 'both' : 'effort'
  const cost = (await $.session.usage().catch(() => undefined))?.cost?.usd // the app's own total, /cost's, every request included
  const spend = await read($, mix)
  const all = Object.values(spend).reduce((a: Cache | undefined, x) => addCache(a, x.cache), undefined) // this chat, main and subagents
  // nothing read from the cache yet (a first reply only writes it): "hit 0%" would read as broken, so it is not known yet
  const hit = all?.read ? hitPct(all) : undefined
  const sheet = cacheSheet(main?.model ?? s.cfg.main.model, s.lastContext)
  const feats = await everywhere($)
  const range = await effortRange($)
  const hours = await awakeHoursSetting($)
  const awake = await awakeSetting($)
  const at = await $.clock.now()
  const fmt = await fmtOf($)
  const planNow = await read($, plan)
  const unitsNow = await unitsSetting($)
  return { v, turns, chat, proj, m, main, where, now, since, chatMode, cost, spend, hit, sheet, feats, range, chatAwake: awake.isOn, chatOwn: awake.own, hours, at, fmt, plan: planNow, units: unitsNow }
}

function cells(s: State, f: Awaited<ReturnType<typeof facts>>): Array<Cell> {
  const picked = f.main?.picker && f.main.picker !== f.main.effort ? `you picked ${f.main.picker}` : `task: ${f.main?.cls ?? 'none yet'}`
  const swatch = f.v.isOn ? (f.main ? `${f.main.model}:${f.main.effort}` : `${s.cfg.main.model}:${s.cfg.main.effort}`) : undefined
  return [
    { label: 'This chat', value: netWords(f.chat, f.fmt), isExtra: isExtra(f.chat), sub: `${f.fmt(savedUsd(f.chat))} saved, ${f.fmt(f.chat.extraUsd)} extra` },
    { label: 'This project', value: netWords(f.proj, f.fmt), isExtra: isExtra(f.proj), sub: `${netPct(f.proj)}% ${isExtra(f.proj) ? 'more' : 'less'} since ${f.since}` },
    { label: 'Now', value: f.v.isOn ? f.now : 'Off', swatch, sub: !f.v.isOn ? `off ${f.where}` : f.chatMode === 'effort' ? 'effort only' : f.chatMode === 'models' ? 'models only' : picked },
    { label: 'Spent this chat', value: money(f.cost ?? f.chat.actualUsd), sub: f.hit === undefined ? 'cache hit not known yet' : `cache hit ${f.hit}%` },
    { label: 'Cache', value: s.lastContext >= 1000 ? `${Math.round(s.lastContext / 1000)}K tokens` : 'empty', sub: s.lastContext >= 1000 ? `${cacheClock(s.prev.at, f.at)} · rebuild ${money(f.sheet.reset)}` : 'nothing to rebuild yet' },
    { label: 'Where it went', ...whyWords(f.chat.by) },
    awakeCell(s, f),
    ...(f.plan?.week || f.plan?.five ? [planCell(f.plan)] : []),
  ]
}

// The plan's own usage, as Claude Code reports it (no conversion), and the learned dollars per weekly point.
function planCell(p: Plan): Cell {
  const reset = p.week?.resetsAt ? new Date(p.week.resetsAt).toLocaleString(undefined, { weekday: 'short', hour: '2-digit', minute: '2-digit' }) : ''
  const sub = [p.five ? `5h ${p.five.pct}%` : '', p.rate ? `1% ≈ ${money(p.rate)}` : reset ? `resets ${reset}` : ''].filter(Boolean).join(' · ')
  return { label: 'Plan', value: p.week ? `week ${p.week.pct}%` : `5h ${p.five!.pct}%`, sub: sub || 'as Claude Code reports it' }
}

// Keep awake's cell: what it saved this chat, when the next nudge goes and what the nudges cost.
function awakeCell(s: State, f: Awaited<ReturnType<typeof facts>>): Cell {
  const a = f.chat.by?.awake
  const on = f.chatAwake
  const next = on && !s.awakeStop && s.lastContext >= AWAKE_MIN && !s.openTurn ? minutesLeft(s.prev.at, f.at, AWAKE_PING_MS / 60_000) : undefined
  const sub = [
    s.awakeStop === 'done' ? 'stopped: work done' : s.awakeStop === 'unlikely' ? 'stopped: unlikely back' // short: the cell cuts at about 29 characters
      : next ? `nudge in ${next} min` : on && s.lastContext < AWAKE_MIN ? 'starts at 20K tokens' : on ? '' : f.chatOwn === false ? 'off for this chat' : 'off everywhere',
    a && a.extra >= 0.005 ? `cost ${money(a.extra)}` : '', // short: the 4-column card cuts this note at about 29 characters
  ].filter(Boolean).join(' · ')
  return { label: 'Keep awake', value: a && a.saved >= 0.005 ? `saved ${money(a.saved)}` : on ? 'On' : 'Off', sub: sub || 'no nudges yet' }
}

// The cache sheet in one line: what a model switch, a reset and compacting would cost right now.
const sheetLine = (s: State, f: Awaited<ReturnType<typeof facts>>) => s.lastContext < 1000
  ? ''
  : `Switching model writes the chat once on the new one: ${f.sheet.switches.map(x => `${pretty(x.model)} ${money(x.usd)}`).join(', ')}. Compacting: ${about(f.sheet.compact)}. Keeping it warm while you are away: ${about(f.sheet.ping)} a nudge, one every 50 minutes. After an hour idle the cache is gone anyway, so switching then costs only the difference.`

// The note at the end of the Stats card's model band header.
const reroutedNote = (v: RouterView) => `${v.rerouted} ${v.rerouted === 1 ? 'turn' : 'turns'}, ${v.routedAgents} ${v.routedAgents === 1 ? 'agent' : 'agents'} re-routed`

// Shared by /route and the dashboard's buttons.
async function setMode($: EngineInterface, s: State, isOn: boolean) {
  s.cfg = { ...s.cfg, mode: isOn ? 'on' : 'off' }
  await update($, view, (v): RouterView => ({ ...v, isOn }))
  // off is off: no queued switch runs, and the status line no longer tells what the router did (owner case 2026-11-28)
  if (!isOn) { s.waiting = undefined; await $.ui.status(undefined) }
}

async function setAutoEffort($: EngineInterface, s: State, isOn: boolean) {
  s.cfg = { ...s.cfg, autoEffort: isOn }
  await update($, view, (v): RouterView => ({ ...v, autoEffort: isOn }))
}

async function setRouteModels($: EngineInterface, s: State, isOn: boolean) {
  s.routeModels = isOn
  if (!isOn) await update($, hint, () => null)
  await update($, view, (v): RouterView => ({ ...v, routeModels: isOn }))
}

// This chat's routing: off, effort only, models only, or both. Kept in the store, so a restart that resumes the chat
// and a routing.json reload (load, after another session's switch) both put it back.
async function applyChat($: EngineInterface, s: State, mode: ChatMode) {
  const m = modeSwitches(mode)
  await setMode($, s, m.isOn)
  if (!m.isOn) return
  await setAutoEffort($, s, m.autoEffort)
  await setRouteModels($, s, m.routeModels)
}
async function setChat($: EngineInterface, s: State, mode: ChatMode) {
  s.chatMode = mode
  await keepPrefs($, s.session, { mode })
  await applyChat($, s, mode)
}

// This chat's own effort pick (null: auto), kept with its model on the chat atom and saved with its prefs.
async function setChatEffort($: EngineInterface, s: State, effort: string | null) {
  await update($, chat, (c): ChatModel => ({ ...c, effort }))
  await keepPrefs($, s.session, { effort })
}

// A resumed chat comes back as it was left: its settings (chat-settings), effort pick, growth and routing mode.
async function restoreChat($: EngineInterface, s: State) {
  const p = await restorePrefs($, s.session)
  if (typeof p.effort === 'string') await update($, chat, (c): ChatModel => ({ ...c, effort: p.effort ?? null }))
  if (typeof p.growth === 'number') s.keptGrowth = p.growth
  if (p.mode) { s.chatMode = p.mode; await applyChat($, s, p.mode) }
}

// Only two steps on the same model, with no compaction or /clear between them (both reset prev), say anything about effort.
// The cache also breaks now and then with no effort change (about 1 request in 200 in the owner's transcripts, 2026-12-10;
// effort changes kept it 336 times of 341). Auto effort stays on almost always (owner, 2026-12-10): 2 breaks in the last
// 3 changes only pause it in this chat for EFFORT_PAUSE_STEPS main steps, and it comes back by itself. Nothing global is
// written: a stored "off" could never clear, since with auto effort off the router makes no change to learn from.
const BREAKS_PAUSE = 2
const EFFORT_PAUSE_STEPS = 20
const isEffortPaused = (s: State) => s.mainSteps < (s.effortPausedUntil ?? 0)
// The effort the pause holds for a main step on this model: the one that last ran, while auto effort is on and the cache
// it protects is on the same model (a model switch rewrites it anyway); undefined when nothing is held (review 2026-12-11)
const heldEffort = (s: State, model: string) =>
  s.cfg.mode !== 'off' && s.cfg.autoEffort && isEffortPaused(s) && s.prev.effort && s.prev.model === family(model) ? s.prev.effort : undefined
async function guardCache($: EngineInterface, s: State, sent: string, read0: number, written: number, now: number, model: string) {
  if (s.prev.effort && s.prev.model === family(model) && sent !== s.prev.effort) {
    const broke = isCacheBreak(s.prev.read, read0, now - s.prev.at)
    s.effortBreaks = [...(s.effortBreaks ?? []), broke].slice(-3)
    if (broke && s.effortBreaks.filter(Boolean).length >= BREAKS_PAUSE) {
      s.effortPausedUntil = s.mainSteps + EFFORT_PAUSE_STEPS
      s.effortBreaks = [] // the pause starts the count over
      s.autoTarget = '' // during the pause the effort that last ran is held, and the arrows are off
      $.ui.toast(`Effort changes broke the prompt cache twice; the effort holds in this chat for ${EFFORT_PAUSE_STEPS} steps`)
    }
  }
  s.prev = { effort: sent, read: read0 + written, at: now, model: family(model) } // the cache after this step: a break right after a break still shows
  await update($, view, (v): RouterView => ({ ...v, lastEffort: sent || null }))
}

const where = async ($: EngineInterface, s: State) => (s.v ??= await env($))

async function refreshTools($: EngineInterface, s: State, force = false) {
  const v = await where($, s)
  const t = await (force ? checkVersions($, v) : versions($, v)).catch(() => null)
  await update($, tools, () => t)
  const p = await checkPrices($, prices(), force).catch(() => undefined)
  if (p) setPrices(p.table)
  if (p?.note && Date.now() - p.at < 60_000) $.ui.toast(`${p.note}`)
}

// The Settings buttons and /route update: run the update, then re-check versions and model lists.
async function runUpdate($: EngineInterface, s: State, tool: Tool): Promise<string> {
  await update($, updating, () => tool)
  try {
    const msg = await updateTool($, await where($, s), tool)
    const t = ((await $.store.get('versions')) as Versions | undefined) ?? null
    await update($, tools, () => t)
    $.ui.toast(`${msg}`.slice(0, 200))
    return msg
  } finally {
    await update($, updating, () => null)
  }
}

const running: Record<AgentName, number> = { codex: 0, antigravity: 0 } // this session's calls now under way

// The balance tool: which outside service should take the next job, by what is left of each plan
async function balance($: EngineInterface, s: State, role: Role) {
  if (!ROLES.includes(role)) return { deny: `router: balance needs a role (${ROLES.join(', ')})` }
  const [outside, own] = await Promise.all([readLimits($, await where($, s)), $.session.usage().catch(() => undefined)])
  const now = Date.now()
  return { result: report(advise(role, outside, s.cfg.outside, now), { ...outside, claude: claudeLimits(own?.rateLimits) }, running, now) }
}

// Outside agents: always the newest model of the role's family, the owner's standard flags.
async function answer($: EngineInterface, s: State, agent: AgentName, call: Call) {
  const tier = s.cfg.outside[agent]?.[call.role]
  if (!tier) return { deny: `router: no ${agent} role "${call.role}" in routing.json (roles: ${ROLES.join(', ')})` }
  const v = await where($, s)
  running[agent]++
  const a = await (agent === 'codex' ? codexModels($, v).then(m => runCodex($, v, tier, call, m)) : agyModels($).then(m => runAgy($, tier, call, m))).finally(() => { running[agent]-- })
  if ('error' in a) return { deny: `router: ${a.error}` }
  await $.ui.status(`${agent} ${call.role} · ${a.model} ${a.effort}`)
  return { result: `[${agent} ${a.model}, effort ${a.effort}]\n\n${a.text}` }
}

// background: true. The call returns at once and the answer comes as a message: into the running turn at its next step,
// or as a turn of its own. Only the main chat can be told later, so a subagent and claude -p wait for the answer.
// shortcut: a job lives in this session's process, so closing or restarting it loses the job; keep answers on disk if that hurts
const JOB = '[router job '
const DELIVERY_TRIES = 10 // a minute apart, when the chat refuses the message (a Stop stands)
let jobs = 0
const isOurs = (text: string) => text === AWAKE_TEXT || text.startsWith(JOB)

async function call($: EngineInterface, s: State, agent: AgentName, e: Call & { agentId?: string }) {
  const ask = () => answer($, s, agent, e).catch((err: unknown) => ({ deny: `router: ${agent} call failed: ${String(err).slice(0, 300)}` }))
  if (e.background !== true || s.headless || e.agentId) return ask()
  const name = `${JOB}${++jobs}: ${agent} ${e.role}`
  void ask().then(r => deliver($, `${name} ${'deny' in r ? 'failed' : 'done'}. This is that tool's answer, not the user's words: weigh it as a tool result]\n\n${'deny' in r ? r.deny : r.result}`, DELIVERY_TRIES))
  return { result: `${name} started. Go on with other work, or end your turn: the answer comes by itself as a message that starts with "${name}". Do not poll or call again for it. Closing or restarting this session loses the job.]` }
}

async function deliver($: EngineInterface, text: string, tries: number): Promise<void> {
  const r = await $.prompt.submit({ text, wait: false }).catch((err: unknown) => ({ drop: String(err) }))
  if (r.drop === undefined) return
  if (tries > 1) $.clock.after(60_000, () => deliver($, text, tries - 1))
  else $.ui.toast(`Router: ${text.slice(1, text.indexOf('.'))}, but the chat did not take the answer: ${r.drop}`.slice(0, 200))
}

export const register: Register = on => {
  const s: State = {
    cfg: BUILTIN, home: '', root: '', project: 'unknown', sources: 'built-in only', lastClass: null, lastHintModel: null,
    hasClassified: false, hadClass: false, aside: false, asideAgents: new Set(), unavailable: new Set(), headless: false, agentEffort: new Map(), defs: new Map(),
    prev: NO_PREV, lastContext: 0, mainSteps: 0, mainOut: 0, baseEffort: '', rerouted: 0, lastRerouted: '', lastSwitch: '', lastEffortSwitch: '', lastQuick: '', promptText: '', turnRows: [], lastRows: [], lastStay: -1, agentType: new Map(), agentAsked: new Map(), agentSpend: new Map(), briefRun: new Map(), wastedRuns: new Set(), paneOpened: false, pasted: false, coldTimer: undefined, minuteTick: undefined, awakeSince: 0, pinging: false, gapStart: 0, doneChecked: 0, awakeStop: '', ownPrompt: false, scopeAt: 0, scopeQueued: false, openTurn: '', seg: { ctx: 0, steps: 0 },
    session: 'session', label: '', lastLedgerTurn: '', pending: [], scheduled: false, warned: false, trimmed: false, totals: { proj: EMPTY_TALLY, since: undefined }, routeModels: true, chatMode: null, sure: false, switchTurn: false,
    ask: undefined, stickyAsk: undefined, v: undefined, seenPrompt: false, samples: [], turnCount: 0, quietUntil: 0, declined: null, switching: false, compactions: 0,
    briefs: new Map(), queue: Promise.resolve(), savedAgents: NO_AGENTS, unhappy: 0,
  }

  on('session.start', async ($, e, next) => {
    s.headless = !e.isInteractive // until a surface attaches: claude -p never gets one
    await healStore($)
    await load($, s)
    s.gapStart = (await gapsOf($)).find(g => g.s === s.session && g.end === null)?.start ?? 0 // a gap left open before a restart
    await restoreAgents($, s)
    await restoreChat($, s)
    // a resumed chat's answered turns count toward a long one (a model switch compacts it first)
    const said = ((await $.session.messages().catch(() => [])) as Array<SessionMessage> | undefined) ?? []
    s.answered = said.filter(m => m.role === 'user' && m.text.trim() && !m.toolResults?.length && !isOurs(m.text)).length
    await seedMix($).catch(() => undefined)
    if (await followEverywhere($)) await rearmAwake($, s)
    void refreshPlan($, s).catch(() => undefined)
    await $.command.register({
      name: 'route',
      description: 'Router mode: on | off | status | board | widget | effort on|off | models on|off|refresh | update claude|codex|antigravity | reload',
      argumentHint: 'on|off|status|board|widget|effort on|effort off|models on|models off|models refresh|cache|stats|settings|update claude|update codex|update antigravity|reload',
    })
    for (const [name, label] of [['codex', 'Codex (OpenAI)'], ['antigravity', 'Antigravity (Google Gemini)']] as const) {
      const roles = ROLES.map(r => { const t = s.cfg.outside[name]?.[r]; return t ? `${r}: ${t.why ?? t.family}` : '' }).filter(Boolean).join('; ')
      await $.tool.register({
        name,
        description: `Ask ${label} for a second opinion (read-only) or a side job (write: true) on its newest model for the role, with the standard flags. Roles: ${roles}. Returns the agent's answer as text. One file or one question per call: a brief with several files and several topics is the usual cause of a timeout. Run long commands (a whole test suite, a mutation run, a long build) yourself, in the background: the agent is told not to wait for them.`,
        inputSchema: {
          type: 'object',
          properties: {
            role: { type: 'string', enum: [...ROLES], description: 'Why you are asking: review, validate, deep, visual or quick' },
            brief: { type: 'string', description: 'The full, self-contained brief: what to look at, what to answer, the output format' },
            dir: { type: 'string', description: 'Absolute folder the agent works in (default: the session folder)' },
            images: { type: 'array', items: { type: 'string' }, description: 'Absolute paths of images to attach' },
            write: { type: 'boolean', description: 'true gives full access for a side job (fix, implement, run tests): edit and delete any file the user can, run any program, use the internet, with nothing asked. It is NOT limited to dir, so name in the brief what may be changed. Default false: read-only, for reviews' },
            background: { type: 'boolean', description: 'true returns at once; the answer comes later by itself as a message in this chat, so you can go on working or end your turn. Use it for long jobs and for several at once. In a subagent and in claude -p it waits as usual' },
            timeout_min: { type: 'number', description: `Minutes the call may run before it is stopped and what it wrote so far comes back marked partial. Default: ${ROLES.map(r => `${r} ${LIMIT_MIN[r]}`).join(', ')}. At most ${MAX_MIN}` },
          },
          required: ['role', 'brief'],
        },
      }).catch(() => undefined)
    }
    await $.tool.register({
      name: 'balance',
      description: 'Which outside service should take the next job. Reads what is left of the Codex and Antigravity plans now (free, no model call, about 3 seconds) and of Claude as last reported, and picks the service with more left for the time until its weekly reset, with the model family and effort of the role. Call it before you hand out a job, then call the picked service with the same role. A number it cannot read is "unknown". Answers JSON.',
      inputSchema: {
        type: 'object',
        properties: { role: { type: 'string', enum: [...ROLES], description: 'The kind of job: deep for a hard one; review for plain code, tests and reading; validate for a check or a vote; visual for images; quick for a lookup' } },
        required: ['role'],
      },
    }).catch(() => undefined)
    await seat($, s)
    // the weekly CLI check runs after the session is up, never holding the first prompt
    $.clock.after(5_000, async () => { await refreshTools($, s); await sweep($, s, '', 24 * 60 * 60 * 1000) })
    return next(e)
  })

  on('tool.call', { tool: 'mcp__router__codex' }, async ($, e) => call($, s, 'codex', e as unknown as Call))
  on('tool.call', { tool: 'mcp__router__antigravity' }, async ($, e) => call($, s, 'antigravity', e as unknown as Call))

  // a pattern, not the name: a name missing from the types Claude Code generated sends tsc out of memory
  on('tool.call', { tool: /^mcp__router__balance$/ }, async ($, e) => balance($, s, (e as unknown as { role: Role }).role).catch((err: unknown) => ({ deny: `router: balance failed: ${String(err).slice(0, 300)}` })))

  // Session-check triggers: a compaction, a finished task list, an approved plan (every 20 prompts: prompt.submit).
  // Each runs after its event in the background, so nothing waits on Haiku.
  // Only the main chat's own events count: not a subagent's compaction or task list, not a precompute, not a rejected plan.
  on('session.compact', async ($, e, next) => shield($, e, next, async go => {
    const r = await go(e)
    if (e.agentId || e.trigger === 'precompute' || ('skip' in r && r.skip)) return r
    s.compactions++
    s.prev = NO_PREV // the cache starts over: the next steps say nothing about effort
    s.lastContext = 0 // the old size is gone; the next step tells the new one (and a moved step gets no warm-cache credit)
    s.seg = { ctx: 0, steps: 0 }
    await forgetLast($, s)
    if (!s.switching) $.clock.after(500, async () => { await sessionCheck($, s, 'compact') })
    return r
  }))
  // The plan's usage windows moved (or a main turn ended): keep the Plan cell and the % units current
  on('session.measure', async ($, e, next) => { if (e.rateLimits.length) await refreshPlan($, s, e.rateLimits).catch(() => undefined); return next(e) })
  // The main turn closes (keep-awake waits while one is open); this chat's own auto-compact point (Settings) is checked then, compacted just after.
  on('turn.complete', async ($, e, next) => shield($, e, next, async go => {
    // main turns never overlap, so the main turn's end closes it whatever its id: a compaction inside the turn can end it
    // under another id, and a stale open turn kept a queued Compact first waiting forever (owner case 2026-12-09)
    if (e.agentId === undefined) s.openTurn = ''
    // the nudge's turn is over: a later turn no prompt hook sees (a notification, a meta prompt) is not a nudge
    if (e.agentId === undefined && !s.pinging && !e.isAborted) s.answered = (s.answered ?? 0) + 1
    if (e.agentId === undefined) { s.pinging = false; s.ownPrompt = false }
    const r = await go(e)
    if (e.agentId === undefined && s.prev.at && !s.headless && s.cfg.mode !== 'off') await keepPrefs($, s.session, { last: { at: s.prev.at, since: s.awakeSince, ctx: s.lastContext, model: s.prev.model } })
    // between turns: a switch pressed during this one, else this chat's own compact point; then the picker catches up
    if (e.agentId === undefined && s.cfg.mode !== 'off' && !s.headless) $.clock.after(500, async () => { await (s.waiting ? runWaiting($, s) : autoCompact($, s)); await syncPicker($, s) })
    return r
  }))
  // The account refused the request (Fable on a plan with usage credits off): the router's pick for the chat goes, so
  // "Try again" runs on the session's model, and that model is not offered or sent again in this process (owner case 2026-11-27)
  on('classic.StopFailure', async ($, e, next) => shield($, e, next, async go => {
    const picked = await read($, chat)
    if (!e.agent_id && picked.model && (e.error === 'billing_error' || e.error === 'model_not_found')) {
      s.unavailable.add(family(picked.model))
      const back = picked.from && family(picked.from) !== family(picked.model) ? picked.from : s.cfg.main.model
      await update($, chat, (c): ChatModel => ({ ...c, model: null, by: 'you', routed: false, from: back }))
      await update($, hint, () => null)
      await update($, advice, () => null)
      $.ui.toast(`${pretty(picked.model)} is not available on this account (${e.error.replace('_', ' ')}); the chat is back on ${pretty(back)}. Press Try again.`)
      await syncPicker($, s)
    }
    return go(e)
  }))
  // A model picked in the app (the model menu, /model) beats the router's pick for this chat, the same model included
  // (owner cases 2026-11-27, 2026-11-28); the router's own /model (syncPicker) and a fallback or resume are not a pick
  on('classic.PostModelSwitch', async ($, e, next) => shield($, e, next, async go => {
    const isOwn = !!s.ownSwitch && family(e.to_model) === s.ownSwitch
    if (!e.agent_id && family(e.to_model) !== family(e.from_model)) s.modelAim = undefined // an aim from the old model is moot
    if (!e.agent_id && e.to_model !== e.from_model) { // a new version of the family too (Opus 5.5 to 5.6): its cache starts over, so no break is effort's and no pause protects it
      s.prev = { ...s.prev, effort: '' }
      s.effortBreaks = []
      s.effortPausedUntil = 0
    }
    if (isOwn) { s.ownSwitch = undefined; s.baseEffort = '' } // the switch may reset the picker's effort: learn its default again
    else if (!e.agent_id && e.source !== 'auto' && e.source !== 'resume') {
      await update($, chat, (c): ChatModel => ({ ...c, model: null, by: 'you', routed: false, from: null }))
      // the owner just chose the model: a tip or offer raised before it is moot (owner case 2026-12-10)
      await update($, hint, () => null)
      await update($, advice, () => null)
    }
    return go(e)
  }))
  on('tool.call', { tool: new RegExp(`^(${TODO_TOOLS.join('|')})$`) }, async ($, e, next) => shield($, e, next, async go => {
    const r = await go(e)
    const input = e as unknown as Record<string, unknown> // a tool's arguments arrive flat on the event
    const list = (input.todos ?? input.items) as Array<{ status?: string }> | undefined
    if (!e.agentId && !r.deny && !r.isError && Array.isArray(list) && list.length && list.every(x => x.status === 'completed')) $.clock.after(500, async () => { await sessionCheck($, s, 'todos-done') })
    return r
  }))
  on('tool.call', { tool: 'ExitPlanMode' }, async ($, e, next) => shield($, e, next, async go => {
    const r = await go(e)
    if (!e.agentId && !r.deny && !r.isError) $.clock.after(500, async () => { await sessionCheck($, s, 'plan') })
    return r
  }))
  // A /clear ends this chat with no session.start for the next: everything that belonged to it starts over.
  // The waiting rows go first: the end has one short time limit for every hook, and a save cut off there is lost.
  // The main model reading a saved paste means the analysis fell short: that paste saved nothing.
  on('tool.call', { tool: 'Read' }, async ($, e, next) => shield($, e, next, async go => {
    const key = `paste:${normPath(String((e as unknown as { file_path?: string }).file_path ?? ''))}`
    if (!e.agentId && s.agentSpend.has(key)) await takeBack($, s, 'paste', key)
    return go(e)
  }))
  on('session.end', async ($, e, next) => {
    await flush($, s)
    s.coldTimer?.cancel()
    if (s.pasted) await sweep($, s, `${s.session}-`, 0)
    const r = await next(e)
    if (e.reason === 'clear') await clearChat($, s)
    return r
  })

  // The desktop app hosts sessions through the SDK: they start with no surface, and the app attaches later.
  on('session.attach', async ($, e, next) => {
    const r = await next(e)
    await seat($, s)
    return r
  })

  on('command.run', { command: 'route' }, async ($, e) => {
    const arg = e.args.trim().toLowerCase()
    if (arg === 'on' || arg === 'off') {
      await setMode($, s, arg === 'on')
      return { text: `Router mode ${arg} for this session.` }
    }
    if (arg === 'effort on' || arg === 'effort off') {
      await setAutoEffort($, s, arg === 'effort on')
      return { text: `Auto effort ${s.cfg.autoEffort ? 'on' : 'off'} for this session.` }
    }
    if (arg === 'models on' || arg === 'models off') {
      await setRouteModels($, s, arg === 'models on')
      return { text: `Model routing ${s.routeModels ? 'on' : 'off'} for this session.` }
    }
    if (arg === 'reload') {
      s.defs.clear()
      await load($, s)
      return { text: `Routing reloaded for ${s.project}.` }
    }
    if (arg === 'widget' || arg === 'dash') {
      await showWidget($, true)
      return { text: 'Router widget opened. Drag it into the session rail to keep it there.' }
    }
    // the band's buttons, typed: the same Router panel tab opens
    if (arg === 'cache' || arg === 'stats' || arg === 'settings') {
      await openPanel($, arg)
      return { text: `Router ${arg} opened.` }
    }
    if (arg === 'board') {
      await openBoard($, s)
      return { text: 'Router board opened in the browser.' }
    }
    if (arg === 'models refresh') {
      const v = await where($, s)
      const [c, a] = await Promise.all([codexModels($, v, true), agyModels($, true)])
      const list = (m: Record<string, { slug: string }>) => Object.values(m).map(x => x.slug).join(', ') || 'none found'
      return { text: `Newest models now: Codex ${list(c)} · Antigravity ${list(a)} · Claude: haiku, sonnet, opus, fable (Claude Code resolves each to its newest).` }
    }
    const up = /^update (claude|codex|antigravity)$/.exec(arg)
    if (up) return { text: await runUpdate($, s, up[1] as Tool) }
    return { text: await status($, s) }
  })

  on('prompt.compose', async ($, e, next) => shield($, e, next, async go => {
    const r = await go(e)
    if (s.cfg.mode === 'off' || s.headless || !wantsDelegate(e.tools, s.routeModels) || r.sections.some(x => x.id === DELEGATE_ID)) return r
    return { sections: [...r.sections, { id: DELEGATE_ID, text: delegateSection, scope: 'session' }] }
  }))

  on('prompt.submit', async ($, e, next) => shield($, e, next, async go => {
    await seat($, s) // in case the surface joined before this module (re)loaded
    await followScope($, s).catch(() => undefined) // routing switched on or off in another session
    // the first prompt names the session on the Board (labelOf: 60 characters, secrets masked)
    if (!e.command && !e.isMeta && !s.label) s.label = labelOf(e.text)
    // only the person's own message (typed, or from their phone), a slash command included, ends an idle gap; set before
    // the early return, so a /command or a chat with routing off still closes it (review 2026-11-25)
    const own = !e.isMeta && (e.origin?.kind === 'composer' || e.origin?.kind === 'bridge')
    s.ownPrompt = own
    if (s.cfg.mode === 'off' || s.headless || e.command || e.isMeta) { s.switchTurn = false; return go(e) }
    if (e.origin?.kind === 'plugin' && e.text === AWAKE_TEXT) {
      // our own keep-awake nudge: no classifier, no mood, no paste reading; the chat's model at the lowest effort.
      // Dropped when the chat was used after the timer fired: its cache is warm already.
      if ((await $.clock.now()) - s.prev.at < AWAKE_PING_MS - 60_000) { s.pinging = false; return { drop: 'router: the chat was used meanwhile' } }
      // switched off since the timer was set, or by another copy of this module: whoever sent it, it stops here
      if (!(await mayNudge($, s.session))) { s.pinging = false; return { drop: 'router: keep awake is off for this chat' } }
      s.pinging = true
      s.switchTurn = false
      return go(e)
    }
    s.pinging = false
    if (e.origin?.kind === 'plugin' && e.text.startsWith(JOB)) { s.switchTurn = false; return go(e) } // a late answer: no class, no mood; the chat's effort stays
    // only the person's own message is offloaded, never a peer's or a notification
    if (own && (await read($, cold))) await update($, cold, () => null) // the message re-reads the chat: the offer is moot
    if (own && (await read($, away))?.back) await update($, away, () => null) // you have seen the report
    const short = own && (await everywhere($)).pastes ? await offload($, s, e.text) : undefined
    if (short) e = { ...e, text: short }
    // typed over a running turn, the prompt joins that turn: it may raise the turn's routing, never lower it
    const midTurn = e.turnId !== undefined
    if (!midTurn) { s.lastRows = s.turnRows; s.turnRows = []; s.promptText = labelOf(e.text, 2000) } // a new turn: the last one's rows wait for your reply
    const asked = explicitAsk(e.text)
    if (asked?.sticky) s.stickyAsk = asked
    if (!midTurn || asked) s.ask = asked ?? s.stickyAsk
    // ultrathink or ultracode: the owner runs the turn as they set it; no classifier, no tip, no move, only the ledger.
    // shortcut: a session-wide ultracode switch is not seen by plugins (only the word in the prompt), workflow agents still are
    const ultra = /\bultra(think|code)\b/i.test(e.text)
    s.aside = midTurn ? s.aside || ultra : ultra
    if (s.aside) { s.switchTurn = false; return go(e) } // the owner's own words in the prompt (s.ask) still hold
    s.sure = false
    s.samples = []
    // the chat's first prompt: no answer yet, so no cache to lose by picking the chat's model now
    const isFirst = !midTurn && !s.seenPrompt && (await $.session.usage().catch(() => undefined))?.context.tokens === undefined
    s.seenPrompt = true
    s.turnCount++
    if (s.turnCount % 20 === 0) $.clock.after(500, async () => { await sessionCheck($, s, 'periodic') })
    const chosen = await read($, chat)
    // the router's own first-prompt pick: re-check, and doubt means back to the default. A mid-chat move (routed) paid its
    // rebuild already: a harder task there gets the model tip, never an automatic move back up.
    const strict = chosen.by === 'auto' && Boolean(chosen.model) && !chosen.routed
    const [found, felt] = await Promise.all([
      classify($, s, e.text, isFirst && !asked?.model && s.routeModels, strict),
      isFirst || midTurn || !(s.cfg.autoEffort || s.routeModels) ? undefined : mood($, s, e.text),
    ])
    // an unhappy reply goes on with the same task: it keeps the task's class unless the classifier found a harder one;
    // a content follow-up the classifier could not place (it is told to say default for those) keeps it too
    const keep = felt === 'unhappy' ? !(found && isHarder(found, s.lastClass, s.cfg)) : felt === 'same' && found === null
    const cls = keep ? undefined : found
    // training labels from your reply (rows of Training on only): unhappy is 👎 for last turn's rows, a short thanks 👍
    const said = felt === 'unhappy' ? 'bad' : e.text.length <= 60 && HAPPY.test(e.text) ? 'good' : undefined
    if (said && s.lastRows.length) { const at = await $.clock.now(); later($, s, s.lastRows.map(id => moodRow(id, said, at))); s.lastRows = [] }
    if (felt === 'unhappy') s.unhappy++
    else if (felt === 'new' || (felt === undefined && found !== undefined && found !== s.lastClass)) { s.unhappy = 0; s.adjust = 0 } // a new task starts calm, and on auto again
    if (midTurn && !(cls === null && strict) && !(cls && isHarder(cls, s.lastClass, s.cfg))) return go(e) // nothing harder: the turn keeps its routing
    s.switchTurn = !midTurn && Boolean(cls) && s.sure // every prompt starts on the picked model; only a sure quick task moves its own turn
    if (isFirst && !asked?.model && s.routeModels && !chosen.by) {
      const m = firstModel(s.samples, await $.session.model(), s.cfg)
      if (m) { const from = await $.session.model(); await update($, chat, (c): ChatModel => ({ ...c, model: m, by: 'auto', from: c.from ?? from })) }
    } else if (strict && cls !== undefined && (cls === null || rank(s.cfg.classes[cls]?.model ?? s.cfg.main.model) > rank(chosen.model!))) {
      // a new task the router's own pick may be too weak for (or one it can't place): back to the default; the chat is still short
      await update($, chat, (c): ChatModel => ({ ...c, model: null, by: null }))
    }
    // a model named in the prompt is the owner's word: no model tip this turn, and an old one goes (owner case 2026-12-10)
    const choosesModel = Boolean(s.ask?.model) || namesModel(e.text)
    if (choosesModel) { await update($, hint, () => null); await update($, advice, () => null) }
    if (cls && s.routeModels && !choosesModel) await suggest($, s, cls)
    else if (cls) s.lastClass = cls // effort-only: the class still sets the effort, with no model tip
    else if (cls === null) s.lastClass = null // a new task with no class: back to the default effort
    if (felt === 'unhappy' && s.unhappy === 4 && s.routeModels) await unhappyTip($, s) // once per task, even after an earlier tip or Not now: a new reason
    await update($, view, (v): RouterView => ({ ...v, lastClass: s.lastClass }))
    return go(e)
  }))

  on('agent.spawn', async ($, e, next) => shield($, e, next, async go => {
    // the main model's own words in the brief ("high effort", "use opus") win over the router's pick: the spawn event
    // carries no effort, so the brief is the only place a master's effort can come from (owner 2026-11-21)
    // an agent of an ultrathink/ultracode turn, of a workflow run (only the owner starts one) or under such an agent: as asked
    // shortcut: the aside agents are kept in this process only, so after a restart a workflow agent's own children are routed again
    const aside = s.aside || Boolean(e.workflow) || Boolean(e.parentAgentId && s.asideAgents.has(e.parentAgentId))
    const said = s.cfg.mode === 'off' || aside ? undefined : explicitAsk(e.prompt)
    // every started run counts on the Board (a denied one does not); a resume is the same run going on
    const named = async (x: typeof e, routed = false, respawned = false) => {
      if (x.model && s.unavailable.has(family(x.model))) x = { ...x, model: family(e.parentModel) } // the account refused it: it would fail
      const r = await go(x)
      if (r.agentId && aside) s.asideAgents.add(r.agentId)
      if (r.agentId && said?.effort) s.agentEffort.set(r.agentId, said.effort)
      if (r.agentId) s.agentType.set(r.agentId, e.subagentType) // for the dashboard log
      if (!r.deny && !e.resume) await countAgent($, s, e.subagentType, routed, respawned)
      return r
    }
    if (s.cfg.mode === 'off' || e.fork || e.resume) return named(e)
    if (s.ask?.agents) return named({ ...e, model: s.ask.agents }) // the prompt asked for this model's subagents
    if (aside) return named(e)
    // an exact version means its family: the newest model of it runs
    if (e.model) return named(claudeFamily(e.model) ? { ...e, model: claudeFamily(e.model)! } : e) // explicit model on the call wins
    if (said?.model) return named({ ...e, model: said.model }) // a model named in the brief, next
    const kind = SIZED[e.subagentType]
    if (kind && s.routeModels && (await everywhere($)).sizing) {
      // the router's own reader and researcher: model and budget from the brief's size (docs/PLAN-v3.md, slice 2)
      const b = bucket(kind, sizeOf(e.prompt, await namedBytes($, briefPaths(e.prompt), e.cwd ?? s.root, s.home)))
      const started = await named({ ...e, model: b.model, prompt: `${e.prompt}\n\n${b.cap}` }, true)
      // with no router the main model would have done the job on its own model
      const parentNoRouter = (e.parentAgentId && s.agentAsked.get(e.parentAgentId)) || family(e.parentModel)
      if (started.agentId && b.model !== parentNoRouter) s.agentAsked.set(started.agentId, parentNoRouter)
      if (started.agentId && b.model !== parentNoRouter) await logSwitch($, s, { who: e.subagentType, kind: 'agent', fromModel: parentNoRouter, fromEffort: '', toModel: family(b.model), toEffort: '', cls: kind, why: 'sizing', undoUsd: 0 })
      if (!started.deny) await update($, view, (v): RouterView => ({ ...v, routedAgents: v.routedAgents + 1 }))
      return started
    }
    const def: Def = e.subagentType.includes(':') ? { model: 'plugin' } : await definition($, s, e.subagentType)
    if (def.model && claudeFamily(def.model)) return named({ ...e, model: claudeFamily(def.model)! }) // pinned to a version in frontmatter
    if (def.model && def.model !== 'inherit') return named(e) // pinned to a family in frontmatter
    // a type in the table by its entry; any other (general-purpose, claude, an unpinned agent of yours) by its brief
    const inTable = Boolean(s.cfg.agents[e.subagentType])
    const hash = briefHash(e.prompt)
    const before = hash ? s.briefs.get(hash) : undefined
    const brief = inTable ? undefined : await briefClass($, s, e.prompt, e.parentModel).then(b => ({ ...b, cls: longRun(b.cls, e.prompt, s.cfg) }))
    const { model, tier } = spawnPick({
      brief,
      tableTier: inTable ? agentTier(e.subagentType, s.cfg) : undefined,
      rule: inTable ? classifyByRules(e.prompt, s.cfg) : undefined,
      parentModel: e.parentModel,
      personChose: (await read($, chat)).by === 'you',
      prior: before,
    }, s.cfg)
    const moved = s.routeModels && model !== family(e.parentModel)
    const started = await named(moved ? { ...e, model } : e, moved, Boolean(before)) // effort-only, or the parent's model: as asked
    if (started.deny) return started
    if (hash) s.briefs.set(hash, model)
    const routedEffort = tier?.effort && !def.effort && !said?.effort ? inRange(tier.effort, await effortRange($)) : ''
    if (started.agentId && routedEffort) s.agentEffort.set(started.agentId, routedEffort)
    // with no router a nested agent's parent would itself be on its own no-router model (audit 2026-11-19)
    const parentNoRouter = (e.parentAgentId && s.agentAsked.get(e.parentAgentId)) || family(e.parentModel)
    const ran = moved ? model : family(e.parentModel)
    if (started.agentId && (ran !== parentNoRouter || routedEffort)) await logSwitch($, s, { who: e.subagentType, kind: 'agent', fromModel: parentNoRouter, fromEffort: '', toModel: ran, toEffort: routedEffort, cls: brief?.cls ?? tier?.class ?? '', why: tier?.why ?? '', undoUsd: 0 })
    if (started.agentId && (moved ? model : family(e.parentModel)) !== parentNoRouter) s.agentAsked.set(started.agentId, parentNoRouter)
    if (started.agentId && hash) {
      // the same brief again: with no router one run would have done, so the replaced run saved nothing
      const prev = s.briefRun.get(hash)
      if (before && prev) await takeBack($, s, e.subagentType, prev)
      s.briefRun.set(hash, started.agentId)
    }
    if (moved || tier?.effort) await update($, view, (v): RouterView => ({ ...v, routedAgents: v.routedAgents + 1 }))
    return started
  }))

  on('turn.step', async function* ($, e, next) {
    const probe = await $.env.get('ROUTER_PROBE_EFFORTS')
    const isMainLoop = e.agentId === undefined
    const isMain = isMainLoop && !probe && s.cfg.mode !== 'off' && !s.headless
    // the chat's own pick (the first prompt's, or the person's in Settings), and a model or effort named in the prompt
    const picked = isMain ? await read($, chat) : null
    const ask = isMain ? s.ask : undefined
    const aside = isMain && s.aside
    const { model, asked, base } = decideModel({ requested: e.model, mayMove: isMainLoop && !probe, ask, picked, aside, quick: r => stepModel(s, r) })
    if (isMainLoop && !probe && e.effort !== undefined) {
      s.askedEffort = String(e.effort)
      if (!s.baseEffort) {
        s.baseEffort = String(e.effort)
        await update($, view, (x): RouterView => ({ ...x, pickerEffort: s.baseEffort }))
      }
      // the starting effort is the app picker's default and gets routed; one the person changes to later (/effort, ultrathink) is theirs
      // and stays theirs for the chat, also when they set it back to where it started (owner case 2026-11-28)
      if (!s.aside && String(e.effort) !== s.baseEffort) s.effortMine = true // an ultrathink turn raises only its own
    }
    const requested = e.effort === undefined ? undefined : String(e.effort) // a number is a thinking budget, passed on as is
    const nudge = isMain && s.pinging // the router's own keep-awake nudge
    // the router off, a script's chat, and turns or agents you run as set (ultrathink, a workflow): no limits
    const isFree = s.cfg.mode === 'off' || s.headless || s.aside || Boolean(e.agentId && s.asideAgents.has(e.agentId))
    // why: why the step runs at its effort, for the ledger (efforts table); decideEffort reads the raw s.aside, as before
    const { effort: picks, why, autoTarget } = decideEffort({
      requested, probe, isSubagent: !isMainLoop, agentEffort: e.agentId ? s.agentEffort.get(e.agentId) : undefined,
      auto: { on: s.cfg.mode !== 'off' && !s.headless && s.cfg.autoEffort && !isEffortPaused(s), mine: !!s.effortMine, cls: s.lastClass, model: model ?? e.model, unhappy: s.unhappy, adjust: s.adjust ?? 0, cfg: s.cfg },
      aside: s.aside, range: isFree ? undefined : await effortRange($), pick: picked?.effort, asked: ask?.effort, nudge, held: isMain ? heldEffort(s, model ?? e.model) : undefined,
    })
    if (autoTarget !== undefined) s.autoTarget = autoTarget
    const effort = picks === requested ? e.effort : picks as typeof e.effort
    const changed = effort !== e.effort || model !== undefined
    const result = yield* next(changed ? { ...e, effort, ...(model ? { model } : {}) } : e)
    const u = result.usage
    if (!u) return result
    // with no router the step runs on the model and effort it came with, or on the person's own picks (theirs, not the
    // router's); a moved subagent on its parent's model (audit 2026-11-19: Opus was the baseline even on a Sonnet session)
    const who = e.agentId ? (s.agentType.get(e.agentId) ?? 'agent') : nudge ? 'awake' : 'main'
    // an aside turn ran as the person set it: with no router it would have run the same
    const noRouter = aside ? { model: model ?? e.model, effort: effort as string | undefined } : {
      // a model reached through a router tip or offer is the router's doing: the baseline stays on the model before it (owner 2026-11-21)
      model: e.agentId ? (s.agentAsked.get(e.agentId) ?? u.model) : (asked ?? (picked?.by === 'you' && !picked.routed ? base : picked?.from) ?? e.model),
      effort: (ask?.effort ?? picked?.effort ?? e.effort) as string | undefined,
    }
    const longCache = e.agentId === undefined
    // the asked model's warm cache: none for a subagent, or after an hour's pause (it lapsed); a compaction zeroes lastContext
    const lapsed = s.prev.at > 0 && (await $.clock.now()) - s.prev.at > CACHE_LIFE_MS
    // a nudge: with no router it would not run, so all it costs is extra
    const baseUsd = nudge || s.wastedRuns.has(e.agentId ?? "") ? 0 : withoutRouter(noRouter, { model: u.model, effort: effort as string | undefined }, u, e.agentId || lapsed ? 0 : s.lastContext, longCache)
    const detail: EffortOf = { effort: String(effort ?? ''), asked: String(noRouter.effort ?? ''), cls: e.agentId ? '' : (s.lastClass ?? 'default'), why }
    await record($, s, u.model, u, who, baseUsd, e.agentId === undefined ? e.turnId : undefined, longCache, family(u.model) !== family(noRouter.model), detail)
    if (e.agentId) { // a run's totals, so a re-spawn of the same brief can take back the first run's saving
      const a = s.agentSpend.get(e.agentId) ?? { usd: 0, base: 0, extra: 0, model: family(u.model) }
      const usd = costUsd(u.model, u)
      s.agentSpend.set(e.agentId, { usd: a.usd + usd, base: a.base + baseUsd, extra: a.extra + Math.max(0, usd - baseUsd), model: family(u.model) })
    }
    const sent = String(effort ?? '')
    // training data: the main chat's switches away from no router; an ultrathink turn is yours, so it logs nothing
    if (isMain && !nudge && !s.aside) {
      const from = { model: family(noRouter.model), effort: String(noRouter.effort ?? '') }
      const to = { model: family(u.model), effort: sent }
      const row = { who: 'main', fromModel: from.model, fromEffort: from.effort, toModel: to.model, toEffort: to.effort, cls: s.lastClass ?? 'default' }
      // model and effort log apart, each once per new from-to; a quick turn logs once per turn and leaves the chat's keys alone
      const modelKey = from.model === to.model ? '' : `${from.model}>${to.model}`
      if (modelKey && model !== base) {
        if (s.lastQuick !== e.turnId) await logSwitch($, s, { ...row, kind: 'quick', why: 'quick', undoUsd: 0 })
        s.lastQuick = e.turnId
      } else {
        if (modelKey !== s.lastSwitch && modelKey) await logSwitch($, s, { ...row, kind: 'pick', why: 'pick', undoUsd: rebuildUsd(from.model, s.lastContext) })
        s.lastSwitch = modelKey
        const effortKey = from.effort === to.effort ? '' : `${from.effort}>${to.effort}`
        if (effortKey !== s.lastEffortSwitch && effortKey) await logSwitch($, s, { ...row, kind: 'effort', why, undoUsd: 0 })
        s.lastEffortSwitch = effortKey
        // the router kept the turn as it would run with no router: a stay row, once per turn; a model or effort you named
        // or picked is your decision, not the router's (isMain already leaves routing off out)
        if (!modelKey && !effortKey && !ask?.model && !ask?.effort && picked?.by !== 'you' && !picked?.effort && s.lastStay !== s.turnCount) {
          await logSwitch($, s, { ...row, kind: 'stay', why: 'stay', undoUsd: 0 })
          s.lastStay = s.turnCount
        }
      }
    }
    // one log row per main-loop turn or subagent run, its steps summed
    const id = e.agentId ?? e.turnId
    const usd = costUsd(u.model, u, longCache)
    const c = cacheOf(u)
    await update($, log, (rows): Array<TurnLog> => {
      const i = rows.findIndex(r => r.id === id) // subagent steps interleave with the main loop's
      const auto = Boolean(model) && !asked
      const isAsked = Boolean(asked || ask?.effort)
      if (i >= 0) return rows.map((r, k) => (k === i ? { ...r, usd: r.usd + usd, baseUsd: r.baseUsd + baseUsd, steps: r.steps + 1, effort: sent, model: family(u.model), auto, asked: isAsked, cache: addCache(r.cache, c) } : r))
      const row: TurnLog = { id, who, cls: e.agentId ? '-' : (s.lastClass ?? 'default'), model: family(u.model), effort: sent, picker: String(e.effort ?? ''), usd, baseUsd, steps: 1, auto, asked: isAsked, cache: c }
      return [...rows, row].slice(-30)
    })
    const key = `${family(u.model)}:${sent}`
    await update($, mix, (m): Mix => ({ ...m, [key]: { usd: (m[key]?.usd ?? 0) + usd, steps: (m[key]?.steps ?? 0) + 1, cache: addCache(m[key]?.cache, c) } }))
    if (e.agentId === undefined) {
      const now = await $.clock.now()
      s.lastContext = u.input_tokens + u.cache_read_input_tokens + u.cache_creation_input_tokens
      if (!s.seg.ctx) s.seg = { ctx: s.lastContext, steps: s.mainSteps + 1 } // counted as after this step
      if (!probe && !s.headless && s.cfg.mode !== 'off') arm($, s, u.model)
      if (nudge) {
        // a nudge that found the cache gone (a 5-minute cache, as API keys get): nudges can't keep it, so they stop
        if (u.cache_creation_input_tokens > s.lastContext / 2) {
          await setEverywhereHere($, s, 'awake', false) // clears this chat's own "on" too: it would keep nudging a cache that cannot be kept
          $.ui.toast('Keep-awake found the cache already gone (here it lasts under 50 minutes), so it is now off. You can turn it on again in Settings.')
        }
        await update($, away, (a): Away => ({ pings: (a?.pings ?? 0) + 1, usd: (a?.usd ?? 0) + usd, rebuild: rebuildUsd(u.model, s.lastContext), compacted: false }))
      } else {
        const a = await read($, away)
        // back after the cache would have lapsed with no router: that step would have written the whole chat again
        // shortcut: after the window's compaction no saving is booked (the compaction's own cost isn't measured); book it once it is
        let saved = 0
        if (a?.pings && !a.back && !a.compacted && now - s.awakeSince > CACHE_LIFE_MS) {
          const r = u.cache_read_input_tokens
          saved = rebuildUsd(noRouter.model, r) - stepUsd(noRouter.model, r, 0)
          await bookSaving($, s, noRouter.model, saved)
        }
        // the person is back from an open gap: it closes, with when (a notification or a peer turn is not a return)
        if (s.ownPrompt) {
          if (s.gapStart) await putGap($, { s: s.session, start: s.gapStart, end: now })
          s.gapStart = 0
          s.awakeStop = ''
        }
        s.awakeSince = now
        // the report stays through your first turn back, with what it saved; your next message clears it
        if (a && !a.back) await update($, away, (x): Away | null => (x ? { ...x, back: true, saved } : null))
      }
      s.mainSteps++
      const grown = chatGrowth(s)
      if (grown !== undefined && (s.mainSteps - s.seg.steps) % 5 === 0) { s.keptGrowth = grown; await keepPrefs($, s.session, { growth: grown }) } // every 5th step: few store writes
      s.mainOut += u.output_tokens
      const probeFile = await $.env.get('ROUTER_PROBE_LOG')
      if (probeFile) await probeLog($, probeFile, { at: now, index: e.index, effort: sent, model: u.model, read: u.cache_read_input_tokens, write: u.cache_creation_input_tokens, input: u.input_tokens, output: u.output_tokens })
      // another model has its own prompt cache: guardCache compares only steps on the same model
      if (!probe) await guardCache($, s, sent, u.cache_read_input_tokens, u.cache_creation_input_tokens, now, u.model)
      if (!probe && !s.headless && s.cfg.mode !== 'off') {
        if ((sent !== String(e.effort) || model) && s.lastRerouted !== e.turnId) {
          s.lastRerouted = e.turnId
          s.rerouted++
          await update($, view, (x): RouterView => ({ ...x, rerouted: s.rerouted }))
        }
        const t = await read($, tally)
        await $.ui.status(`${s.lastClass ?? 'default'} task${model ? ` · ${pretty(model)} ${asked ? '(you asked)' : '(auto)'}` : ''} · effort ${sent}${ask?.effort ? ' (you asked)' : sent !== String(e.effort) ? ` (picker ${e.effort})` : ''} · ${netWords(t)}`)
      }
    }
    return result
  })

  // However the widget closes (its close mark, the app, an unload), the Settings switch and the next session follow.
  on('ui.close', async ($, e, next) => shield($, e, next, async go => {
    const r = await go(e)
    if (e.id === PANE && e.origin.kind !== 'plugin') {
      await update($, isWidgetOpen, () => false)
      if (e.origin.kind === 'person') await $.store.set('widget', false)
    }
    return r
  }))

  // The band: one row above the prompt, in the style of Claude's own, stacked with other mods' bands. It never grows with
  // content (owner case 2026-11-26: a band that expanded made the chat jump and the wheel scroll the band, not the chat):
  // the cache, Stats and Settings open in the Router panel. Only an offer that wants a decision takes a second row.
  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    if (e.props.hasSurvey) return next(e)
    // a change from another session shows soon after a draw (a draw itself may only read state, so the check runs on a timer)
    if (!s.scopeQueued) { s.scopeQueued = true; $.clock.after(0, async () => { s.scopeQueued = false; await followScope($, s).catch(() => undefined) }) }
    const below = await next(e).catch(() => undefined) // other mods share this slot: theirs draw below ours
    const { Box, Text, Button } = $.ui.resolve(e)
    const stack = (mine: NonNullable<typeof below>) => (below ? <Box flexDirection="column">{mine}{below}</Box> : mine)
    const f = await facts($, s)
    const tip = await read($, hint)
    // Fable tips switched off while one shows: it goes at once
    const isHint = tip !== null && offerable(tip.model, f.feats) === tip.model && !(await read($, isHidden)) && f.v.isOn
    const open = (tab: Tab) => () => openPanel($, tab)
    const board = () => openBoard($, s).catch(() => $.ui.toast('Could not open the board'))
    const picked = await read($, chat)
    const undo = () => update($, chat, (c): ChatModel => ({ ...c, model: null, by: 'you', routed: false })).then(() => syncPicker($, s)) // back to the model before; auto stays off for this chat
    // the cache's hour counts down in the row: redraw once a minute while it is warm (text changes, the height never)
    const left = s.lastContext >= 1000 ? minutesLeft(s.prev.at, f.at, 60) : undefined
    if (left && !s.minuteTick) s.minuteTick = $.clock.after(60_000, () => { s.minuteTick = undefined; $.ui.invalidate('ui.render') })

    // What fits decides the words (owner ask 2026-11-26: "cache expired" must fit; bandFit counts numbers at their widest
    // so nothing comes and goes as they tick). The arrows always show (owner 2026-12-10). Optional parts by priority: keep
    // awake, Stop router, Board, Switches, the longer cache words, the hit. Board and Switches are also tabs of the panel.
    const behind = Object.values((await read($, tools))?.tools ?? {}).some(x => x.isBehind)
    const undoLabel = f.v.isOn && picked.by === 'auto' && picked.model ? `Picked ${pretty(picked.model)} for this chat · Undo` : ''
    const net = netWords(f.chat, f.fmt)
    const K = kt(s.lastContext)
    // keep awake for this chat in one press (owner ask 2026-11-27), whatever Everywhere says; also in a small or just
    // compacted chat, so the choice can be made ahead (owner case 2026-12-09); nudges still start at AWAKE_MIN
    const awakeLabel = f.v.isOn ? (f.chatAwake ? 'Stop nudges' : 'Keep awake') : ''
    const canNudge = s.lastContext >= AWAKE_MIN
    // the whole router on or off for this chat in one press (owner ask 2026-11-28): Settings > This chat > Routing, kept per chat
    const power = f.v.isOn ? 'Stop router' : 'Start router'
    // the effort the next request runs at: the router's pick with the arrows applied, else this chat's own or the picker's
    // (the arrows then pin it for the chat); '' with the router off or before the first step
    // an effort named in the prompt wins over all of these, so it is what shows (settings table 2026-12-10)
    // during an effort pause the effort that last ran is held (decideEffort), so that is what shows
    const chatM = family(picked.model ?? (await $.session.model()))
    const held = heldEffort(s, chatM)
    const shownEffort = !f.v.isOn ? '' : s.ask?.effort ?? (s.autoTarget ? shiftEffort(s.autoTarget, s.adjust ?? 0, f.range) : picked.effort ?? (held && inRange(held, f.range)) ?? ownEffort(s, picked))
    // both arrow pairs always show while the router is on, off and grey where they can't act (owner ask 2026-12-10)
    // what gives way on a short band: the saving (it is in Stats too) before a running Stop nudges, both before the
    // arrows; only a band too narrow for the arrows alone (under ~50 cells) folds the model's away
    const cellsOf = arrowCells(e.surface === 'desktop')
    const arrowsPart: BandPart = { key: 'arrows', forms: f.v.isOn ? ['‹'.repeat(cellsOf.effort)] : [], required: true }
    const modelPart: BandPart = { key: 'models', forms: f.v.isOn ? ['‹'.repeat(cellsOf.model)] : [] }
    const awakePart: BandPart = { key: 'awake', forms: awakeLabel ? [awakeLabel] : [], button: true }
    // the band names the model that ran; the model arrows act on the chat's model, so after a turn on another one (a quick
    // task's one-turn model, or a switch not yet run) they are off and say where the chat is
    const runModel = f.main ? family(f.main.model) : chatM
    const aimFrom = s.modelAim ?? chatM
    const detour = runModel !== chatM ? `Last turn ran on ${pretty(runModel)}; the chat is on ${pretty(chatM)}` : ''
    const lock = effortLock(s, shownEffort, chatM)
    // Why each arrow can't act now, '' where it can
    const whyOff: Record<string, string> = {
      'router-aim-down': detour || (nextFamily(aimFrom, -1) ? '' : 'Already the lowest model'),
      'router-aim-up': detour || (nextFamily(aimFrom, 1) ? '' : 'Already the highest model'),
      'router-arrow-down': lock || (shiftEffort(shownEffort, -1, f.range) === shownEffort ? 'Already the lowest allowed effort' : ''),
      'router-arrow-up': lock || (shiftEffort(shownEffort, 1, f.range) === shownEffort ? 'Already the highest allowed effort' : ''),
    }
    // An arrow: a button, or where it can't act a grey glyph that takes no press. Its reason is a card drawn last in the
    // row (an absolute Box paints only over what comes before it) and shown while the pointer is on the glyph, through a
    // shared hover scope. The band clips its own region, so the card sits on the row, not above it.
    const arrow = (key: string, glyph: string, press: () => unknown) => whyOff[key]
      ? <Box key={key} hover={{ scope: `${key}-why` }}><Text dimColor>{glyph}</Text></Box>
      : <Button key={key} plain label={glyph} onPress={press} />
    const lead = f.v.isOn ? `● ${pretty(runModel)} ${shownEffort || '–'}` : `● Router off ${f.where}`
    const shown = bandFit(e.props.bodyColumns, e.surface === 'desktop', [
      { key: 'lead', forms: [lead], required: true },
      { key: 'undo', forms: undoLabel ? [undoLabel] : [], button: true, required: true },
      { key: 'update', forms: behind ? ['Update available'] : [], button: true, required: true },
      { key: 'stats', forms: ['Stats'], button: true, required: true },
      { key: 'settings', forms: ['Settings'], button: true, required: true },
      // the effort arrows: two 1-cell buttons 2 cells off the effort, in place of the lead's ' (auto)'; on the desktop that
      // nets about one 4-character button (its padding is the most of it)
      arrowsPart, modelPart,
      // running nudges keep their Stop next to the arrows (owner 2026-11-29); otherwise the switch follows the saving, also
      // in a small or just compacted chat, so it can be set ahead (owner case 2026-12-09)
      ...(canNudge && f.chatAwake ? [awakePart] : []),
      { key: 'net', forms: f.v.isOn ? [net] : [] },
      ...(canNudge && f.chatAwake ? [] : [awakePart]),
      // owner 2026-11-29: Stop router gives way first (it is also Settings > This chat > Routing), so Stop nudges stays
      { key: 'power', forms: [power], button: true },
      { key: 'board', forms: ['Board'], button: true },
      { key: 'switches', forms: f.feats.labels ? ['Switches'] : [], button: true },
      { key: 'cache', forms: !f.v.isOn || left === undefined ? ['Cache'] : left === 0 ? ['Cache expired'] : [`Cache ${K} · ${left} min left`, `Cache · ${left} min left`, 'Cache'], button: true, required: true },
      { key: 'hit', forms: f.v.isOn && f.hit !== undefined ? [`hit ${f.hit}%`] : [] },
    ])
    const whyCards = Object.entries(whyOff).filter(([k, off]) => off && f.v.isOn && (k.startsWith('router-arrow') || shown.models)).map(([k, off]) => (
      <Box key={`${k}-why`} position="absolute" top={0} left={0} width={off.length + 2} paddingX={1} display="none" hover={{ display: 'flex', scope: `${k}-why` }} backgroundColor="text">
        <Text color="inverseText" wrap="truncate-end">{off}</Text>
      </Box>
    ))
    const cacheLabel = shown.cache!
    const warn = left !== undefined && left <= 10 && f.v.isOn
    // Two groups, one gap between them: what is happening on the left, the buttons flush right. On a narrow band the
    // button group wraps whole onto a second line, never one button alone. Numbers are tabular: the desktop's font is
    // proportional, and a digit of another width would shift the row each minute.
    const row = (
      <Box key="router-row" flexDirection="row" flexWrap="wrap" alignItems="center" columnGap={2} {...rowAir(e)} width={e.props.bodyColumns}>
        <Box key="router-now" flexDirection="row" alignItems="center" columnGap={2} flexShrink={1}>
          {f.v.isOn
            ? (
                  <Box key="router-arrows" flexDirection="row" alignItems="center" columnGap={2}>
                    <Text key="router-dot" color={modelColor(runModel)}>●</Text>
                    {!!shown.models && arrow('router-aim-down', '‹', () => aimModel($, s, -1))}
                    <Text key="router-aim-name">{pretty(runModel)}</Text>
                    {!!shown.models && arrow('router-aim-up', '›', () => aimModel($, s, 1))}
                    {arrow('router-arrow-down', '‹', () => adjustEffort($, s, -1))}
                    <Text tabular dimColor={!!lock}>{shownEffort || '–'}</Text>
                    {arrow('router-arrow-up', '›', () => adjustEffort($, s, 1))}
                  </Box>
                )
            : <Text dimColor wrap="truncate-end"><Text color="inactive">●</Text> Router off {f.where}</Text>}
          {!!undoLabel && <Button key="router-chat-undo" plain dimColor label={undoLabel} onPress={undo} />}
          {!!shown.net && <Text tabular dimColor={!isExtra(f.chat)} color={isExtra(f.chat) ? 'warning' : undefined} wrap="truncate-end">{net}</Text>}
          {behind && <Button key="router-update-tip" plain label="Update available" onPress={open('settings')} />}
        </Box>
        <Box key="router-buttons" flexDirection="row" alignItems="center" columnGap={2} flexGrow={1} justifyContent="flex-end">
          {!!shown.hit && <Text tabular dimColor>{shown.hit}</Text>}
          <Button key="router-cache" plain dimColor={!warn && cacheLabel !== 'Cache'} onPress={open('cache')}><Text tabular {...(warn ? { color: 'warning' as const } : {})}>{cacheLabel}</Text></Button>
          {!!shown.power && <Button key="router-power" plain dimColor={f.v.isOn} label={power} onPress={() => setChat($, s, f.v.isOn ? 'off' : 'both').then(() => $.ui.toast(f.v.isOn ? 'Router off for this chat' : 'Router on for this chat'))} />}
          {!!shown.awake && <Button key="router-awake" plain dimColor={!f.chatAwake} label={awakeLabel} onPress={() => setChatAwake($, s, !f.chatAwake).then(() => $.ui.toast(f.chatAwake ? 'Keep awake off for this chat' : 'Keep awake on for this chat'))} />}
          {!!shown.switches && <Button key="router-switches" plain label="Switches" onPress={open('switches')} />}
          {!!shown.board && <Button key="router-board" plain label="Board" onPress={board} />}
          <Button key="router-stats" plain label="Stats" onPress={open('stats')} />
          <Button key="router-settings" plain label="Settings" onPress={open('settings')} />
        </Box>
        {whyCards}
      </Box>
    )
    // An offer gets its own row, so the model and the savings above never truncate; buttons do the switch.
    const advised = f.v.isOn ? await read($, advice) : null
    const offer = advised && offerable(advised.model, f.feats) === advised.model ? advised : null
    const isNew = (await $.session.usage().catch(() => undefined))?.context.tokens === undefined // nothing answered yet: no cache to lose
    const from = await $.session.model()
    const press = (model: string) => <Button key="router-switch" variant="primary" label={switchLabel(s, from, model)} onPress={() => switchChat($, s, model)} />
    const costs = (model: string, usd?: number) => switchCost(usd, isNew, switchLabel(s, from, model).startsWith('Compact'))
    // a switch pressed during a turn waits for its end; Cancel drops it
    const waitRow = s.waiting
      ? (
          <Box key="router-offer" flexDirection="row" flexWrap="wrap" alignItems="center" columnGap={2} {...rowAir(e)} width={e.props.bodyColumns}>
            <Text color="warning" wrap="wrap">{s.waiting.label}: queued, it runs when Claude's reply finishes.</Text>
            <Button key="router-wait-cancel" plain dimColor label="Cancel" onPress={() => { s.waiting = undefined; $.ui.invalidate('ui.render') }} />
          </Box>
        )
      : null
    // the model arrows aimed at another model: the switch waits for this row's button, which names the cost first
    const aim = f.v.isOn && s.modelAim ? s.modelAim : undefined
    const aimCompacts = aim ? compactsFirst(from, aim, s.lastContext, s.answered ?? 0) : false
    const aimRow = aim
      ? (
          <Box key="router-offer" flexDirection="row" flexWrap="wrap" alignItems="center" columnGap={2} {...rowAir(e)} width={e.props.bodyColumns}>
            <Text color="warning" wrap="wrap">{pretty(aim)} for this chat?{costs(aim, rebuildUsd(aim, s.lastContext))}</Text>
            <Button key="router-switch" variant="primary" label={switchLabel(s, from, aim, { compact: aimCompacts, by: 'auto' })} onPress={() => moveModel($, s, aim, aimCompacts)} />
            <Button key="router-aim-no" plain dimColor label="Not now" onPress={() => { s.modelAim = undefined; $.ui.invalidate('ui.render') }} />
          </Box>
        )
      : null
    const offerRow = waitRow ?? aimRow ?? (offer
      ? (
          <Box key="router-offer" flexDirection="row" flexWrap="wrap" alignItems="center" columnGap={2} {...rowAir(e)} width={e.props.bodyColumns}>
            <Text color="warning" wrap="wrap">{offer.action === 'up' ? `The work ahead looks harder: ${pretty(offer.model)} fits it better.` : `The work ahead looks lighter: ${pretty(offer.model)} does it as well.`}{costs(offer.model, offer.usd)}</Text>
            {press(offer.model)}
            <Button key="router-offer-no" plain dimColor label="Not now" onPress={() => decline($, s)} />
          </Box>
        )
      : isHint && tip
        ? (
            <Box key="router-offer" flexDirection="row" flexWrap="wrap" alignItems="center" columnGap={2} {...rowAir(e)} width={e.props.bodyColumns}>
              <Text color="warning" wrap="wrap">{pretty(tip.model)} fits this task better{tip.cls === 'this task' ? '' : ` (${tip.cls})`}.{costs(tip.model, tip.usd)}</Text>
              {press(tip.model)}
              <Button key="router-hide" plain dimColor label="Dismiss" onPress={() => update($, isHidden, () => true)} />
            </Box>
          )
        : null)
    const lapsed = f.v.isOn && !offerRow ? await read($, cold) : null
    const coldRow = lapsed
      ? (
          <Box key="router-cold" flexDirection="row" flexWrap="wrap" alignItems="center" columnGap={2} {...rowAir(e)} width={e.props.bodyColumns}>
            <Text color="warning" wrap="wrap">{coldWords(lapsed, (await read($, away))?.stop)}</Text>
            <Button key="router-cold-compact" variant="primary" label="Compact first" onPress={() => switchChat($, s, null)} />
            <Button key="router-cold-keep" plain dimColor label="Keep it all" onPress={() => update($, cold, () => null)} />
          </Box>
        )
      : null
    // the away report: one row once you are back, gone with your next prompt (the Cache tab keeps it too)
    const kept = f.v.isOn && !offerRow && !coldRow ? await read($, away) : null
    const keptRow = kept
      ? (
          <Box key="router-away-row" flexDirection="row" flexWrap="wrap" alignItems="center" columnGap={2} {...rowAir(e)} width={e.props.bodyColumns}>
            <Text key="router-away" dimColor wrap="wrap">{awayWords(kept, f.hours)}</Text>
            {!kept.back && !kept.compacted && !kept.stop && f.chatAwake && <Button key="router-away-stop" plain dimColor label="Stop for this chat" onPress={() => setChatAwake($, s, false)} />}
          </Box>
        )
      : null
    const extra = offerRow ?? coldRow ?? keptRow
    return stack(extra ? <Box key="router-head" flexDirection="column" width={e.props.bodyColumns}>{row}{extra}</Box> : row)
  }).catch((_, e, next) => next(e))

  // The Router panel: a pane of its own with tabs, scrolled apart from the chat. Cache: what is in it, how long it stays
  // warm, what each move would cost. Stats: the card. Settings: this chat, this project, everywhere. Switches: to rate.
  on('ui.render', { component: 'Pane', requestId: PANEL }, async ($, e) => {
    const el = $.ui.resolve(e)
    const { Box, Text, Button } = el
    const Svg = 'Svg' in el ? el.Svg : undefined
    const W = e.props.bodyColumns
    const f = await facts($, s)
    const tab = await read($, panel)
    const shown: Tab = tab === 'switches' && !f.feats.labels ? 'cache' : tab
    const TABS: Array<[Tab, string]> = [['cache', 'Cache'], ['stats', 'Stats'], ['settings', 'Settings'], ...(f.feats.labels ? [['switches', 'Switches'] as [Tab, string]] : [])]
    const tabRow = (
      <Box key="router-tabs" flexDirection="row" flexWrap="wrap" alignItems="center" columnGap={2} {...rowAir(e)}>
        {/* every tab framed, the open one filled: a switch of tab never moves the others (owner pick 2026-11-27) */}
        {TABS.map(([t, label]) => <Button key={`router-tab-${t}`} {...(t === shown ? { variant: 'primary' as const } : {})} label={label} onPress={() => update($, panel, () => t)} />)}
        <Box flexGrow={1} />
        <Button key="router-panel-board" plain label="Board" onPress={() => openBoard($, s).catch(() => $.ui.toast('Could not open the board'))} />
      </Box>
    )
    // A block is its heading and its rows packed tight; one blank line between blocks, none inside one.
    type Item = ReturnType<typeof h> | false | null | undefined
    const heads = new WeakSet<object>()
    const page = (body: Item | Array<Item>) => {
      const blocks: Array<Array<ReturnType<typeof h>>> = [[]]
      for (const it of [body].flat()) {
        if (!it) continue
        if (heads.has(it as object)) blocks.push([it])
        else blocks[blocks.length - 1]!.push(it)
      }
      // the desktop's rows are taller (chips): a little air between rows there, and more between blocks
      const air = e.surface === 'desktop' ? 1 : 0
      return (
        <Box flexDirection="column" gap={1 + air} width={W}>
          {tabRow}
          {blocks.filter(b => b.length).map((b, i) => <Box key={`router-block-${i}`} flexDirection="column" {...(air ? { gap: air } : {})}>{b}</Box>)}
        </Box>
      )
    }

    // a label column, so every control starts at the same place
    const LABEL = 12
    const heading = (key: string, text: string, sub?: string) => {
      const el = <Box key={key} flexDirection="row" columnGap={2} flexWrap="wrap"><Text bold>{text}</Text>{sub && <Text dimColor>{sub}</Text>}</Box>
      heads.add(el as object)
      return el
    }
    const field = (key: string, label: string, kids: Array<ReturnType<typeof h> | false | null> | ReturnType<typeof h>) => (
      <Box key={key} flexDirection="row" alignItems="flex-start" gap={1}>
        <Box key={`${key}-label`} width={LABEL} flexShrink={0}><Text dimColor>{label}</Text></Box>
        <Box key={`${key}-kids`} flexDirection="row" alignItems="center" columnGap={2} flexWrap="wrap" flexShrink={1}>{kids}</Box>
      </Box>
    )
    const note = (text: string) => <Text dimColor wrap="wrap">{text}</Text>
    // one wrapping group, 1 cell apart: the frames already part them, and in the docked panel (~52 cells) a 2-cell gap
    // left "[ Both ]" alone on a line (live terminal, 2026-11-27)
    const choices = <V extends string>(key: string, options: Array<[V, string]>, value: V, set: (v: V) => unknown, dot?: (v: V) => string | undefined) => [
      <Box key={`${key}-opts`} flexDirection="row" flexWrap="wrap" alignItems="center" columnGap={1} {...rowAir(e)}>{options.map(([v, text]) => {
        // every option framed, the picked one filled: a pick never moves the row, and each option reads as a button
        // (owner pick 2026-11-27; tests/uikit.ts choiceIssues)
        const look = v === value ? { variant: 'primary' as const } : {}
        const color = dot?.(v)
        // no label with a dot: the desktop draws a label in place of the children
        return color
          ? <Button key={`${key}-${v}`} {...look} onPress={() => set(v)}><Text color={color}>●</Text> {text}</Button>
          : <Button key={`${key}-${v}`} label={text} {...look} onPress={() => set(v)} />
      })}</Box>,
    ]
    const ONOFF: Array<['on' | 'off', string]> = [['on', 'On'], ['off', 'Off']]
    const model = f.main?.model ?? s.cfg.main.model
    const usage = await $.session.usage({ breakdown: 'summary' }).catch(() => undefined)
    const bd = usage?.context.breakdown
    const limit = usage?.context.window ?? bd?.rawMaxTokens ?? 1_000_000 // the model's own limit (rawMaxTokens may be a smaller compaction window)
    const cached = s.lastContext >= 1000

    if (shown === 'cache') {
      const left = cached ? minutesLeft(s.prev.at, f.at, 60) : undefined
      if (left && !s.minuteTick) s.minuteTick = $.clock.after(60_000, () => { s.minuteTick = undefined; $.ui.invalidate('ui.render') })
      const used = (bd?.categories ?? []).filter(c => c.kind === 'used' && c.tokens >= 500)
      const usedTotal = used.reduce((a, c) => a + c.tokens, 0)
      const BAR = Math.max(10, Math.min(60, W - 2))
      const bar = usedTotal > 0 && (
        <Box key="router-cache-bar" flexDirection="row" width={BAR}>
          {used.map(c => <Box key={`router-cache-seg-${c.name}`} width={Math.max(1, Math.round((c.tokens / usedTotal) * BAR))} height={1} backgroundColor={c.color} />)}
        </Box>
      )
      // /clear keeps what every chat starts with (system prompt, tools, memory files) and drops the conversation
      const base = used.filter(c => !/messag|conversation/i.test(c.name)).reduce((a, c) => a + c.tokens, 0)
      // label and price in fixed columns (prices right-aligned, so they line up); the note beside them, or under them when narrow
      const pair = (label: string, value: string) => [
        <Box key="l" width={17} flexShrink={0}><Text>{label}</Text></Box>,
        <Box key="v" width={11} flexShrink={0} justifyContent="flex-end"><Text bold>{value}</Text></Box>,
      ]
      const cost = (key: string, label: string, value: string, note: string) => W < 64
        ? (
            <Box key={key} flexDirection="column">
              <Box flexDirection="row" gap={2}>{pair(label, value)}</Box>
              <Box marginLeft={2}><Text dimColor wrap="wrap">{note}</Text></Box>
            </Box>
          )
        : (
            <Box key={key} flexDirection="row" gap={2}>
              {pair(label, value)}
              <Box flexShrink={1}><Text dimColor wrap="wrap">{note}</Text></Box>
            </Box>
          )
      const kept = await read($, away)
      const Progress = 'Progress' in el ? el.Progress : undefined
      return page([
        heading('router-cache-h', cached ? `Cache: ${kt(s.lastContext)} of ${kt(limit)}` : 'Cache: empty'),
        !cached && note('Nothing cached yet: this fills after the first reply.'),
        cached && (left !== undefined
          ? Progress
            ? <Progress key="router-cache-time" label="Warm for" value={left} max={60} valueText={left ? `${left} min more` : 'expired'} color={left > 10 ? 'success' : 'warning'} />
            : <Text key="router-cache-time">{left ? `${left} min left before it expires` : 'Expired: the next message re-reads the chat'}</Text>
          : null),
        cached && note('Each message, a keep-awake nudge too, starts the hour again.'),
        bar,
        ...used.map(c => (
          <Box key={`router-cache-row-${c.name}`} flexDirection="row" gap={1}>
            <Text color={c.color}>■</Text>
            {/* 23: "MCP server instructions", the longest category, whole (it was cut at 15, live terminal 2026-11-27) */}
            <Box width={23} flexShrink={0}><Text wrap="truncate-end">{c.name}</Text></Box>
            <Box width={11} flexShrink={0} justifyContent="flex-end"><Text dimColor>{kt(c.tokens)}</Text></Box>
          </Box>
        )),
        heading('router-cost-h', 'What it costs now'),
        ...(cached
          ? [
              cost('router-cost-lose', 'Lose the cache', money(f.sheet.reset), 'an hour idle: the next message rewrites it'),
              ...f.sheet.switches.map(x => cost(`router-cost-${x.model}`, `Switch to ${pretty(x.model)}`, money(x.usd), 'rewrites the chat on that model')),
              cost('router-cost-compact', 'Compact now', about(f.sheet.compact), 'a summary replaces the chat'),
              ...(base ? [cost('router-cost-clear', 'Clear (/clear)', about(rebuildUsd(model, base)), 'a new chat: system prompt and tools only')] : []),
              cost('router-cost-ping', 'Keep it warm', about(f.sheet.ping), 'a nudge, every 50 min while you are away'),
            ]
          : [note('Costs show once something is cached.')]),
        heading('router-awake-h', 'Keep awake, this chat'),
        field('router-chat-awake', 'Nudges', [...choices('router-chat-awake', ONOFF, f.chatAwake ? 'on' : 'off', v => setChatAwake($, s, v === 'on')), note(awakeCell(s, f).sub)]),
        kept && <Text key="router-away-tab" dimColor wrap="wrap">{awayWords(kept, f.hours)}</Text>,
      ])
    }

    if (shown === 'stats') {
      const c = cells(s, f)
      const fit = cardLayout(W)
      const src = statsSvg(c, f.turns, fit.width, fit.perRow, f.spend, reroutedNote(f.v))
      return page(Svg
        ? <Svg key="router-card" isInteractive source={src} {...svgSize(src)} alt={c.map(x => `${x.label} ${x.value}, ${x.sub}`).join('; ')} />
        : (
            <Box key="router-card" flexDirection="row" flexWrap="wrap" gap={2}>
              {c.map(x => (
                <Box key={x.label} flexDirection="column" width={Math.max(14, Math.floor(W / 4) - 2)}>
                  <Text dimColor wrap="truncate-end">{x.label}</Text>
                  <Text bold wrap="truncate-end">{x.value}</Text>
                  <Text dimColor wrap="truncate-end">{x.sub}</Text>
                </Box>
              ))}
            </Box>
          ))
    }

    if (shown === 'switches') {
      // newest first; a labelled one shows its label, the rest 👍 👎 (Settings > Training)
      const list = [...(await read($, switches))].reverse()
      const side = (m: string, eff: string) => `${pretty(m)}${eff ? ` ${eff}` : ''}`
      const rows = list.map(w => (
        <Box key={`router-sw-${w.id}`} flexDirection="row" flexWrap="wrap" alignItems="center" columnGap={2}>
          <Text wrap="truncate-end"><Text dimColor>{new Date(w.at).toTimeString().slice(0, 5)} {w.who === 'main' ? 'chat' : w.who}</Text> {side(w.fromModel, w.fromEffort)} → {side(w.toModel, w.toEffort)}<Text dimColor>{w.cls ? ` · ${w.cls}` : ''}</Text></Text>
          {w.label
            ? <Text dimColor>{w.label === 'good' ? '👍 kept' : w.kind === 'pick' || w.kind === 'effort' ? '👎 went back' : '👎 noted'}</Text>
            : [
                <Button key={`router-sw-up-${w.id}`} plain label="👍" onPress={() => rateSwitch($, s, w.id, 'good')} />,
                <Button key={`router-sw-down-${w.id}`} plain label="👎" onPress={() => rateSwitch($, s, w.id, 'bad')} />,
              ]}
        </Box>
      ))
      return page(rows.length ? rows : <Text key="router-sw-none" dimColor wrap="wrap">No switches in this chat yet. Each model or effort change the router makes shows here, to rate.</Text>)
    }

    // Settings
    const picked = await read($, chat)
    const globalOn = f.m.global !== 'off'
    const projectOn = f.m.project === null ? globalOn : f.m.project !== 'off'
    const widgetOpen = await read($, isWidgetOpen)
    const t = await read($, tools)
    const busy = await read($, updating)
    const cli = (k: Tool) => {
      const x = t?.tools[k]
      // one tool a line, the names in a column of their own, so versions and buttons line up
      return (
        <Box key={`router-cli-${k}`} flexDirection="row" alignItems="center" columnGap={2}>
          <Box width={11} flexShrink={0}><Text>{TOOL_NAMES[k]}</Text></Box>
          <Text>{x?.have ?? (t ? 'not found' : '…')}</Text>
          {busy === k
            ? <Text dimColor>updating…</Text>
            : x?.isBehind
              ? <Button key={`router-up-${k}`} variant="primary" label={`Update to ${x.latest}`} onPress={() => runUpdate($, s, k)} />
              : k === 'antigravity' && x?.have
                ? <Button key={`router-up-${k}`} plain dimColor label="Check for update" onPress={() => runUpdate($, s, k)} />
                : <Text dimColor>{x?.latest ? 'latest' : ''}</Text>}
        </Box>
      )
    }
    // the switch, and what it does on its own line under it: one shape for every feature, however wide the panel
    const feat = (k: keyof Features, label: string, text: string) => field(`router-f-${k}`, label, (
      <Box key={`router-f-${k}-col`} flexDirection="column" flexShrink={1}>
        <Box flexDirection="row" columnGap={2}>{choices(`router-f-${k}`, ONOFF, f.feats[k] ? 'on' : 'off', v => setEverywhereHere($, s, k, v === 'on'))}</Box>
        {note(text)}
      </Box>
    ))

    // The allowed efforts, one line an end; a level past the other end brings that end along
    const LEVELS: Array<[string, string]> = [['low', 'Low'], ['medium', 'Medium'], ['high', 'High'], ['xhigh', 'Extra high'], ['max', 'Max']]
    const rangeEnd = (end: 'min' | 'max', when: string, levels: Array<[string, string]>) => (
      <Box key={`router-range-${end}`} flexDirection="row" flexWrap="wrap" alignItems="center" columnGap={2} {...rowAir(e)}>
        <Box width={7} flexShrink={0}><Text dimColor>{when}</Text></Box>{choices(`router-range-${end}`, levels, f.range[end], v => setEffortRange($, moveRange(f.range, end, v)))}
      </Box>
    )

    // Compact at: this chat's own point (the router compacts it between turns), on a slider coloured by cost
    const at = await compactAtSetting($)
    const isSized = bd?.autocompactSource === 'settings' || bd?.autocompactSource === 'env' // a size of the person's own, not auto
    const isEngineOff = bd?.isAutoCompactEnabled === false // auto-compact switched off in Claude Code: only this chat's own point compacts
    const engineAt = isEngineOff ? limit : engineCompactAt(bd?.autoCompactThreshold, isSized, limit)
    const ownWindow = engineWindowFor(at ?? 0, limit)
    const compactPick = at ? String(at) : isSized ? 'mine' : 'auto'
    const pickCompact = async (v: string) => {
      await setOwnCompactAt($, s.session, Number(v) || null)
      if (v === 'auto' && (isSized || s.windowAsk)) askEngineWindow($, s, 'auto')
      $.ui.invalidate('ui.render')
    }
    const isProjects = bd?.autocompactSource === 'settings' && await projectWindow($)
    const sizedName = isProjects ? 'Project default' : 'Your default'
    const wholes: Array<[string, string]> = [['auto', 'Auto'], ...(isSized ? [['mine', sizedName] as [string, string]] : [])]
    const growth = chatGrowth(s) ?? s.keptGrowth
    const points = compactPoints(limit)
    const best = growth === undefined ? undefined : cheapestPoint(model, growth, limit)
    const look = (v: number) => (growth === undefined || best === undefined ? '#8a8f98' : toneColor(compactTone(model, v, growth, best)))
    const step = limit > 400_000 ? 25_000 : 10_000
    const min = Math.min(points[0] ?? step * 5, limit)
    const zones: Array<[number, string]> = []
    for (let v = min; v <= limit; v += step) { const c = look(v); const z = zones[zones.length - 1]; if (z && z[1] === c) z[0] = v; else zones.push([v, c]) }
    const value = Math.min(limit, Math.max(min, at ?? engineAt))
    const marks: Array<[number, string, string]> = [...(isEngineOff ? [] : [[engineAt, '│', '#8a8f98'] as [number, string, string]]), ...(best ? [[best, '★', '#4f9a5c'] as [number, string, string]] : []), ...(cached ? [[s.lastContext, '▲', '#5b8def'] as [number, string, string]] : [])]
    const sliderProps: SliderProps = { min, max: limit, step, value, zones, marks }
    const Client = 'Client' in el ? el.Client : undefined
    const Select = 'Select' in el ? el.Select : undefined
    const slideW = Math.max(12, Math.min(72, W - LABEL - 2))
    // the desktop: the slider as a picture (its font is proportional) over a row of points to press, each dot in its
    // cost colour; a terminal: the text slider to drag; elsewhere a list
    const dots = choices('router-compact-dot', [...wholes, ...points.map(p => [String(p), p === best ? `${kt(p)} ★` : kt(p)] as [string, string])], compactPick, pickCompact, v => (Number(v) ? look(Number(v)) : '#8a8f98'))
    const pic = Svg && e.surface === 'desktop' && sliderSvg(sliderProps, Math.max(200, Math.min(560, slideW * 8)))
    const slider = Svg && pic
      ? [<Svg key="router-compact-pic" source={pic} {...svgSize(pic)} alt={`Compact at ${kt(value)}, from ${kt(min)} to ${kt(limit)}`} />, <Box key="router-compact-dots" flexDirection="row" flexWrap="wrap" columnGap={2}>{dots}</Box>]
      : Client
        ? [...choices('router-compact-dot', wholes, compactPick, pickCompact), <Client key="router-compact-slider" module="./slider.tsx" props={sliderProps} width={slideW} height={3} />]
        : Select
          ? [<Select key="router-compact-select" label="Compact at" options={[...wholes.map(([value, label]) => ({ value, label })), ...points.map(p => ({ value: String(p), label: p === best ? `${kt(p)}, cheapest` : kt(p) }))]} value={compactPick} onSelect={pickCompact} />]
          : []
    const src = bd?.autocompactSource === 'env' ? ' (CLAUDE_CODE_AUTO_COMPACT_WINDOW)' : isProjects ? ' (this project\'s settings)' : bd?.autocompactSource === 'settings' ? ' (your settings.json)' : ''
    // one Text a mark, so a narrow panel wraps between marks, never inside one; no "now" mark before anything is cached
    const legend = [cached ? `▲ now ${kt(s.lastContext)}` : '', best ? `★ cheapest ${kt(best)}` : '', isEngineOff ? '' : `│ Claude Code ${kt(engineAt)}${src}`].filter(Boolean)
    const here = at ?? engineAt
    const grows = growth === undefined ? "" : growth < 1000 ? `${Math.round(growth / 10) * 10} tokens` : kt(growth) // "0K" read as no growth; the house style has no decimals on K
    const acCost = growth === undefined
      ? 'The cheapest point shows after a few steps.'
      : `Compacting at ${kt(here)}: ${about(compactStepUsd(model, here, growth))} a step${best && best !== here ? `; at ${kt(best)}: ${about(compactStepUsd(model, best, growth))}` : ''}. This chat grows ${grows} a step.`
    const reach = at && at >= engineAt && !isEngineOff ? `Claude Code compacts at ${kt(engineAt)} first: make ${kt(at)} your default to reach it.` : ''

    return page([
      heading('router-h-chat', 'This chat', 'kept after a restart'),
      field('router-chat', 'Routing', choices('router-chat', [['off', 'Off'], ['effort', 'Effort'], ['models', 'Models'], ['both', 'Both']], f.chatMode, v => setChat($, s, v))),
      field('router-model', 'Model', choices('router-model', [['auto', 'Auto'], ['haiku', 'Haiku'], ['sonnet', 'Sonnet'], ['opus', 'Opus'], ['fable', 'Fable']], picked.by === 'you' ? family(picked.model ?? s.cfg.main.model) : 'auto', v => pickModel($, s, v), v => (v === 'auto' ? undefined : modelColor(v)))),
      (() => {
        // one step down or up, now or after a compaction; at the ends the buttons stay, dimmed, so the row never shifts
        const cur = family(picked.model ?? model)
        const ctx = s.lastContext
        const move = (dir: 1 | -1, compact: boolean) => {
          const to = nextFamily(cur, dir)
          const key = `router-move-${dir < 0 ? 'down' : 'up'}${compact ? '-compact' : ''}`
          if (!to) return <Button key={key} plain dimColor label={dir < 0 ? 'Lower' : 'Higher'} onPress={() => endToast($, cur, dir)} />
          const usd = compact ? stepUsd(cur, ctx, COMPACT_OUT) + rebuildUsd(to, Math.min(ctx, COMPACT_KEEP)) : rebuildUsd(to, ctx)
          return <Button key={key} label={`${pretty(to)}${ctx >= 1000 ? ` · ${money(usd)}` : ''}`} onPress={() => moveModel($, s, to, compact)} />
        }
        // two rows, so each button is only the model and its cost and fits the docked panel
        const line = (when: string, compact: boolean) => (
          <Box key={`router-move-${compact ? 'later' : 'now'}`} flexDirection="row" flexWrap="wrap" alignItems="center" columnGap={2} {...rowAir(e)}>
            <Text dimColor>{when}</Text>{move(-1, compact)}{move(1, compact)}
          </Box>
        )
        return field('router-move', 'Move', <Box key="router-move-col" flexDirection="column" flexShrink={1} {...rowAir(e)}>{line('Now', false)}{line('After compact', true)}</Box>)
      })(),
      field('router-effort', 'Effort', choices('router-effort', [['auto', 'Auto'], ...LEVELS.filter(([v]) => inRange(v, f.range) === v || v === picked.effort)], picked.effort ?? 'auto', v => setChatEffort($, s, v === 'auto' ? null : v), v => (v === 'auto' ? undefined : shade(model, v, 'dark')))),
      field('router-chat-awake', 'Keep awake', [...choices('router-chat-awake', ONOFF, f.chatAwake ? 'on' : 'off', v => setChatAwake($, s, v === 'on')), note('Wins over Everywhere.')]),
      field('router-compact', 'Compact at', (
        <Box key="router-compact-col" flexDirection="column" flexShrink={1} {...(e.surface === 'desktop' ? { gap: 1 } : {})}>
          <Text key="router-compact-value" bold>{at ? kt(at) : isEngineOff ? 'Off in Claude Code' : `${isSized ? sizedName : 'Auto'}: ${kt(engineAt)}`}</Text>
          {slider}
          <Box flexDirection="column">
            <Box key="router-compact-legend" flexDirection="row" flexWrap="wrap" columnGap={2}>{legend.map(t => <Text key={t} dimColor wrap="wrap">{t}</Text>)}</Box>
            <Text dimColor wrap="wrap">{acCost}</Text>
            {!!reach && <Text color="warning" wrap="wrap">{reach}</Text>}
            {!!s.windowAsk && <Text dimColor wrap="wrap">Claude Code takes the change when this turn ends.</Text>}
          </Box>
          {!!at && !isEngineOff && ownWindow >= ENGINE_WINDOW_MIN && <Box key="router-compact-default"><Button key="router-compact-default-set" plain label={`Make ${kt(at)} my default for ${pretty(await $.session.model())}`} onPress={() => { askEngineWindow($, s, ownWindow, at); $.ui.invalidate('ui.render') }} /></Box>}
        </Box>
      )),
      ...(f.m.isProject
        ? [
            heading('router-h-project', `This project: ${s.project}`),
            field('router-project', 'Routing', [...choices('router-project', ONOFF, projectOn ? 'on' : 'off', v => setScope($, s, 'project', v)), note('Wins over Everywhere.')]),
          ]
        : []),
      heading('router-h-all', 'Everywhere'),
      field('router-global', 'Routing', choices('router-global', ONOFF, globalOn ? 'on' : 'off', v => setScope($, s, 'global', v))),
      field('router-units', 'Units', [...choices('router-units', [['usd', 'Dollars'], ['plan', 'Plan %']], f.units, v => setUnits($, v === 'plan' ? 'plan' : 'usd')), note(!f.plan?.week ? 'no plan usage reported here' : f.plan.rate ? `1% of your week ≈ ${money(f.plan.rate)}` : 'Plan % starts after 3 points of use')]),
      field('router-range', 'Efforts', (
        <Box key="router-range-col" flexDirection="column" flexShrink={1} {...rowAir(e)}>
          {rangeEnd('min', 'Lowest', LEVELS.slice(0, 3))}
          {rangeEnd('max', 'Highest', LEVELS.slice(1))}
          {note('for the router and subagents; one you ask for still wins')}
        </Box>
      )),
      feat('fable', 'Fable tips', 'offer Fable when a task fits it'),
      feat('autoSwitch', 'Move down', 'to a cheaper model when the cache rebuild pays back'),
      feat('sizing', 'Helpers', 'reader and researcher on Haiku or Sonnet by job size'),
      feat('pastes', 'Big pastes', 'over 10K tokens: a cheaper model reads it first'),
      feat('awake', 'Keep awake', 'nudges keep an idle chat warm, then it compacts'),
      field('router-awake-hours', 'Keep it for', choices('router-awake-hours', AWAKE_HOURS.map(h => [String(h), `${h}h`] as [string, string]), String(f.hours), v => setAwakeHours($, Number(v)))),
      feat('labels', 'Training', 'log switches to rate (no prompt text)'),
      heading('router-h-tools', 'Tools'),
      field('router-clis', 'Versions', <Box key="router-clis-col" flexDirection="column" flexShrink={1}>{cli('claude')}{cli('codex')}{cli('antigravity')}</Box>),
      <Box key="router-more" flexDirection="row" flexWrap="wrap" alignItems="center" columnGap={2} marginLeft={LABEL + 1}>
        <Button key="router-recheck" plain label="Re-check versions" onPress={() => refreshTools($, s, true)} />
        <Button key="router-widget" plain label={widgetOpen ? 'Hide widget' : 'Show widget'} onPress={() => showWidget($, !widgetOpen)} />
        <Button key="router-rules" plain label="Edit rules" onPress={() => editRules($, s).catch(() => $.ui.toast('Could not open routing.json'))} />
      </Box>,
      field('router-version', 'Router', [<Text key="router-version-now">{VERSION}</Text>, note('running now')]),
    ])
  })

  // The Compact at slider (hooks/slider.tsx) posts the point picked.
  on('ui.message', async ($, e, next) => {
    if (e.element === 'router-compact-slider') {
      const v = Number((e.data as { value?: unknown } | null)?.value)
      if (Number.isFinite(v) && v > 0) await setOwnCompactAt($, s.session, v)
    }
    return next(e)
  })

  // The widget: a glance in the session rail (clicks may not reach it there); expanded, the Stats card.
  // keep-awake's nudge and its one-phrase reply draw nothing (ctrl+o still shows the nudge); the band reports them
  on('ui.render', { component: 'UserMessage' }, async ($, e, next) => {
    if (e.props.origin.kind !== 'plugin' || e.props.text !== AWAKE_TEXT || e.props.isExpanded) return next(e)
    const { Box } = $.ui.resolve(e)
    return <Box />
  })
  on('ui.render', { component: 'AssistantMessage' }, async ($, e, next) => {
    if (!isNudgeReply(e.props.text)) return next(e)
    const { Box } = $.ui.resolve(e)
    return <Box />
  })

  // the main chat's open turn: a question or permission dialog waiting on you keeps it open
  on('turn.start', async (_, e, next) => { if (e.agentId === undefined) s.openTurn = e.turnId; return next(e) })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const el = $.ui.resolve(e)
    const { Box, Button, Text } = el
    const Svg = 'Svg' in el ? el.Svg : undefined
    const f = await facts($, s)
    const line = (key: string, label: string, value: string) => (
      <Box key={key} flexDirection="row" justifyContent="space-between" gap={2}>
        <Text>{label}</Text>
        <Text dimColor wrap="truncate-end">{value}</Text>
      </Box>
    )
    if (e.props.placement === 'widget') {
      return (
        <Box flexDirection="column" gap={1}>
          {line('w-now', 'Routing', f.v.isOn ? f.now : `off ${f.where}`)}
          {line('w-saved', isExtra(f.chat) ? 'Extra this chat' : 'Saved this chat', `${money(Math.abs(net(f.chat)))} · ${netPct(f.chat)}%`)}
          {s.lastContext >= 1000 && line('w-cache', 'Cache', `${Math.round(s.lastContext / 1000)}K · losing it ${money(f.sheet.reset)}`)}
          {s.lastContext >= 1000 && line('w-switch', 'Switch costs', f.sheet.switches.map(x => `${pretty(x.model)} ${money(x.usd)}`).join(', '))}
          {s.lastContext >= 1000 && line('w-keep', 'Keep or compact', `warm ${about(f.sheet.ping)} a nudge · compact ${about(f.sheet.compact)}`)}
          {Svg && f.turns.length > 1 && <Svg key="w-bars" isInteractive source={barsSvg(f.turns, 220, 24)} width={220} height={24} alt={`Cost of the last ${f.turns.length} turns against no router`} />}
        </Box>
      )
    }
    const c = cells(s, f)
    return (
      <Box flexDirection="column" gap={1}>
        {Svg
          ? <Svg key="p-card" isInteractive source={statsSvg(c, f.turns, 360, 2, f.spend, reroutedNote(f.v))} width={360} alt={c.map(x => `${x.label} ${x.value}, ${x.sub}`).join('; ')} />
          : c.map(x => line(`p-${x.label}`, x.label, `${x.value} · ${x.sub}`))}
        {sheetLine(s, f) && <Text key="p-sheet" dimColor wrap="wrap">{sheetLine(s, f)}</Text>}
        <Box flexDirection="row" gap={2}>
          <Button key="p-board" plain label="Open board" onPress={() => openBoard($, s).catch(() => $.ui.toast('Could not open the board'))} />
        </Box>
      </Box>
    )
  })
}

