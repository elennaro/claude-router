import { expect, mock, test } from 'claude-code/testing'

import {
  BUILTIN, CLASS_LABELS, adviseSwitch, EFFORT_RANGE, effortRangeOf, effortRank, inRange, moveRange, shiftEffort, rank, agentTier, autoModel, needsSecondSample, briefHash, briefTier, stepUp, classifyByRules, costUsd, firstModel, isCacheBreak, isContinuation, merge, parseJev, parseSessionCheck, parseMood, raiseEffort, moodPrompt, longRun, readLabel, spawnPick, turnEffort, withoutRouter, rebuildUsd, stepUsd, switchMath, remainingSteps, quickPays, type Life, sessionCheckSystem, briefPaths, sizeOf, bucket, estTokens, keepsRaw, pasteModel, pasteSystem, offloaded, cacheSheet, coldMath, awakeNext, AWAKE_TEXT, returnCurve, nudgePays, backAtAll, writeOverRead, parseDone, type Gap, isNudgeReply, compactStepUsd, cheapestPoint, engineCompactAt, windowIn, withWindow, compactPoints, compactTone, compactsPer100,
} from '../hooks/policy'
import { everywhereOf, resolveAwake } from '../hooks/chat-settings'
import { decideEffort, decideModel, modeSwitches, type EffortIn } from '../hooks/decide'
import { addWhy, cacheClock, minutesLeft, whoWords, whyWords, boardHtml, cacheStrength, cardLayout, hitPct, svgSize, switchCost, netWords, planFmt, planRate, savedUsd, shade, statsSvg, toneColor, withMode } from '../hooks/view'
import { RUNNER, type Step, bucketsOf, labelOf, livesOf } from '../hooks/db'
import { shield } from '../hooks/guard'
import { type SliderProps, scale, sliderSvg } from '../hooks/slider'
import { VERSION } from '../hooks/version'
import { oneRowOverflow, walk } from './uikit'

test("the router's own error never blocks the person's work: the event passes once, one warning", { timeoutMs: 20_000 }, async () => {
  const toasts: Array<string> = []
  const $ = { ui: { toast: (t: string) => toasts.push(t) } }
  const calls: Array<string> = []
  const next = async (x: string) => { calls.push(x); return `done:${x}` }
  // fails before passing it on: the original event goes on
  expect(await shield($, 'e1' as string, next, async go => { throw new Error('boom'); return go('changed') })).toBe('done:e1')
  // fails after passing it on: the result already given stands, and next is not called again
  expect(await shield($, 'e2' as string, next, async go => { await go('e2-routed'); throw new Error('late') })).toBe('done:e2-routed')
  // no error: whatever the hook returns
  expect(await shield($, 'e3' as string, next, async go => go('e3-routed'))).toBe('done:e3-routed')
  expect(calls).toEqual(['e1', 'e2-routed', 'e3-routed'])
  expect(toasts.length).toBe(1)
})

const CFG = merge(BUILTIN, {
  main: { model: 'opus', effort: 'medium' },
  classes: {
    critique: { model: 'opus', effort: 'high', floor: true },
    explore: { model: 'haiku', effort: 'medium' },
    mechanical: { model: 'haiku', effort: 'low' },
    'final-copy': { model: 'opus', effort: 'low', floor: true },
    architecture: { model: 'opus', effort: 'high', floor: true },
  },
  agents: { 'leak-checker': { class: 'mechanical' }, writer: { model: 'opus', effort: 'high' } },
  keywords: { architecture: ['seat budget'] },
})

test('rules pick the class, floors first; other languages go to the classifier', { timeoutMs: 20_000 }, async () => {
  expect(classifyByRules('please review this PR for bugs', CFG)).toBe('code-review') // a PR review is code review, not creative critique
  expect(classifyByRules('find where the config lives', CFG)).toBe(undefined) // a cheaper class by a broad rule: the classifier decides
  expect(classifyByRules('rework the seat budget logic', CFG)).toBe('architecture')
  expect(classifyByRules('hello there', CFG)).toBe(undefined)
  expect(classifyByRules("what's the weather?", CFG)).toBe('explore')
  expect(classifyByRules('whats the NVDA price for last 2 days?', CFG)).toBe('explore')
  expect(classifyByRules('какая погода завтра в Лиссабоне', CFG)).toBe(undefined)
  expect(classifyByRules('проведи ревью архитектуры', CFG)).toBe(undefined)
  expect(classifyByRules('add a weather widget to the app', CFG)).toBe(undefined)
})

test('a broad rule never routes cheaper on its own (eval 2026-11-18 false-cheap cases)', { timeoutMs: 20_000 }, async () => {
  const cfg = merge(CFG, { classes: { brainstorm: { model: 'sonnet', effort: 'high' } } })
  expect(classifyByRules('ReminderSchedulerTest fails 1 in 5 runs on CI, never locally. log attached, find why', cfg)).toBe(undefined)
  expect(classifyByRules('find a better word than "effortless" in the tagline', cfg)).toBe(undefined)
  expect(classifyByRules('write the 60s voice-over with 3 hooks for the cafe promo', cfg)).toBe(undefined)
  expect(classifyByRules('review the voice-over hooks', cfg)).toBe('critique') // a floor still wins by rule
  // the built-in table: explore sits at the default, so "find" leaves production debugging to the classifier
  expect(classifyByRules('Quick look please: two customers end up booked into the same slot. Find out why it happens', BUILTIN)).toBe(undefined)
  expect(classifyByRules("what's the weather in Porto tomorrow", BUILTIN)).toBe('explore') // a narrow rule that may route on its own
})


test('a session label keeps 60 characters and masks anything that looks like a secret', () => {
  expect(labelOf('<system-reminder>ctx</system-reminder>  fix   the parser')).toBe('fix the parser')
  expect(labelOf('connect to postgres://admin:S3cret@db:5432/app')).toBe('connect to postgres://admin:…@db:5432/app')
  expect(labelOf('use password=hunter2 and api_key: abc123 here')).toBe('use password=… and api_key: … here')
  expect(labelOf('token tok_abcdefghijklmnopqrstuvwxyz0123 leaked')).toBe('token … leaked')
  expect(labelOf('почему падает сборка'.repeat(5)).length).toBe(60)
  expect(labelOf('explain the key idea of monads')).toBe('explain the key idea of monads') // "key" as a word stays
})

test('Jev-style answers route only when confident', { timeoutMs: 20_000 }, async () => {
  const labels = ['explore', 'critique']
  expect(parseJev('explore 0.85', labels, 0.7)).toBe('explore')
  expect(parseJev('critique 0.4', labels, 0.7)).toBe(undefined)
  expect(parseJev('banana 0.99', labels, 0.7)).toBe(undefined)
  expect(parseJev('no idea', labels, 0.7)).toBe(undefined)
  expect(parseJev('Explore: 0.9', labels, 0.7)).toBe('explore')
})

test('an unsure investigation answer still names its class, so it can raise the turn; other unsure answers name none', () => {
  const labels = ['debugging', 'explore', 'learn-explain']
  expect(readLabel('debugging 0.55', labels, BUILTIN)).toEqual({ cls: 'debugging', sure: false })
  expect(readLabel('debugging 0.4', labels, BUILTIN)).toEqual({ cls: null, sure: false })
  expect(readLabel('learn-explain 0.6', labels, BUILTIN)).toEqual({ cls: null, sure: false })
  expect(readLabel('explore 0.75', labels, BUILTIN)).toEqual({ cls: 'explore', sure: false })
  expect(readLabel('explore 0.9', labels, BUILTIN)).toEqual({ cls: 'explore', sure: true })
})

test('short replies continue the current task', { timeoutMs: 20_000 }, async () => {
  expect(isContinuation('Yes, build it')).toBe(true)
  expect(isContinuation('Write a new LinkedIn post about our bike-sharing launch in Lisbon')).toBe(false)
  expect(isContinuation('tell me the weather')).toBe(false)
  expect(isContinuation('and the tests too')).toBe(true)
  expect(isContinuation('давай')).toBe(true) // short: a follow-up in any language
})

test('floor classes never drop effort below the main default', { timeoutMs: 20_000 }, async () => {
  expect(turnEffort('final-copy', CFG)).toBe('medium')
  expect(turnEffort('mechanical', CFG)).toBe('low')
  expect(turnEffort(null, CFG)).toBe(undefined)
  // a cheaper class's effort stays with its model: on Opus the turn keeps the default; on its own model it applies
  expect(turnEffort('mechanical', CFG, 'claude-opus-5-5')).toBe(undefined)
  expect(turnEffort('mechanical', CFG, 'haiku')).toBe('low')
  expect(turnEffort('critique', CFG, 'claude-sonnet-5-5')).toBe('high')
})

test('critique and architecture run at the default effort, while the measured raises stay high (live ledger 2026-12-11)', { timeoutMs: 20_000 }, async () => {
  for (const cls of ['critique', 'architecture']) {
    expect(turnEffort(cls, BUILTIN, 'claude-opus-5-5')).toBe(undefined)
    expect(BUILTIN.classes[cls]?.floor).toBe(true) // still never routed below the default
  }
  expect(BUILTIN.classes['critique']?.sub).toEqual({ model: 'opus', effort: 'high' }) // a subagent review stays on Opus high
  for (const cls of ['debugging', 'devops-config']) expect(turnEffort(cls, BUILTIN, 'claude-opus-5-5')).toBe('high')
  expect(turnEffort('rare-hard', BUILTIN, 'claude-opus-5-5')).toBe('xhigh')
})

test('on Fable a class effort of high or more runs one step lower', { timeoutMs: 20_000 }, async () => {
  expect(turnEffort('final-copy', BUILTIN, 'claude-opus-5-5')).toBe('high')
  expect(turnEffort('final-copy', BUILTIN, 'claude-fable-5-2')).toBe('medium')
  expect(turnEffort('rare-hard', BUILTIN, 'fable')).toBe('high')
  expect(turnEffort('rare-hard', BUILTIN, 'claude-opus-5-5')).toBe('xhigh')
  // medium is not lowered
  expect(turnEffort('x', { ...BUILTIN, classes: { x: { model: 'fable', effort: 'medium' } } }, 'fable')).toBe('medium')
})

test('built-in classes that sit at the default carry no effort, so a repo that raises its default lifts them too', () => {
  const prod = merge(BUILTIN, { main: { model: 'opus', effort: 'high' } }) // a production repo's routing.json
  const atDefault = ['explore', 'mechanical', 'docs', 'learn-explain', 'data-analysis', 'long-read', 'math', 'test-writing']
  for (const c of atDefault) expect([c, turnEffort(c, BUILTIN, 'claude-opus-5-5') ?? BUILTIN.main.effort]).toEqual([c, 'medium'])
  for (const c of atDefault) expect([c, turnEffort(c, prod, 'claude-opus-5-5') ?? prod.main.effort]).toEqual([c, 'high'])
  expect(turnEffort('debugging', prod, 'claude-opus-5-5')).toBe('high')
  expect(BUILTIN.classes.explore!.sub).toEqual({ model: 'haiku', effort: 'medium' }) // a subagent tier keeps its own effort
})

test('a turn moves mid-chat only to Haiku; a class has its own subagent tier; the built-in table keeps chat answers off Haiku', { timeoutMs: 20_000 }, async () => {
  const sonnetMech = merge(CFG, { classes: { mechanical: { model: 'sonnet', effort: 'high' } } })
  expect(autoModel('mechanical', 0, 'claude-opus-5-5', CFG)).toBe('haiku')
  expect(autoModel('mechanical', 0, 'claude-opus-5-5', sonnetMech)).toBe(undefined) // Sonnet's cache re-read costs more than the turn saves
  const sub = merge(CFG, { classes: { explore: { model: 'opus', effort: 'medium', sub: { model: 'haiku', effort: 'low' } } }, agents: { Explore: { class: 'explore' } } })
  expect(briefTier('explore', true, 'claude-opus-5-5', sub)).toMatchObject({ model: 'haiku', effort: 'low' })
  expect(agentTier('Explore', sub)).toMatchObject({ model: 'haiku', effort: 'low' })
  expect(needsSecondSample('explore', true, 'claude-opus-5-5', sub)).toBe(true)
  for (const c of Object.values(BUILTIN.classes)) expect(c.model).not.toBe('haiku')
  expect([BUILTIN.classes.explore!.sub?.model, BUILTIN.classes.mechanical!.sub?.model]).toEqual(['haiku', 'haiku'])
})

test('agents resolve through class references and direct tiers; a type with no entry is left to its brief', { timeoutMs: 20_000 }, async () => {
  expect(agentTier('leak-checker', CFG)?.model).toBe('haiku')
  expect(agentTier('writer', CFG)?.effort).toBe('high')
  expect(agentTier('Explore', CFG)?.model).toBe('haiku')
  expect(agentTier('something-new', CFG)).toBe(undefined)
})

test("the owner's rules hold on the built-in table", { timeoutMs: 20_000 }, async () => {
  const opusHigh = { model: 'opus', effort: 'high' }
  for (const c of ['debugging', 'code-review', 'security-review']) { // production investigation: Opus high or more, chat and subagent
    const t = BUILTIN.classes[c]!
    expect(rank(t.model) >= 3 && effortRank(t.effort!) >= effortRank(opusHigh.effort)).toBe(true)
    expect(rank(spawnPick({ brief: { cls: c, sure: true }, parentModel: 'claude-sonnet-5-5', personChose: false }, BUILTIN).model)).toBeGreaterThanOrEqual(3)
  }
  // Fable never automatic: not for a brief, a table entry or an owner's agents entry
  const owner = merge(BUILTIN, { agents: { writer: { class: 'final-copy' } } })
  expect(spawnPick({ tableTier: agentTier('writer', owner), parentModel: 'claude-opus-5-5', personChose: false }, owner).model).toBe('opus')
  expect(spawnPick({ brief: { cls: 'rare-hard', sure: true }, parentModel: 'claude-opus-5-5', personChose: false }, BUILTIN).model).toBe('opus')
  // no chat answer on Haiku; code below Opus only for scoped work the evals cleared
  for (const [c, t] of Object.entries(BUILTIN.classes)) expect([c, t.model]).not.toEqual([c, 'haiku'])
  expect(BUILTIN.classes['scoped-code']!.model).toBe('opus')
  // a Plan brief that is a migration gets the rule's extra effort on the same model
  const plan = spawnPick({ tableTier: agentTier('Plan', BUILTIN), rule: 'rare-hard', parentModel: 'claude-opus-5-5', personChose: false }, BUILTIN)
  expect([plan.model, plan.tier?.effort]).toEqual(['opus', 'xhigh'])
})

test('a brief moves a subagent only on a sure class; Fable is never automatic; a repeat climbs one tier', { timeoutMs: 20_000 }, async () => {
  const cfg = merge(CFG, { classes: { 'rare-hard': { model: 'fable', effort: 'high', floor: true } } })
  expect(briefTier('mechanical', true, 'claude-opus-5-5', cfg)).toEqual({ model: 'haiku', effort: 'low', class: 'mechanical' })
  expect(briefTier('mechanical', false, 'claude-opus-5-5', cfg)).toBe(undefined) // unsure: the parent's model
  expect(briefTier(null, true, 'claude-opus-5-5', cfg)).toBe(undefined)
  expect(briefTier('rare-hard', true, 'claude-opus-5-5', cfg)?.model).toBe('opus')
  expect(briefTier('rare-hard', true, 'claude-fable-5-2', cfg)?.model).toBe('fable')
  expect([stepUp('claude-haiku-5-5'), stepUp('sonnet'), stepUp('opus'), stepUp('fable')]).toEqual(['sonnet', 'opus', 'opus', 'fable'])
  // an unsure strong class raises (production debugging gets its effort), never lowers; a weak unsure one is a defined
  // task: the subagent default (Sonnet high), only ever lower than the parent; a brief never read keeps the parent
  const pick = (cls: string | null | undefined, parentModel: string) => spawnPick({ brief: { cls, sure: false }, parentModel, personChose: false }, cfg)
  expect(pick('debugging', 'claude-opus-5-5').tier?.effort).toBe(cfg.classes.debugging!.effort)
  expect(pick('debugging', 'claude-fable-5-2')).toEqual({ model: 'fable', tier: undefined })
  expect(pick('mechanical', 'claude-opus-5-5')).toEqual({ model: 'sonnet', tier: { model: 'sonnet', effort: 'high' } })
  expect(pick(null, 'claude-opus-5-5').model).toBe('sonnet') // read, no class: still a defined task
  expect(pick(undefined, 'claude-opus-5-5')).toEqual({ model: 'opus', tier: undefined }) // too short to read: the parent's
  expect(pick('mechanical', 'claude-haiku-5-5')).toEqual({ model: 'opus', tier: undefined }) // weak and unsure: lifted to the main default
  expect(pick('mechanical', 'claude-sonnet-5-5')).toEqual({ model: 'opus', tier: undefined }) // the default is never a raise or a stay
  // a sure class at the main tier is a defined task too; a class that raises effort keeps its own tier unless it has a sub
  expect(briefTier('docs', true, 'claude-opus-5-5', BUILTIN)?.model).toBe('sonnet')
  expect(briefTier('debugging', true, 'claude-opus-5-5', BUILTIN)).toMatchObject({ model: 'opus', effort: 'high' })
  expect(briefTier('scoped-code', true, 'claude-opus-5-5', BUILTIN)).toMatchObject({ model: 'sonnet', effort: 'high' })
  expect(briefTier('explore', true, 'claude-opus-5-5', BUILTIN)).toMatchObject({ model: 'haiku', effort: 'medium' })
  expect(briefTier('security-review', true, 'claude-opus-5-5', BUILTIN)).toMatchObject({ model: 'opus', effort: 'high' })
  expect(briefHash('Review  the\nauth module ')).toBe(briefHash('Review the auth module'))
  expect(briefHash('Review the auth module')).not.toBe(briefHash('Review the billing module'))
})

test('the no-router cost: the asked model and effort, a warm cache for a moved turn, no saving when nothing changed', () => {
  const u = { input_tokens: 1_000, output_tokens: 10_000, cache_read_input_tokens: 0, cache_creation_input_tokens: 80_000 }
  const usd = (n: number) => Math.round(n * 1e6) // micro-dollars
  // nothing changed (a Sonnet session the router left alone): the baseline is what it spent, not an Opus price
  expect(usd(withoutRouter({ model: 'sonnet', effort: 'medium' }, { model: 'claude-sonnet-5-5', effort: 'medium' }, u, 80_000))).toBe(usd(costUsd('sonnet', u))) // a cache write on the same model happens either way
  // a turn raised to high: with no router the step would cost 1/1.4 as much (measured as whole-answer cost), so extra
  const raised = withoutRouter({ model: 'opus', effort: 'medium' }, { model: 'opus', effort: 'high' }, u)
  expect(usd(raised)).toBe(usd(costUsd('opus', u) / 1.4))
  // a turn moved to Haiku wrote the chat into Haiku's cache; Opus would have read it warm
  const moved = withoutRouter({ model: 'opus', effort: 'medium' }, { model: 'haiku', effort: 'medium' }, u, 80_000)
  expect(usd(moved)).toBe(usd(costUsd('opus', { ...u, cache_creation_input_tokens: 0, cache_read_input_tokens: 80_000 })))
  expect(moved < costUsd('opus', u) / 2).toBe(true) // not the fake saving of pricing 80K as an Opus cache write
  // the next moved step reads Haiku's own cache: Opus would have read the same, and written the same new tokens
  const next = { input_tokens: 10, output_tokens: 500, cache_read_input_tokens: 80_000, cache_creation_input_tokens: 3_000 }
  expect(usd(withoutRouter({ model: 'opus', effort: 'medium' }, { model: 'sonnet', effort: 'medium' }, next, 80_000, true))).toBe(usd(costUsd('opus', next, true)))
})

test('prices: 1-hour cache writes cost 2x input, 5-minute ones 1.25x; Haiku past 100K costs 5x on every side', () => {
  const w = { input_tokens: 0, output_tokens: 0, cache_read_input_tokens: 0, cache_creation_input_tokens: 1_000_000 }
  expect(costUsd('opus', w, true)).toBe(8) // main thread: 1-hour entries (pricing page 2026-11-19: $8/M on Opus)
  expect(costUsd('opus', w)).toBe(5) // subagents: 5-minute entries
  const long = { input_tokens: 100_001, output_tokens: 1_000_000, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 }
  expect(Math.round(costUsd('haiku', long) * 100)).toBe(Math.round((100_001 * 0.5 / 1e6 + 2.5) * 100)) // output $2.50/M past 100K
})

test('the Stats card: two columns in a narrow band, bars up for more and down for less than no router', () => {
  expect(cardLayout(100)).toEqual({ width: 800, perRow: 4 })
  expect(cardLayout(50)).toEqual({ width: 400, perRow: 2 })
  expect(cardLayout(10).width).toBe(320) // never narrower than two readable columns
  const turn = (usd: number, baseUsd: number, cache?: { input: number; read: number; write: number }) => ({ id: 't', who: 'main', cls: 'debugging', model: 'opus', effort: 'high', picker: '', usd, baseUsd, steps: 1, cache })
  const svg = statsSvg([{ label: 'This chat', value: '$0.52 extra', sub: '', isExtra: true }], [turn(2, 1, { input: 10, read: 80, write: 10 }), turn(1, 2), turn(1, 1.01)], 400, 2)
  expect(svg).toContain('class="v x"')
  const bars = [...svg.matchAll(/<rect class="m-opus-2" x="[\d.]+" y="([\d.]+)" width="[\d.]+" height="([\d.]+)"/g)].map(m => [Number(m[1]), Number(m[2])])
  const mid = Number(svg.match(/<line class="d" x1="44" y1="([\d.]+)"/)![1]) - 0.5
  expect(bars).toHaveLength(3)
  expect(bars[0]![0]! + bars[0]![1]!).toBe(mid) // cost more: up from the no-router line
  expect(bars[1]![0]).toBe(mid + 1) // cost less: down from it
  expect(bars[0]![1]).toBe(35) // the biggest difference fills its half (36 px less the line)
  expect(bars[2]![1]).toBe(3.5) // square-root scale: 1/100 of the biggest is 1/10 of its height, not a 2 px floor
  expect(svg).toContain('<title>debugging: Opus high. $2.00 spent, $1.00 with no router (+$1.00). Cache hit 80%</title>')
  expect(svg.match(/<rect class="c" /g)).toHaveLength(1) // a cache square only where the hit is known
  // the cache squares are a section of their own under the spending chart, not part of it
  expect(svg.indexOf('Cache hit per turn')).toBeGreaterThan(svg.indexOf('Cost per turn vs no router'))
  expect(Number(svg.match(/<rect class="c" x="[\d.]+" y="([\d.]+)"/)![1])).toBeGreaterThan(mid + 36 + 24)
})

test('model colors: darker is more effort in both themes, dark steps get a ring on a dark page; the model band keeps price order', () => {
  expect([shade('opus', 'low'), shade('opus', 'medium'), shade('opus', 'high'), shade('opus', 'max')]).toEqual(['#e4a089', '#D97757', '#98533d', '#623627'])
  expect(shade('sonnet', 'xhigh', 'dark')).toBe(shade('sonnet', 'max', 'dark'))
  const lum = (h: string) => [1, 3, 5].reduce((a, i) => a + parseInt(h.slice(i, i + 2), 16), 0)
  expect(lum(shade('fable', 'max', 'dark'))).toBeLessThan(lum(shade('fable', 'high', 'dark'))) // darker is more effort on a dark page too
  expect(lum(shade('fable', 'low', 'dark'))).toBeGreaterThan(lum(shade('fable', 'medium', 'dark'))) // low is the lightest
  const dark = statsSvg([], [], 400, 2, {}, '').split('@media (prefers-color-scheme:dark)').at(-1)!
  expect(dark).toContain('.m-opus-3{stroke:#ffffff73') // the ring only on a dark page
  expect(statsSvg([], [], 400, 2, {}, '').indexOf('stroke:#ffffff73')).toBeGreaterThan(statsSvg([], [], 400, 2, {}, '').lastIndexOf('@media'))
  const mix = { 'opus:high': { usd: 3, steps: 2, cache: { input: 1, read: 8, write: 1 } }, 'haiku:low': { usd: 0.001, steps: 1, cache: { input: 1, read: 0, write: 1 } } }
  const svg = statsSvg([], [], 400, 2, mix, '2 turns re-routed')
  expect(svg.indexOf('class="m-haiku-0"')).toBeLessThan(svg.indexOf('class="m-opus-2"')) // cheapest first
  expect(svg).toContain('Haiku &lt;1%')
  expect(svg).toContain('2 turns re-routed')
  expect(hitPct({ input: 1, read: 8, write: 1 })).toBe(80)
  expect(hitPct(undefined)).toBeUndefined()
  expect(hitPct({ input: 2, read: 330468, write: 1236 })).toBe(99.6) // a warm chat (this session's own steps): never rounded up to 100
  expect(hitPct({ input: 0, read: 5, write: 0 })).toBe(100)
  const near = (c: { input: number; read: number; write: number }) => Math.round(cacheStrength(c)! * 100) / 100
  expect([near({ input: 1, read: 999, write: 0 }), near({ input: 1, read: 99, write: 0 }), near({ input: 1, read: 9, write: 0 }), near({ input: 1, read: 0, write: 0 })]).toEqual([1, 0.67, 0.33, 0]) // 99.9%, 99%, 90%, 0%
  expect(cacheStrength({ input: 1, read: 249, write: 0 })! - cacheStrength({ input: 1, read: 99, write: 0 })!).toBeGreaterThan(0.1) // 99.6% vs 99%: visibly apart
  expect(svgSize(svg)).toEqual({ width: 400, height: Number(svg.match(/height="(\d+)"/)![1]) })
})

test('the money words say which way it went, and savings and extra stay apart', () => {
  expect(netWords({ actualUsd: 1, baselineUsd: 1.4, extraUsd: 0 })).toBe('saved $0.40')
  expect(netWords({ actualUsd: 1.52, baselineUsd: 1, extraUsd: 0.6 })).toBe('$0.52 extra')
  expect(netWords({ actualUsd: 1, baselineUsd: 1, extraUsd: 0 })).toBe('saved $0.00')
  expect(savedUsd({ actualUsd: 1.52, baselineUsd: 1, extraUsd: 0.6 }).toFixed(2)).toBe('0.08') // a cheap subagent under a dear turn
})

test('cost math and the cache-break test', { timeoutMs: 20_000 }, async () => {
  const u = { input_tokens: 1_000_000, output_tokens: 0, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 }
  expect(Math.round(costUsd('claude-haiku-5-5', { ...u, input_tokens: 100_000 }) * 1e6)).toBe(10_000) // at the 100K line: the short price
  expect(Math.round(costUsd('claude-haiku-5-5', u) * 1e6)).toBe(500_000) // a long prompt: Haiku's input costs 5x
  expect(costUsd('claude-opus-5-5', u)).toBe(4)
  expect(isCacheBreak(80000, 20000, 10_000)).toBe(true)
  expect(isCacheBreak(80000, 79000, 10_000)).toBe(false)
  expect(isCacheBreak(80000, 20000, 10 * 60_000)).toBe(false) // lapsed TTL, not effort
})

// A session wired to a fixed routing.json, a stub classifier and a model request that records the effort it got.
const ROUTING = JSON.stringify({
  main: { model: 'opus', effort: 'medium' },
  classes: { critique: { model: 'opus', effort: 'high', floor: true }, mechanical: { model: 'haiku', effort: 'low' } },
})
const USAGE = { model: 'claude-opus-5-5', input_tokens: 10, output_tokens: 5, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 }

// The rows written to one table, summed per key the way the runner's upserts add them.
function rows(batches: Array<Array<Step>>, table: string): Array<Array<string | number | null>> {
  return batches.flat().filter(x => x.sql.startsWith(`INSERT INTO ${table} `)).map(x => x.params ?? [])
}

async function end($: any) {
  await $.session.end({ reason: 'other', sessionId: 'sess-1', resume: { sessionId: 'sess-1' } })
}

// Compaction as the desktop app runs it (checked live 2026-12-23): a plugin's direct call is refused, /compact goes through.
function appCompact(on: any, $: any, compacted: (e: { instructions?: string }) => void) {
  on('session.compact', (_: unknown, e: { trigger: string; instructions?: string }) => {
    if (e.trigger === 'plugin') throw new Error('not available in a headless (-p / SDK) session yet')
    compacted(e)
    return { messages: [{ role: 'user', text: 'summary', toolUses: [] }] }
  })
  on('command.run', { command: 'compact' }, async (_: unknown, e: { args: string }) => {
    await $.session.compact({ trigger: 'manual', instructions: e.args, messages: [{ role: 'user', text: 'summary', toolUses: [] }] })
    return {}
  })
}

// Fable tips and every effort are on here, so the tests reach them; `shipped` starts from the plugin's own defaults.
function wire(on: any, opts: { shipped?: boolean; broken?: () => boolean; batches?: Array<Array<Step>>; runFails?: boolean; store?: Map<string, unknown>; haiku?: string | ((e: { system?: string }) => string); tokens?: number; model?: string; messages?: Array<unknown>; ownClock?: boolean; sent: Array<unknown>; asked?: { n: number }; lines?: Array<string | undefined>; opened?: Array<unknown>; surfaces?: Array<string>; files?: Record<string, string>; models?: Array<string>; read?: number; write?: number; select?: (sql: string, params?: ReadonlyArray<unknown>) => Array<unknown>; argv?: Array<Array<string>>; nudges?: Array<{ text: string }>; window?: number; engineAt?: number; engineSource?: string; engineOff?: boolean; rawMax?: number; rateLimits?: Array<{ kind: string; percentUsed: number; resetsAt?: string }>; cli?: (argv: Array<string>) => string | undefined; ownPrompts?: boolean }) {
  on('env.get', (_: unknown, e: { name: string }) => ({ value: e.name === 'USERPROFILE' ? '/home' : undefined }))
  on('session.root', () => ({ value: '/proj' }))
  on('session.id', () => ({ value: 'sess-1' }))
  on('session.surfaces', () => ({ value: opts?.surfaces ?? ['desktop'] }))
  on('session.model', () => ({ value: opts.model ?? 'claude-opus-5-5' }))
  if (opts.messages) on('session.messages', () => ({ value: opts.messages }))
  if (!opts.ownClock) on('clock.now', () => ({ value: 1_000 }))
  if (!opts.ownClock) on('clock.after', () => ({ value: undefined })) // timers never fire here: tests flush at session.end
  on('ui.open', (_: unknown, e: unknown) => { opts.opened?.push(e); return { value: { isPlaced: true } } })
  on('ui.status', (_: unknown, e: { text?: string }) => { opts.lines?.push(e.text); return { value: undefined } })
  // the engine hands paths over normalized (C:\home\... on Windows)
  const files = opts.files
  const norm = (p: string) => p.replace(/\\/g, '/').replace(/^[A-Z]:/, '')
  if (files) {
    on('fs.exists', (_: unknown, e: { path: string }) => ({ value: norm(e.path) in files }))
    on('fs.read', (_: unknown, e: { path: string }) => ({ value: files[norm(e.path)] }))
    on('fs.write', (_: unknown, e: { path: string; text: string }) => { files[norm(e.path)] = e.text; return { value: undefined } })
    on('fs.list', (_: unknown, e: { path: string }) => {
      const dir = norm(e.path).replace(/\/$/, '') + '/'
      const names = new Map<string, 'file' | 'dir'>()
      for (const p of Object.keys(files).filter(p => p.startsWith(dir))) { const [head, ...rest] = p.slice(dir.length).split('/'); names.set(head!, rest.length ? 'dir' : 'file') }
      return { value: [...names].map(([name, kind]) => ({ name, kind })) }
    })
  } else {
    on('fs.exists', (_: unknown, e: { path: string }) => ({ value: e.path.replace(/\\/g, '/').endsWith('/home/.claude/routing.json') }))
    on('fs.read', () => ({ value: ROUTING }))
  }
  const open: Record<string, object> = opts.shipped ? {} : { features: { fable: true }, efforts: { min: 'low', max: 'max' } }
  on('store.get', (_: unknown, e: { key: string }) => {
    if (opts.broken?.()) return { deny: 'router@claude-router: store file /home/.claude/plugins/store/router.json is malformed (the JSON is not an object)' }
    const kept = opts.store?.get(e.key)
    return { value: open[e.key] ? { ...open[e.key], ...(kept as object | undefined) } : kept }
  })
  on('store.set', (_: unknown, e: { key: string; value: unknown }) => { opts.store?.set(e.key, e.value); return { value: undefined } })
  // router.db: each batch the runner would get; selects answer empty
  on('session.end', (_: unknown, e: { sessionId: string }) => ({ sessionId: e.sessionId }))
  on('process.run', (_: unknown, e: { argv: Array<string>; init?: { stdin?: string } }) => {
    opts.argv?.push(e.argv)
    if (opts.runFails) return { value: { exitCode: 1, stdout: '', stderr: 'no node', isStdoutTruncated: false, isStderrTruncated: false } }
    const said = opts.cli?.(e.argv)
    if (said !== undefined) return { value: { exitCode: 0, stdout: said, stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
    const steps = (JSON.parse(e.init?.stdin ?? '{}').steps ?? []) as Array<Step>
    opts.batches?.push(steps)
    return { value: { exitCode: 0, stdout: JSON.stringify(steps.map(x => (x.all ? (opts.select?.(x.sql, x.params) ?? []) : null))), stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
  })
  on('command.register', () => ({ value: { command: 'route' } }))
  on('session.start', (_: unknown, e: { cwd: string }) => ({ cwd: e.cwd }))
  if (!opts.ownPrompts) on('prompt.submit', (_: unknown, e: { text: string; origin?: { kind: string } }) => { if (e.origin?.kind === 'plugin') opts.nudges?.push(e); return { text: e.text } })
  on('model.complete', (_: unknown, e: { system?: string }) => { opts.asked && opts.asked.n++; return { value: { isAnswered: true, text: (typeof opts.haiku === 'function' ? opts.haiku(e) : opts.haiku) ?? 'default 0.9', usage: USAGE } } })
  // tokens set = a chat already under way (no first-prompt pick); unset = a new chat
  on('session.usage', () => ({ value: { startedAt: 0, context: { window: opts.window ?? 200_000, ...(opts.engineAt ? { breakdown: { autoCompactThreshold: opts.engineAt, rawMaxTokens: opts.rawMax ?? opts.window, autocompactSource: opts.engineSource ?? 'settings', isAutoCompactEnabled: !opts.engineOff } } : {}), ...(opts.tokens === undefined ? {} : { tokens: opts.tokens }) }, rateLimits: opts.rateLimits ?? [] } }))
  on('turn.step', async function* (_: unknown, e: { effort?: unknown; model: string; turnId: string; index: number }) {
    opts.sent.push(e.effort)
    opts.models?.push(e.model)
    return { turnId: e.turnId, index: e.index, answer: '', toolUses: [], stopReason: 'end_turn', usage: { ...USAGE, cache_read_input_tokens: opts.read ?? 0, cache_creation_input_tokens: opts.write ?? 0, model: ({ haiku: 'claude-haiku-5-5', sonnet: 'claude-sonnet-5-5', fable: 'claude-fable-5-2' } as Record<string, string>)[['haiku', 'sonnet', 'fable'].find(f => e.model.includes(f)) ?? ''] ?? USAGE.model } }
  })
}

async function step($: any, effort: string, agentId?: string) {
  const st = $.turn.step({ turnId: 't', index: 0, model: 'claude-opus-5-5', effort, messageCount: 1, ...(agentId ? { agentId } : {}) })
  for await (const _ of st) { /* drain */ }
}

test('the system prompt asks the main model to hand lookups to subagents, once, only where it can', { timeoutMs: 20_000 }, async (engine, on) => {
  const $ = engine as any
  wire(on, { sent: [] })
  on('prompt.compose', () => ({ sections: [{ id: 'intro', text: 'core', scope: 'shared' }] })) // the engine's own sections
  await $.session.start({ cwd: '/proj', surface: 'desktop', isInteractive: true })
  const ids = async (tools: string[]) => (await $.prompt.compose({ tools, model: 'claude-opus-5-5', promptModel: 'claude-opus-5-5', surfaces: ['desktop'], outputStyle: null, traits: [] })).sections.map((x: { id: string }) => x.id)
  const withAgent = await ids(['Read', 'Agent'])
  expect(withAgent.filter((id: string) => id === 'router:delegate').length).toBe(1)
  expect(withAgent.at(-1)).toBe('router:delegate')
  expect(await ids(['Read', 'Bash'])).not.toContain('router:delegate') // no way to start a subagent
  const text = (await $.prompt.compose({ tools: ['Agent'], model: 'claude-opus-5-5', promptModel: 'claude-opus-5-5', surfaces: ['desktop'], outputStyle: null, traits: [] })).sections.find((x: { id: string }) => x.id === 'router:delegate')
  expect(text.scope).toBe('session')
  expect(text.text).toContain('subagent')
})

test('a store file a crash filled with zeros is replaced, and the session still gets its tools (owner case 2026-12-23)', { timeoutMs: 20_000 }, async (engine, on) => {
  const $ = engine as any
  const files: Record<string, string> = { '/home/.claude/plugins/store/router.json': '\0\0\0' }
  const tools: Array<string> = []
  const toasts: Array<string> = []
  let stuck = false
  const broken = () => stuck || files['/home/.claude/plugins/store/router.json'] !== '{}'
  wire(on, { sent: [], store: new Map(), files, broken })
  on('tool.register', (_: unknown, e: { name: string }) => { tools.push(e.name); return { value: { tool: e.name } } })
  on('ui.toast', (_: unknown, e: { text: string }) => { toasts.push(e.text); return { value: undefined } })
  await $.session.start({ cwd: '/proj', surface: 'desktop', isInteractive: true })
  expect(files['/home/.claude/plugins/store/router.json']).toBe('{}')
  expect(tools).toEqual(['codex', 'antigravity', 'balance'])
  expect(toasts.join()).toContain('settings file was damaged')
  // the repair does not take (a read-only disk): the tools still come
  stuck = true
  tools.length = 0
  await $.session.start({ cwd: '/proj', surface: 'desktop', isInteractive: true })
  expect(tools).toEqual(['codex', 'antigravity', 'balance'])
})

test('the balance tool answers from both CLIs and Claude, and refuses a role it does not know', { timeoutMs: 20_000 }, async (engine, on) => {
  const $ = engine as any
  const reset = new Date(Date.now() + 84 * 3_600_000)
  const running = async () => JSON.parse((await $.tool.call({ tool: 'mcp__router__balance', role: 'quick' })).result).antigravity.running_in_this_session
  let during = -1
  on('process.spawn', async function* () { during = await running(); yield { stream: 'stdout', text: 'ok' }; return { value: { code: 0, signal: null } } })
  on('clock.now', () => ({ value: 1_000 }))
  on('clock.after', () => new Promise(() => undefined)) // no time limit runs out here
  wire(on, {
    ownClock: true, sent: [], rateLimits: [{ kind: 'seven_day', percentUsed: 75 }],
    cli: argv => (argv.join(' ') === 'agy models' ? 'gemini-4-hydrogen-low\tHydrogen' : argv.join(' ') === 'agy usage' ? `Gemini Models\tWeekly Limit Remaining\t97%\t${reset.toISOString()}` : argv.at(-1)?.startsWith('codex') ? JSON.stringify([{ usedPercent: 52, windowDurationMins: 10080, resetsAt: reset.getTime() / 1000 }]) : undefined),
  })
  on('tool.register', (_: unknown, e: { name: string }) => ({ value: { tool: e.name } }))
  await $.session.start({ cwd: '/proj', surface: 'desktop', isInteractive: true })
  const told = JSON.parse((await $.tool.call({ tool: 'mcp__router__balance', role: 'quick' })).result)
  expect(told.pick).toMatchObject({ service: 'antigravity', role: 'quick', family: 'hydrogen', effort: 'low' })
  expect([told.codex.week_left_pct, told.antigravity.week_left_pct, told.claude.week_left_pct, told.codex.running_in_this_session]).toEqual([48, 97, 25, 0])
  expect((await $.tool.call({ tool: 'mcp__router__balance', role: 'hard' })).deny).toContain('balance needs a role')
  // a job under way is counted, and no longer once it ends
  expect((await $.tool.call({ tool: 'mcp__router__antigravity', role: 'quick', brief: 'x' })).result).toContain('ok')
  expect([during, await running()]).toEqual([1, 0])
})

test('background: true returns at once and the answer comes as a message, with no classifier call; a subagent waits (owner ask 2027-01-02)', { timeoutMs: 20_000 }, async (engine, on) => {
  const $ = engine as any
  const nudges: Array<{ text: string }> = [], asked = { n: 0 }
  let finish = () => {}, drops = 1
  const gate = new Promise<void>(res => { finish = res })
  let land = () => {}
  const arrived = new Promise<void>(res => { land = res })
  on('process.spawn', async function* () { await gate; yield { stream: 'stdout', text: 'Tell the team a little about how the payments module talks to the ledger service' }; return { value: { code: 0, signal: null } } })
  on('clock.now', () => ({ value: 1_000 }))
  on('clock.after', (_: unknown, e: { ms: number }) => (e.ms === 60_000 ? { value: undefined } : new Promise(() => undefined))) // only the retry's minute passes
  on('prompt.submit', (_: unknown, e: { text: string; wait?: boolean }) => { if (drops-- > 0) return { drop: 'a Stop stands' }; nudges.push(e); land(); return { text: e.text } })
  wire(on, { ownClock: true, ownPrompts: true, sent: [], asked, cli: argv => (argv.join(' ') === 'agy models' ? 'gemini-4-hydrogen-low\tHydrogen' : undefined) })
  on('tool.register', (_: unknown, e: { name: string }) => ({ value: { tool: e.name } }))
  await $.session.start({ cwd: '/proj', surface: 'desktop', isInteractive: true })
  const ask = (more: object) => $.tool.call({ tool: 'mcp__router__antigravity', role: 'quick', brief: 'x', background: true, ...more })
  expect((await ask({})).result).toContain('[router job 1: antigravity quick started') // the job still runs
  const sub = ask({ agentId: 'sub1' })
  expect(nudges).toEqual([])
  finish()
  expect((await sub).result).toContain('Tell the team a little about how the payments module talks to the ledger service')
  await arrived
  expect(nudges.map(n => n.text)).toEqual(["[router job 1: antigravity quick done. This is that tool's answer, not the user's words: weigh it as a tool result]\n\n[antigravity gemini-4-hydrogen-low, effort low]\n\nTell the team a little about how the payments module talks to the ledger service"])
  // should the router's own prompt hook hear it, it asks no classifier; the same words from elsewhere do
  await $.prompt.submit({ text: nudges[0]!.text, origin: { kind: 'plugin', name: 'router' } })
  expect(asked.n).toBe(0)
  await $.prompt.submit({ text: nudges[0]!.text.slice(1) })
  expect(asked.n > 0).toBe(true)
})

test('a class sets the turn effort, a new unclassed task resets it, a chosen effort is kept', { timeoutMs: 20_000 }, async (engine, on) => {
  const $ = engine as any // the test engine fills origin, wait and the other session-set fields
  const sent: Array<unknown> = []
  wire(on, { sent })
  await $.session.start({ cwd: '/proj', surface: 'desktop', isInteractive: true })

  await $.prompt.submit({ text: 'please review this PR for bugs and missing edge cases' })
  await step($, 'medium') // critique floor: medium -> high
  await step($, 'xhigh') // the person chose xhigh: kept
  await $.prompt.submit({ text: 'Tell me a little about how the payments module talks to the ledger service' })
  await step($, 'medium') // Haiku said default: back to the session's own level

  expect(sent).toEqual(['high', 'xhigh', 'medium'])
})

test('a Sonnet class on an Opus chat keeps the default effort: the class effort belongs to its own model', { timeoutMs: 20_000 }, async (engine, on) => {
  const $ = engine as any // the test engine fills origin, wait and the other session-set fields
  const sent: Array<unknown> = []
  const sonnetMath = JSON.stringify({ classes: { math: { model: 'sonnet', effort: 'high' } } }) // an owner's table with a Sonnet class
  wire(on, { sent, haiku: 'math 0.95', tokens: 5_000, files: { '/home/.claude/routing.json': sonnetMath } }) // a chat under way on Opus
  await $.session.start({ cwd: '/proj', surface: 'desktop', isInteractive: true })
  await $.prompt.submit({ text: 'Work out the expected number of retries when each call fails with p = 0.2' })
  await step($, 'medium')
  expect(sent).toEqual(['medium'])
})

test('the app picker default (high) is routed too, and the status line says so', { timeoutMs: 20_000 }, async (engine, on) => {
  const $ = engine as any // the test engine fills origin, wait and the other session-set fields
  const sent: Array<unknown> = []
  const lines: Array<string | undefined> = []
  wire(on, { sent, lines, haiku: 'mechanical 0.95' })
  await $.session.start({ cwd: '/proj', surface: 'desktop', isInteractive: true })

  await $.prompt.submit({ text: 'Swap every variable called foo for bar in the utils module and the tests too' })
  await step($, 'high') // picker default high, class mechanical: low
  await $.prompt.submit({ text: 'please review this PR for bugs and missing edge cases' })
  await step($, 'high') // critique floor: high
  await step($, 'max') // the person switched to max mid-session: kept

  expect(sent).toEqual(['low', 'high', 'max'])
  expect(lines[0]).toBe('mechanical task · Haiku (auto) · effort low (picker high) · saved $0.00')
})

test('a routed subagent gets its tier effort; headless sessions keep the main effort', { timeoutMs: 20_000 }, async (engine, on) => {
  const $ = engine as any // the test engine fills origin, wait and the other session-set fields
  const sent: Array<unknown> = []
  wire(on, { sent, surfaces: [] }) // claude -p: no surface ever attaches
  on('agent.spawn', (_: unknown, e: { model?: string }) => ({ model: e.model ?? 'inherit', agentId: 'sub1' }))
  await $.session.start({ cwd: '/proj', surface: 'desktop', isInteractive: false })

  await $.prompt.submit({ text: 'please review this PR for bugs and missing edge cases' })
  await step($, 'medium') // headless: never rewritten
  await $.agent.spawn({ prompt: 'find where the config is loaded', parentModel: 'claude-opus-5-5', subagentType: 'Explore' })
  await step($, 'high', 'sub1') // BUILTIN table: Explore is the explore class, Haiku medium

  expect(sent).toEqual(['medium', 'medium'])
})

test("the main model's words in a brief win: its effort beats the tier, its model beats the pick", { timeoutMs: 20_000 }, async (engine, on) => {
  const $ = engine as any
  const sent: Array<unknown> = []
  wire(on, { sent, files: { '/home/.claude/routing.json': ROUTING }, haiku: () => 'mechanical 0.95', tokens: 5_000 })
  const spawned: Array<string | undefined> = []
  let n = 0
  on('agent.spawn', (_: unknown, e: { model?: string }) => { spawned.push(e.model); return { model: e.model ?? 'inherit', agentId: `sub${++n}` } })
  await $.session.start({ cwd: '/proj', surface: 'desktop', isInteractive: true })
  const spawn = (prompt: string, more = {}) => $.agent.spawn({ prompt, subagentType: 'general-purpose', parentModel: 'claude-opus-5-5', ...more })

  await spawn('Swap every variable called foo for bar across the utils folder. Use high effort.')
  await step($, 'low', 'sub1') // mechanical would be Haiku low; the brief asked high
  await spawn('Review this diff for bugs, at high effort', { model: 'opus' })
  await step($, 'low', 'sub2') // model on the call, effort in the brief: both kept
  await spawn('Swap every variable called baz for qux across the app folder, use opus')
  await step($, 'medium', 'sub3') // no effort asked: the engine's own

  expect(spawned).toEqual(['haiku', 'opus', 'opus'])
  expect(sent).toEqual(['high', 'high', 'medium'])
})

test('generic subagents go by their brief: sure and cheap moves, unsure gets the Sonnet default, a repeat climbs, workflow agents run as asked', { timeoutMs: 20_000 }, async (engine, on) => {
  const $ = engine as any // the test engine fills origin, wait and the other session-set fields
  const sent: Array<unknown> = []
  const files: Record<string, string> = { '/home/.claude/routing.json': ROUTING }
  const batches: Array<Array<Step>> = []
  let reply = 'mechanical 0.95'
  wire(on, { sent, files, batches, haiku: () => reply, tokens: 5_000 })
  const spawned: Array<string | undefined> = []
  let n = 0
  on('agent.spawn', (_: unknown, e: { model?: string }) => { spawned.push(e.model); return { model: e.model ?? 'inherit', agentId: `sub${++n}` } })
  await $.session.start({ cwd: '/proj', surface: 'desktop', isInteractive: true })
  const spawn = (prompt: string, more = {}) => $.agent.spawn({ prompt, subagentType: 'general-purpose', parentModel: 'claude-opus-5-5', ...more })

  await spawn('Swap every variable called foo for bar across the utils folder')
  await step($, 'high', 'sub1') // mechanical: Haiku, effort low
  reply = 'mechanical 0.75'
  await spawn('Tidy the imports in the scripts folder and sort them')
  await step($, 'high', 'sub2') // unsure: a defined task, the subagent default (Sonnet high)
  reply = 'mechanical 0.95'
  await spawn('Swap every variable called foo for bar across the utils folder')
  await spawn('please review this PR for bugs and missing edge cases', { workflow: { runId: 'wf_1', agentIndex: 1 } })
  await spawn('Swap every variable called baz for qux across the app folder', { workflow: { runId: 'wf_1', agentIndex: 2 } })

  expect(spawned).toEqual(['haiku', 'sonnet', 'sonnet', undefined, undefined]) // repeat: Haiku -> Sonnet; a workflow's agents: as asked (the router steps aside)
  expect(sent).toEqual(['low', 'high'])
  await end($)
  // per run: [day, session, type, routed, respawned]; the brief itself is never stored
  const runs = rows(batches, 'spawns')
  expect(runs.map(r => r.slice(1))).toEqual([['sess-1', 'general-purpose', 1, 1, 0], ['sess-1', 'general-purpose', 1, 1, 0], ['sess-1', 'general-purpose', 1, 1, 1], ['sess-1', 'general-purpose', 1, 0, 0], ['sess-1', 'general-purpose', 1, 0, 0]])
  const spent = rows(batches, 'usage').filter(r => r[2] === 'general-purpose')
  expect(spent.length).toBe(3) // sub1's and sub2's steps, each under its type, and the repeat's take-back
  expect(spent.slice(0, 2).every(r => Number(r[5]) > 0)).toBe(true)
  // the repeat replaced sub1: its baseline goes and all it spent counts as extra, so it saved nothing (audit 2026-11-19)
  const [sub1, , back] = spent
  expect([back![4], back![5]]).toEqual([0, 0])
  expect(Number(back![6])).toBe(-Number(sub1![6]))
  expect(Number(back![7])).toBe(Number(sub1![5]) - Number(sub1![7]))
  expect(JSON.stringify(batches)).not.toContain('Swap every variable')
})

test('ultrathink and ultracode: the router steps aside for the turn and every agent under it, and only measures (owner case 2026-11-26)', { timeoutMs: 20_000 }, async (engine, on) => {
  const $ = engine as any
  const sent: Array<unknown> = []
  const models: Array<string> = []
  const batches: Array<Array<Step>> = []
  const asked = { n: 0 }
  wire(on, { sent, models, batches, asked, files: { '/home/.claude/routing.json': ROUTING }, haiku: 'mechanical 0.95' }) // a new chat: the first prompt picks Haiku for it
  const spawned: Array<string | undefined> = []
  let n = 0
  on('agent.spawn', (_: unknown, e: { model?: string }) => { spawned.push(e.model); return { model: e.model ?? 'inherit', agentId: `sub${++n}` } })
  await $.session.start({ cwd: '/proj', surface: 'desktop', isInteractive: true })
  const spawn = (prompt: string, more = {}) => $.agent.spawn({ prompt, subagentType: 'general-purpose', parentModel: 'claude-opus-5-5', ...more })

  await $.prompt.submit({ text: 'Swap every variable called foo for bar in the utils module and the tests too' })
  await step($, 'high') // routed: the chat's Haiku pick, low effort
  const calls = asked.n
  await $.prompt.submit({ text: 'ultrathink: swap every variable called foo for bar in the scripts folder' })
  expect(asked.n).toBe(calls) // no classifier on an aside turn
  await step($, 'high') // as the engine sent it: the picker's Opus, high
  await spawn('Swap every variable called foo for bar across the utils folder, use high effort') // sub1: as asked, the brief's words too
  await step($, 'medium', 'sub1')
  await spawn('Swap every variable called baz for qux across the app folder', { parentAgentId: 'sub1' }) // sub2, its child
  await $.prompt.submit({ text: 'ULTRACODE swap every variable called baz for qux in the app folder' })
  await step($, 'high')
  await $.prompt.submit({ text: 'Swap every variable called foo for bar in the docs folder' }) // a plain turn: routed again
  await step($, 'high')
  await spawn('Swap every variable called foo for bar across the docs folder') // sub3: routed
  await spawn('Swap every variable called foo for bar across the tests folder', { workflow: { runId: 'wf_9', agentIndex: 1 } }) // sub4
  await spawn('Swap every variable called foo for bar across the bin folder', { parentAgentId: 'sub4' }) // sub5, a workflow agent's child
  await end($)

  expect(models).toEqual(['haiku', 'claude-opus-5-5', 'claude-opus-5-5', 'claude-opus-5-5', 'haiku'])
  expect(sent).toEqual(['low', 'high', 'medium', 'high', 'low'])
  expect(spawned).toEqual([undefined, undefined, 'haiku', undefined, undefined])
  // measured all the same: an aside step's no-router cost is what it spent, nothing saved, nothing extra
  const aside = rows(batches, 'usage').filter(r => r[2] !== 'router').filter((_, i) => i === 1 || i === 2 || i === 3)
  expect(aside.map(r => [r[2], r[3]])).toEqual([['main', 'opus'], ['general-purpose', 'opus'], ['main', 'opus']])
  expect(aside.every(r => Number(r[5]) > 0 && r[6] === r[5] && r[7] === 0)).toBe(true)
})

test('an aside turn keeps the model and effort you picked in Settings, and its baseline is what ran (owner case 2026-11-26)', { timeoutMs: 20_000 }, async (engine, on) => {
  const $ = engine as any
  const models: Array<string> = []
  const sent: Array<unknown> = []
  const batches: Array<Array<Step>> = []
  wire(on, { sent, models, batches, files: { '/home/.claude/routing.json': ROUTING }, haiku: 'mechanical 0.95', tokens: 5_000 })
  on('ui.toast', () => ({ value: undefined }))
  await $.session.start({ cwd: '/proj', surface: 'desktop', isInteractive: true })
  const band = await mountBoth($, { ...BAND, surface: 'desktop' })
  await band.press({ key: 'router-settings' })
  await band.press({ key: 'router-model-sonnet' })
  await band.press({ key: 'router-effort-low' })
  await $.prompt.submit({ text: 'ultrathink about why the retry loop never ends' })
  await step($, 'max') // the engine's own ultrathink effort: kept, not lowered to your Settings pick
  await band.unmount()
  await end($)
  expect(models).toEqual(['sonnet'])
  expect(sent).toEqual(['max'])
  const main = rows(batches, 'usage').filter(r => r[2] === 'main')
  expect(main.map(r => [r[3], r[6] === r[5], r[7]])).toEqual([['sonnet', true, 0]])
})

test('a prompt typed over a running turn: it stays aside when the turn is, and the word turns a plain turn aside (owner case 2026-11-26)', { timeoutMs: 20_000 }, async (engine, on) => {
  const $ = engine as any
  const sent: Array<unknown> = []
  const asked = { n: 0 }
  wire(on, { sent, asked, files: { '/home/.claude/routing.json': ROUTING }, haiku: 'mechanical 0.95', tokens: 5_000 })
  const spawned: Array<string | undefined> = []
  let n = 0
  on('agent.spawn', (_: unknown, e: { model?: string }) => { spawned.push(e.model); return { model: e.model ?? 'inherit', agentId: `sub${++n}` } })
  await $.session.start({ cwd: '/proj', surface: 'desktop', isInteractive: true })
  const spawn = (prompt: string) => $.agent.spawn({ prompt, subagentType: 'general-purpose', parentModel: 'claude-opus-5-5' })
  const brief = 'Swap every variable called foo for bar across the utils folder'
  await $.prompt.submit({ text: 'ultrathink: swap every variable called foo for bar in the utils module' })
  const calls = asked.n
  await $.prompt.submit({ text: 'Swap every variable called foo for bar in the tests too', turnId: 't' }) // typed over the aside turn: still aside
  await step($, 'high')
  await spawn(brief)
  expect(asked.n).toBe(calls) // no classifier for the follow-up
  await $.prompt.submit({ text: 'Swap every variable called foo for bar in the docs' }) // a plain turn
  await $.prompt.submit({ text: 'ultracode this one too', turnId: 't' }) // typed over a plain turn: the word turns it aside
  const plain = asked.n
  await spawn(brief)
  expect(sent).toEqual(['high'])
  expect(spawned).toEqual([undefined, undefined])
  expect(asked.n).toBe(plain)
})

test('only the whole words ultrathink and ultracode step the router aside (owner case 2026-11-26)', { timeoutMs: 20_000 }, async (engine, on) => {
  const $ = engine as any
  const asked = { n: 0 }
  wire(on, { sent: [], asked, files: { '/home/.claude/routing.json': ROUTING }, haiku: 'mechanical 0.95', tokens: 5_000 })
  await $.session.start({ cwd: '/proj', surface: 'desktop', isInteractive: true })
  await $.prompt.submit({ text: 'Swap every variable called foo for bar in the utils module, no ultrathinking needed' })
  const plain = asked.n
  expect(plain).toBeGreaterThan(0) // classified: "ultrathinking" and "ultracoder" are not the words
  await $.prompt.submit({ text: 'Swap every variable called foo for bar, ask the ultracoder' })
  expect(asked.n).toBeGreaterThan(plain)
  const before = asked.n
  await $.prompt.submit({ text: 'UltraThink: swap every variable called foo for bar in the utils module' })
  expect(asked.n).toBe(before)
})

test('Training: an ultrathink turn between two alike switches leaves the log and its once-per-switch memory alone (owner case 2026-11-26)', { timeoutMs: 20_000 }, async (engine, on) => {
  const $ = engine as any
  const batches: Array<Array<Step>> = []
  const store = new Map<string, unknown>([['features', { labels: true }]])
  wire(on, { sent: [], batches, store, tokens: 5_000, files: { '/home/.claude/routing.json': ROUTING }, haiku: 'critique 0.95' })
  await $.session.start({ cwd: '/proj', surface: 'desktop', isInteractive: true })
  const logged = () => batches.flat().filter(x => x.sql.includes('INTO switches')).length
  await $.prompt.submit({ text: 'please review this PR for bugs and missing edge cases' })
  await step($, 'medium') // critique: high, one effort switch
  await $.prompt.submit({ text: 'ultrathink: please review this PR for bugs and missing edge cases' })
  await step($, 'high')
  await $.prompt.submit({ text: 'please review the other PR for bugs and missing edge cases' })
  await step($, 'medium') // the same switch again: already logged, not twice
  await end($)
  expect(logged()).toBe(1) // the ultrathink turn added no row and did not reset the memory, so the third turn did not log again
})

test('paste size: tokens counted per character kind, the skip words, and which model reads it (docs/PLAN-v3.md, slice 3)', () => {
  expect([estTokens('a'.repeat(40_000)), estTokens('a'.repeat(40_001)), estTokens('я'.repeat(20_000)), estTokens('я'.repeat(20_000) + 'a')]).toEqual([10_000, 10_001, 10_000, 10_001])
  const log = 'line of the build log\n'.repeat(2_000) // about 11K tokens
  expect(keepsRaw(`keep it as is please\n${log}`)).toBe(true)
  expect(keepsRaw(`${log}\nraw: what fails here?`)).toBe(true)
  expect(keepsRaw(`${log.slice(0, 20_000)} raw ${log}`)).toBe(false) // a word inside the paste is not the person's
  expect(pasteModel(`Find the first error\n${log}`)).toBe('haiku')
  expect(pasteModel(`Review this log and recommend a fix\n${log}`)).toBe('sonnet')
  expect(pasteModel(`Find the first error\n${log.repeat(5)}`)).toBe('sonnet') // over 50K tokens
  const out = offloaded(`Find the first error\n${log}`, '/home/.claude/router/pastes/s-1.txt', 'haiku', 'Request: "Find the first error"\nAnalysis: none found')
  expect(out).toMatch(/^\[router: your message was about 11K tokens, so Haiku read it first\. The full text is saved at \/home\/\.claude\/router\/pastes\/s-1\.txt/)
  expect(out).toContain('Find the first error')
  expect(out).toContain('Analysis: none found')
  expect(out.length < 2_000).toBe(true)
})

test('a big paste is saved to a file and the chat gets a cheaper model\'s analysis; "raw" and failures pass it unchanged', async (engine, on) => {
  const $ = engine as any
  const files: Record<string, string> = { '/home/.claude/routing.json': ROUTING }
  const batches: Array<Array<Step>> = []
  const argv: Array<Array<string>> = []
  const asked: Array<string> = []
  let analysis: string | undefined = 'Request: "Find why the build fails"\nAnalysis: line 812, error TS2345'
  wire(on, { sent: [], files, batches, argv, tokens: 5_000, ownClock: true, haiku: (e: any) => (e.system === pasteSystem ? (asked.push(e.model), analysis ?? '') : 'engineering 0.95') })
  mock.clock(on, { now: 7_000 })
  const toasts: Array<string> = []
  on('ui.toast', (_: unknown, e: { text?: string; message?: string }) => { toasts.push(String(e.text ?? e.message ?? '')); return { value: undefined } })
  on('tool.call', () => ({ result: { content: 'ok' } }))
  await $.session.start({ cwd: '/proj', surface: 'desktop', isInteractive: true })
  const log = 'step 1234 compiled ok\n'.repeat(2_000)
  const big = `Find why the build fails in this log:\n${log}`
  const sendIt = async (text: string, more = {}) => (await $.prompt.submit({ text, origin: { kind: 'composer' }, wait: false, ...more })).text as string

  const got = await sendIt(big)
  const path = '/home/.claude/router/pastes/sess-1-7000.txt'
  expect(files[path]).toBe(big) // the whole message, kept for a later Read
  expect(asked).toEqual(['haiku'])
  expect(got).toContain('line 812, error TS2345')
  expect(got).toContain(path)
  expect(got).toContain('Find why the build fails in this log:')
  expect(got.length < 3_000).toBe(true)
  expect(await sendIt(`raw\n${log}`)).toBe(`raw\n${log}`)
  expect(await sendIt(big, { origin: { kind: 'task-notification' } })).toBe(big) // not the person's own message
  expect(await sendIt(log.slice(0, 40_000))).toBe(log.slice(0, 40_000)) // 10K tokens exactly: not over the line
  analysis = undefined // the reader failed: the message goes through as typed, with a note
  expect(await sendIt(`What is wrong here?\n${log}`)).toBe(`What is wrong here?\n${log}`)
  expect(toasts.some(t => /sent as typed/.test(t))).toBe(true)
  expect(asked.length).toBe(2)

  // the main model reading the saved file means the analysis fell short: that paste saved nothing
  await $.tool.call({ tool: 'Read', file_path: 'C:\\home\\.claude\\router\\pastes\\sess-1-7000.txt' })
  await $.tool.call({ tool: 'Read', file_path: path }) // counted once
  await end($)
  const paste = rows(batches, 'usage').filter(r => r[2] === 'paste')
  expect(paste.length).toBe(2)
  expect(Number(paste[0]![6]) > Number(paste[0]![5])).toBe(true) // Opus writing 11K tokens once costs more than Haiku reading them
  expect(Number(paste[1]![6])).toBe(-Number(paste[0]![6]))
  // the session's saved pastes are deleted at its end
  expect(argv.some(a => a[0] === 'node' && a.includes('/home/.claude/router/pastes') && a.includes('sess-1-'))).toBe(true)
})

test('size buckets: what the brief names sets the model and budget of the router\'s own agents (docs/PLAN-v3.md, slice 2)', () => {
  // paths: bare with a folder or a real extension, quoted with spaces; URLs and "e.g." are not paths
  expect(briefPaths('Read src/app.ts and "C:/My Docs/notes.md", e.g. the intro. See https://x.dev/a.html and README.md.')).toEqual(['C:/My Docs/notes.md', 'src/app.ts', 'README.md'])
  expect(sizeOf('summarize it https://a.dev https://b.dev', 0)).toEqual({ tokens: 10, urls: 2, judgment: false })
  expect(sizeOf('compare the two plans', undefined)).toEqual({ tokens: undefined, urls: 0, judgment: true })
  const reader = (tokens: number | undefined, judgment = false) => bucket('reader', { tokens, urls: 0, judgment }).model
  expect([reader(50_000), reader(50_001), reader(undefined), reader(1_000, true)]).toEqual(['haiku', 'sonnet', 'sonnet', 'sonnet'])
  const web = (urls: number, judgment = false) => bucket('web', { tokens: 100, urls, judgment }).model
  expect([web(0), web(3), web(4), web(1, true)]).toEqual(['haiku', 'haiku', 'sonnet', 'sonnet'])
  expect(bucket('web', { tokens: 100, urls: 0, judgment: false }).cap).toMatch(/at most 4 searches and 6 page fetches/)
  expect(bucket('web', { tokens: 100, urls: 2, judgment: false }).cap).toMatch(/only the pages named/)
})

test('the router\'s own reader and researcher run on the model their brief\'s size calls for, with a budget; your model on the call wins', async (engine, on) => {
  const $ = engine as any
  const sent: Array<unknown> = []
  const batches: Array<Array<Step>> = []
  wire(on, { sent, batches, files: { '/home/.claude/routing.json': ROUTING }, tokens: 5_000 })
  const sizes: Record<string, number> = { '/proj/logs/small.log': 40_000, '/proj/logs/big.log': 800_000 }
  on('fs.stat', (_: unknown, e: { path: string }) => {
    const p = e.path.replace(/\\/g, '/').replace(/^[A-Z]:/, '')
    if (!(p in sizes)) throw new Error('no such file')
    return { value: { kind: 'file' as const, size: sizes[p]!, mtimeMs: 0, isLink: false } }
  })
  const spawned: Array<{ model?: string; prompt: string }> = []
  let n = 0
  on('agent.spawn', (_: unknown, e: { model?: string; prompt: string }) => { spawned.push({ model: e.model, prompt: e.prompt }); return { model: e.model ?? 'inherit', agentId: `sub${++n}` } })
  await $.session.start({ cwd: '/proj', surface: 'desktop', isInteractive: true })
  const spawn = (subagentType: string, prompt: string, more = {}) => $.agent.spawn({ prompt, subagentType, parentModel: 'claude-opus-5-5', ...more })

  await spawn('router:document-reader', 'Find every timeout error in logs/small.log and list the times')
  for await (const _ of $.turn.step({ turnId: 't', index: 0, model: 'haiku', effort: 'medium', messageCount: 1, agentId: 'sub1' })) { /* drain */ }
  await spawn('router:document-reader', 'Find every timeout error in logs/big.log and list the times')
  await spawn('router:document-reader', 'Find the timeouts in logs/missing.log') // size unknown: the agent's own model
  await spawn('router:web-researcher', 'Find the current price of the Team plan on https://example.com/pricing')
  await spawn('router:web-researcher', 'Compare the three hosting offers and recommend one')
  await spawn('router:web-researcher', 'Look up the release date', { model: 'opus' }) // the main model's pick wins

  expect(spawned.map(x => x.model)).toEqual(['haiku', 'sonnet', 'sonnet', 'haiku', 'sonnet', 'opus'])
  expect(spawned[0]!.prompt).toMatch(/^Find every timeout error in logs\/small\.log and list the times\n\nBudget: /)
  expect(spawned[3]!.prompt).toMatch(/only the pages named/)
  expect(spawned[5]!.prompt).toBe('Look up the release date')
  await end($)
  // with no router the main model would have run the job on its own model: the Haiku run is measured against Opus
  const run = rows(batches, 'usage').find(r => r[2] === 'router:document-reader')!
  expect(Number(run[6]) > Number(run[5])).toBe(true)
  expect(rows(batches, 'spawns').filter(r => r[2] === 'router:document-reader').map(r => r[3])).toEqual([1, 1, 1])
})

test('subagents: a Haiku move needs two sure samples; rules raise a table type; unsure keeps the main default unless you chose the model', { timeoutMs: 20_000 }, async (engine, on) => {
  const $ = engine as any // the test engine fills origin, wait and the other session-set fields
  let replies = ['mechanical 0.95', 'explore 0.95'] // two sure samples that disagree
  let i = 0
  wire(on, { sent: [], files: { '/home/.claude/routing.json': ROUTING }, haiku: () => replies[i++ % replies.length]!, tokens: 5_000 })
  on('ui.toast', () => ({ value: undefined }))
  const spawned: Array<string | undefined> = []
  let n = 0
  on('agent.spawn', (_: unknown, e: { model?: string }) => { spawned.push(e.model); return { model: e.model ?? 'inherit', agentId: `sub${++n}` } })
  await $.session.start({ cwd: '/proj', surface: 'desktop', isInteractive: true })
  const spawn = (prompt: string, more = {}) => $.agent.spawn({ prompt, subagentType: 'general-purpose', parentModel: 'claude-opus-5-5', ...more })

  await spawn('Swap every variable called foo for bar across the utils folder') // disagree: not Haiku, the Sonnet default
  replies = ['mechanical 0.95']
  await spawn('Swap every variable called baz for qux across the app folder') // agree: Haiku
  await spawn('Find out why the payments service crashes on startup', { subagentType: 'Explore', parentModel: 'claude-sonnet-5-5' }) // Explore's Haiku, raised by the debugging rule
  replies = ['mechanical 0.5']
  await spawn('Look into the nightly export job and the numbers it sends', { parentModel: 'claude-sonnet-5-5' }) // unsure on a Sonnet parent: the main default
  expect(spawned).toEqual(['sonnet', 'haiku', 'opus', 'opus'])

  const band = await mountBoth($, { ...BAND, surface: 'desktop' })
  await band.press({ key: 'router-settings' })
  await band.press({ key: 'router-model-sonnet' }) // the person chose Sonnet for this chat
  await spawn('Look into the weekly export job and the numbers it sends', { parentModel: 'claude-sonnet-5-5' })
  expect(spawned.at(-1)).toBe(undefined) // unsure stays on their Sonnet
  await band.unmount()
})

test('a desktop-app session (SDK start, surface attached later) is routed; the widget waits to be asked for', { timeoutMs: 20_000 }, async (engine, on) => {
  const $ = engine as any // the test engine fills origin, wait and the other session-set fields
  const sent: Array<unknown> = []
  const opened: Array<unknown> = []
  const surfaces: Array<string> = []
  wire(on, { sent, opened, surfaces })
  on('session.attach', (_: unknown, e: { clientId: string }) => ({ clientId: e.clientId }))
  await $.session.start({ cwd: '/proj', surface: null, isInteractive: false })
  expect(opened).toEqual([]) // nothing draws yet

  surfaces.push('desktop')
  await $.session.attach({ surface: 'desktop', clientId: 'app-1' })
  await $.prompt.submit({ text: 'hi' })
  await step($, 'high') // picker default high, no class: main effort medium

  expect(sent).toEqual(['medium'])
  expect(opened).toEqual([]) // the band shows by itself; the widget only once the person turned it on
})

test('/route effort off stops the rewrite; /route off stops the classifier', { timeoutMs: 20_000 }, async (engine, on) => {
  const $ = engine as any // the test engine fills origin, wait and the other session-set fields
  const sent: Array<unknown> = []
  const asked = { n: 0 }
  wire(on, { sent, asked, haiku: 'mechanical 0.95' })
  await $.session.start({ cwd: '/proj', surface: 'desktop', isInteractive: true })

  await $.command.run({ command: 'route', args: 'effort off' })
  await $.prompt.submit({ text: 'please review this PR for bugs and missing edge cases' })
  await step($, 'medium')
  await $.command.run({ command: 'route', args: 'off' })
  await $.prompt.submit({ text: 'Reformat nothing, just describe the build pipeline stages in a few lines please' })

  expect(sent).toEqual(['medium'])
  expect(asked.n).toBe(0)
})

test('the Router panel asks for the keyboard in a terminal only: in the desktop app that pulls the scroll back to the last button (owner case 2026-12-29)', { timeoutMs: 20_000 }, async (engine, on) => {
  const $ = engine as any
  const opened: Array<{ id?: string; focus?: true; closeOnEscape?: true }> = []
  const surfaces = ['desktop']
  wire(on, { sent: [], opened, surfaces })
  await $.session.start({ cwd: '/proj', surface: 'desktop', isInteractive: true })
  await $.command.run({ command: 'route', args: 'settings' })
  surfaces[0] = 'terminal'
  await $.command.run({ command: 'route', args: 'settings' })
  const panels = opened.filter(o => o.id === 'router-panel')
  expect(panels.map(o => o.focus)).toEqual([undefined, true])
  expect(panels.map(o => o.closeOnEscape)).toEqual([true, true])
})

test('/route settings, stats and cache open the Router panel on that tab, as the band buttons do',{ timeoutMs: 20_000 }, async (engine, on) => {
  const $ = engine as any
  const opened: Array<{ id?: string }> = []
  wire(on, { sent: [], opened })
  await $.session.start({ cwd: '/proj', surface: 'terminal', isInteractive: true })
  for (const tab of ['settings', 'stats', 'cache']) {
    const r = await $.command.run({ command: 'route', args: tab })
    expect(r.text).toBe(`Router ${tab} opened.`)
    const panel = await $.ui.mount({ ...PANEL, surface: 'terminal' })
    expect((await panel.find({ key: `router-tab-${tab}` }))?.props.variant).toBe('primary')
    await panel.unmount()
  }
  expect(opened.filter(o => o.id === 'router-panel').length).toBe(3)
  // seen live in the docked panel (~52 cells): Routing's four options fit one line beside the label, and nothing is
  // cached yet, so the Compact legend has no "▲ now 0K"
  await $.command.run({ command: 'route', args: 'settings' })
  const panel = await $.ui.mount({ ...PANEL, surface: 'terminal', props: { ...PANEL.props, bodyColumns: 52 } })
  expect(oneRowOverflow(await panel.find({ key: 'router-chat-opts' }), 52 - 13, 'terminal')).toBe(0)
  expect(await panel.find({ type: 'Text', text: /now 0K/ })).toBeFalsy()
  await panel.unmount()
})

test('an unpinned subagent is routed to the table model; an explicit one is left alone', { timeoutMs: 20_000 }, async (engine, on) => {
  const $ = engine as any // the test engine fills origin, wait and the other session-set fields
  const seen: Array<string | undefined> = []
  on('env.get', () => ({ value: undefined }))
  on('session.root', () => ({ value: '/proj' }))
  on('session.surfaces', () => ({ value: ['desktop'] }))
  on('fs.exists', () => ({ value: false }))
  on('store.get', () => ({ value: undefined }))
  on('command.register', () => ({ value: { command: 'route' } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('agent.spawn', (_, e) => {
    seen.push(e.model)
    return { model: e.model ?? 'inherit', agentId: `a${seen.length}` }
  })

  await $.session.start({ cwd: '/proj', surface: 'desktop', isInteractive: true })
  await $.agent.spawn({ prompt: 'look around', parentModel: 'claude-opus-5-5', subagentType: 'Explore' })
  await $.agent.spawn({ prompt: 'do it', parentModel: 'claude-opus-5-5', subagentType: 'general-purpose' })
  await $.agent.spawn({ prompt: 'do it', parentModel: 'claude-opus-5-5', subagentType: 'general-purpose', model: 'opus' })

  expect(seen).toEqual(['haiku', undefined, 'opus']) // a brief too short to read: the parent's model
})

test('a model or effort named in the prompt wins for that turn, floors included; "from now on" keeps it', { timeoutMs: 20_000 }, async (engine, on) => {
  const $ = engine as any // the test engine fills origin, wait and the other session-set fields
  const models: Array<string> = []
  const sent: Array<unknown> = []
  wire(on, { sent, models, haiku: 'default 0.9' })
  await $.session.start({ cwd: '/proj', surface: 'desktop', isInteractive: true })
  const ask = async (text: string) => { await $.prompt.submit({ text }); await step($, 'medium') }

  await ask('please review this PR for bugs, use haiku for it') // critique is a floor, but the prompt asked
  await ask('Write the summary of the payments module changes for the team') // the next prompt is back on the picked model
  await ask('from now on use sonnet and think hard')
  await ask('Tell me how the ledger service stores its balances today') // still sonnet, still high

  expect(models).toEqual(['haiku', 'claude-opus-5-5', 'sonnet', 'sonnet'])
  expect(sent).toEqual(['high', 'medium', 'high', 'high'])
})

test('"use opus" on an Opus chat keeps a sure quick task on Opus (audit 2026-11-19)', { timeoutMs: 20_000 }, async (engine, on) => {
  const $ = engine as any // the test engine fills origin, wait and the other session-set fields
  const models: Array<string> = []
  wire(on, { sent: [], models, haiku: 'mechanical 0.95', tokens: 5_000 })
  await $.session.start({ cwd: '/proj', surface: 'desktop', isInteractive: true })
  await $.prompt.submit({ text: 'Swap every variable called foo for bar in the utils module' })
  await step($, 'medium') // a sure quick task: its own turn on Haiku
  await $.prompt.submit({ text: 'use opus: swap every variable called baz for qux in the utils module' })
  await step($, 'medium')
  expect(models).toEqual(['haiku', 'claude-opus-5-5'])
})

test('a nested agent is measured against its parent\'s no-router model, not the parent\'s routed one', async (engine, on) => {
  const $ = engine as any // the test engine fills origin, wait and the other session-set fields
  const batches: Array<Array<Step>> = []
  wire(on, { sent: [], batches, files: { '/home/.claude/routing.json': ROUTING }, haiku: 'mechanical 0.95', tokens: 5_000 })
  let n = 0
  on('agent.spawn', (_: unknown, e: { model?: string }) => ({ model: e.model ?? 'inherit', agentId: `sub${++n}` }))
  await $.session.start({ cwd: '/proj', surface: 'desktop', isInteractive: true })
  await $.agent.spawn({ prompt: 'Swap every variable called foo for bar across the utils folder', subagentType: 'general-purpose', parentModel: 'claude-opus-5-5' }) // sub1: Haiku
  await $.agent.spawn({ prompt: 'please review this PR for bugs and missing edge cases', subagentType: 'general-purpose', parentModel: 'claude-haiku-5-5', parentAgentId: 'sub1' }) // sub2: back up to Opus
  await step($, 'medium', 'sub2')
  await end($)
  const sub2 = rows(batches, 'usage').find(r => r[2] === 'general-purpose')!
  // with no router sub1 ran on Opus, so its child is priced on Opus; only the review's raised effort (high) is extra,
  // not the gap to a Haiku parent the person never chose
  expect(Math.round(Number(sub2[6]) * 1e9)).toBe(Math.round((Number(sub2[5]) / 1.4) * 1e9))
})

test('the moved-subagent memory is saved per session in the store', { timeoutMs: 20_000 }, async (engine, on) => {
  const $ = engine as any // the test engine fills origin, wait and the other session-set fields
  const store = new Map<string, unknown>()
  wire(on, { sent: [], batches: [], store, files: { '/home/.claude/routing.json': ROUTING }, haiku: 'mechanical 0.95', tokens: 5_000 })
  on('agent.spawn', (_: unknown, e: { model?: string }) => ({ model: e.model ?? 'inherit', agentId: 'sub1' }))
  await $.session.start({ cwd: '/proj', surface: 'desktop', isInteractive: true })
  await $.agent.spawn({ prompt: 'Swap every variable called foo for bar across the utils folder', subagentType: 'general-purpose', parentModel: 'claude-opus-5-5' })
  await end($)
  const kept = store.get('agents:sess-1') as { asked: Array<[string, string]>; type: Array<[string, string]> }
  expect(kept.asked).toEqual([['sub1', 'opus']])
  expect(kept.type).toEqual([['sub1', 'general-purpose']])
  expect(store.get('agents')).toEqual([['sess-1', 1_000]])
})

test('after a restart a moved subagent is still measured against the model it was moved from', { timeoutMs: 20_000 }, async (engine, on) => {
  const $ = engine as any // the test engine fills origin, wait and the other session-set fields
  const batches: Array<Array<Step>> = []
  // what the process before the restart left in the store
  const stats = { tally: { actualUsd: 5, baselineUsd: 6, extraUsd: 0 }, log: [], mix: { 'opus:medium': { usd: 5, steps: 3, cache: { input: 1, read: 8, write: 1 } } } }
  const store = new Map<string, unknown>([['agents:sess-1', { at: 1, asked: [['sub1', 'opus']], type: [['sub1', 'general-purpose']], stats }]])
  wire(on, { sent: [], batches, store, files: { '/home/.claude/routing.json': ROUTING }, tokens: 5_000 })
  await $.session.start({ cwd: '/proj', surface: 'desktop', isInteractive: true })
  for await (const _ of $.turn.step({ turnId: 't', index: 0, model: 'haiku', effort: 'medium', messageCount: 1, agentId: 'sub1' })) { /* drain */ }
  await end($)
  const row = rows(batches, 'usage').find(r => r[2] === 'general-purpose')!
  expect(row[3]).toBe('haiku')
  expect(Number(row[6])).toBeGreaterThan(Number(row[5]) * 10) // [5] spent, [6] no router: priced on Opus, not on Haiku
  expect(row.slice(8)).toEqual([USAGE.input_tokens, 0, 0]) // prompt tokens: uncached, read, written
  // the chat's Stats carried on from before the restart
  const kept = store.get('agents:sess-1') as { stats: { tally: { actualUsd: number }; mix: Record<string, { steps: number }> } }
  expect(kept.stats.tally.actualUsd).toBeGreaterThan(5)
  expect(Object.keys(kept.stats.mix)).toEqual(['opus:medium', 'haiku:medium'])
})

test('a chat from before the model band gets its band from the turn log', { timeoutMs: 20_000 }, async (engine, on) => {
  const $ = engine as any // the test engine fills origin, wait and the other session-set fields
  const row = { id: 't1', who: 'main', cls: 'message', model: 'sonnet', effort: 'medium', picker: 'medium', usd: 0.2, baseUsd: 0.4, steps: 2 }
  const store = new Map<string, unknown>([['agents:sess-1', { at: 1, stats: { tally: { actualUsd: 0.2, baselineUsd: 0.4, extraUsd: 0 }, log: [row] } }]])
  wire(on, { sent: [], batches: [], store, files: { '/home/.claude/routing.json': ROUTING }, tokens: 5_000 })
  await $.session.start({ cwd: '/proj', surface: 'desktop', isInteractive: true })
  await end($)
  const kept = store.get('agents:sess-1') as { stats: { mix: Record<string, { usd: number; steps: number }> } }
  expect(kept.stats.mix).toEqual({ 'sonnet:medium': { usd: 0.2, steps: 2, cache: { input: 0, read: 0, write: 0 } } })
})

test('a main-thread step pays the 1-hour cache write, a subagent step the 5-minute one', { timeoutMs: 20_000 }, async (engine, on) => {
  const $ = engine as any // the test engine fills origin, wait and the other session-set fields
  const batches: Array<Array<Step>> = []
  wire(on, { sent: [], batches, files: { '/home/.claude/routing.json': ROUTING }, haiku: 'default 0.9', write: 1_000_000, tokens: 5_000 })
  on('agent.spawn', (_: unknown, e: { model?: string }) => ({ model: e.model ?? 'inherit', agentId: 'sub1' }))
  await $.session.start({ cwd: '/proj', surface: 'desktop', isInteractive: true })
  await step($, 'medium')
  await $.agent.spawn({ prompt: 'x', subagentType: 'Explore', parentModel: 'claude-opus-5-5', model: 'opus' })
  await step($, 'medium', 'sub1')
  await end($)
  const usd = (who: string) => Math.round(Number(rows(batches, 'usage').find(r => r[2] === who)![5]))
  expect(usd('main')).toBe(8) // $8 per M on Opus
  expect(usd('Explore')).toBe(5) // $5 per M
})

test('Claude calling Codex or Antigravity in Bash runs untouched (owner ask 2026-11-30)', { timeoutMs: 20_000 }, async (engine, on) => {
  const $ = engine as any // the test engine fills origin, wait and the other session-set fields
  const ran: string[] = []
  wire(on, { sent: [] })
  on('tool.call', (_: unknown, e: { tool: string; command?: string }) => { if (e.tool === 'Bash') ran.push(e.command!); return { result: 'ok' } })
  await $.session.start({ cwd: '/proj', surface: 'desktop', isInteractive: true })
  const commands = ['codex exec -s workspace-write "fix src/" < /dev/null', 'agy -p "check the slides"', 'grep -rn "agy -p" docs/']
  for (const command of commands) expect((await $.tool.call({ tool: 'Bash', command })).deny).toBe(undefined)
  expect(ran).toEqual(commands)
})

test('a version pinned in an agent file or on the call runs the newest model of its family', { timeoutMs: 20_000 }, async (engine, on) => {
  const $ = engine as any // the test engine fills origin, wait and the other session-set fields
  const seen: Array<string | undefined> = []
  on('env.get', () => ({ value: undefined }))
  on('session.root', () => ({ value: '/proj' }))
  on('session.surfaces', () => ({ value: ['desktop'] }))
  on('fs.exists', (_: unknown, e: { path: string }) => ({ value: e.path.replace(/\\/g, '/').endsWith('/.claude/agents/old-pin.md') }))
  on('fs.read', () => ({ value: '---\nname: old-pin\nmodel: claude-opus-4-1\n---\nbody' }))
  on('store.get', () => ({ value: undefined }))
  on('command.register', () => ({ value: { command: 'route' } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('session.start', (_: unknown, e: { cwd: string }) => ({ cwd: e.cwd }))
  on('agent.spawn', (_: unknown, e: { model?: string }) => { seen.push(e.model); return { model: e.model ?? 'inherit', agentId: `a${seen.length}` } })

  await $.session.start({ cwd: '/proj', surface: 'desktop', isInteractive: true })
  await $.agent.spawn({ prompt: 'x', parentModel: 'claude-opus-5-5', subagentType: 'old-pin' })
  await $.agent.spawn({ prompt: 'x', parentModel: 'claude-opus-5-5', subagentType: 'general-purpose', model: 'claude-sonnet-4-5-20250929' })
  await $.agent.spawn({ prompt: 'x', parentModel: 'claude-opus-5-5', subagentType: 'general-purpose', model: 'haiku' })

  expect(seen).toEqual(['opus', 'sonnet', 'haiku'])
})

const PANE = {
  plugin: 'router', component: 'Pane', requestId: 'router',
  props: { title: 'Router', isFocused: false, bodyColumns: 80, placement: 'dock', scroll: { offset: 0, bodyRows: 60 }, view: {} },
} as const

const BAND_SITE = {
  plugin: 'router', component: 'AbovePrompt',
  // wide enough for every part: tests of what a button does are not tests of what fits (those set their width)
  props: { hasSurvey: false, isWorking: false, maxRows: 12, bodyColumns: 160, scroll: { offset: 0, bodyRows: 12 }, view: {} },
} as const
const PANEL = {
  plugin: 'router', component: 'Pane', requestId: 'router-panel',
  props: { title: 'Router', isFocused: true, bodyColumns: 80, placement: 'dock', scroll: { offset: 0, bodyRows: 60 }, view: {} },
} as const
// The band and the Router panel its buttons open, mounted together: a press goes wherever the key is drawn, a find
// looks in the band first. `band` alone is the row above the prompt.
const BAND = { ...BAND_SITE, both: true } as const
async function mountBoth($: any, spec: any) {
  const { both, ...site } = spec
  const band = await $.ui.mount(site)
  if (!both) return band
  const panel = await $.ui.mount({ ...PANEL, surface: site.surface })
  const where = async (q: any) => ((await band.find(q)) ? band : panel)
  return {
    band,
    panel,
    find: async (q: any) => (await band.find(q)) ?? (await panel.find(q)),
    findAll: async (q: any) => [...(await band.findAll(q)), ...(await panel.findAll(q))],
    press: async (q: any) => (await where(q)).press(q),
    unmount: async () => { await band.unmount(); await panel.unmount() },
  }
}

test('the Board never runs text from a prompt, a project name or an agent type as markup', { timeoutMs: 20_000 }, async () => {
  const evil = '</script><img src=x onerror=alert(1)>'
  const b = { day: '2026-11-18', project: evil, session: 's', label: evil, first: 1, last: 2, turns: 1, byModel: { opus: { usd: 1, base: 2, extra: 0, steps: 1 } }, agents: { [evil]: { runs: 1, routed: 0, respawned: 0, usd: 0, base: 0, extra: 0 } } }
  const turn = { id: 't', who: evil, cls: evil, model: evil, effort: evil, picker: '', usd: 0, baseUsd: 0, steps: 1 }
  const html = boardHtml([b], [turn], 's', evil, evil, evil, null, evil)
  expect(html).not.toContain('<img')
  expect(html.match(/<\/script>/gi)?.length).toBe(html.match(/<script/gi)?.length) // only the page's own script tags close
})

test('withMode sets "mode" and keeps the rest of the file as written', { timeoutMs: 20_000 }, async () => {
  const aligned = '{\n  "$comment": "x",\n  "mode": "on",\n  "main": { "model": "opus",   "effort": "medium" }\n}\n'
  expect(withMode(aligned, 'off')).toBe(aligned.replace('"mode": "on"', '"mode": "off"'))
  expect(JSON.parse(withMode('{\n  "codex": { "effort": "xhigh" }\n}\n', 'off'))).toEqual({ mode: 'off', codex: { effort: 'xhigh' } })
  expect(JSON.parse(withMode(undefined, 'off'))).toEqual({ mode: 'off' })
  expect(JSON.parse(withMode('{}', 'on'))).toEqual({ mode: 'on' })
  expect(JSON.parse(withMode('{"main":{"model":"opus"},"mode":"on"}', 'off'))).toEqual({ main: { model: 'opus' }, mode: 'off' }) // one line: no second key
  expect(() => withMode('{ broken', 'off')).toThrow()
})

test('the band is one row; Stats opens the card; Settings turns routing off for the project in its routing.json', { timeoutMs: 20_000 }, async (engine, on) => {
  const $ = engine as any // the test engine fills origin, wait and the other session-set fields
  const files: Record<string, string> = { '/home/.claude/routing.json': ROUTING }
  wire(on, { sent: [], files, haiku: 'mechanical 0.95' })
  await $.session.start({ cwd: '/proj', surface: 'desktop', isInteractive: true })
  await $.prompt.submit({ text: 'Swap every variable called foo for bar in the utils module and the tests too' })
  await step($, 'high')

  const band = await mountBoth($, { ...BAND, surface: 'desktop' })
  expect([await band.find({ type: 'Text', text: 'Haiku' }), await band.find({ type: 'Text', text: 'low' })].every(Boolean)).toBe(true)
  expect(await band.find({ type: 'Text', text: 'saved $0.00' })).toBeTruthy()
  expect(await band.find({ type: 'Text', text: /fits this task better/ })).toBeFalsy() // the turn moved by itself: no tip
  expect(await band.find({ type: 'Svg' })).toBeFalsy()

  await band.press({ key: 'router-stats' })
  const card = await band.find({ type: 'Svg' })
  expect(card?.props.alt).toMatch(/This chat saved \$0\.00/)
  expect(card?.props.alt).toMatch(/Now Haiku low \(auto\), you picked high/)

  await band.press({ key: 'router-settings' })
  expect((await band.find({ type: 'Svg' }))?.props.alt).toMatch(/^Compact at /) // the card is gone; the one picture is the Compact at slider
  await band.press({ key: 'router-project-off' })
  expect(JSON.parse(files['/proj/.claude/routing.json'] ?? '{}')).toEqual({ mode: 'off' })
  expect(await band.find({ type: 'Text', text: 'off in this project' })).toBeTruthy()

  await band.press({ key: 'router-global-off' })
  expect(JSON.parse(files['/home/.claude/routing.json'] ?? '{}').mode).toBe('off')
  await band.press({ key: 'router-project-on' }) // the project switch wins over Everywhere
  expect([await band.find({ type: 'Text', text: 'Haiku' }), await band.find({ type: 'Text', text: 'low' })].every(Boolean)).toBe(true)

  await band.press({ key: 'router-chat-off' })
  expect(await band.find({ type: 'Text', text: 'off in this chat' })).toBeTruthy()
  await band.unmount()
})

test("this chat's own settings come back after a restart and outlast another session's routing switch (owner case 2026-11-26)", { timeoutMs: 20_000 }, async (engine, on) => {
  const $ = engine as any
  const files: Record<string, string> = { '/home/.claude/routing.json': ROUTING }
  // what the process before the restart left: this chat off, keep awake off, effort pinned high
  const store = new Map<string, unknown>([['chat:sess-1', { mode: 'off', awake: false, effort: 'high' }]])
  wire(on, { sent: [], files, store, ownClock: true })
  const clock = mock.clock(on, { now: 1_000 })
  await $.session.start({ cwd: '/proj', surface: 'desktop', isInteractive: true })
  const band = await mountBoth($, { ...BAND, surface: 'desktop' })
  expect(await band.find({ type: 'Text', text: 'off in this chat' })).toBeTruthy()
  files['/home/.claude/routing.json'] = JSON.stringify({ ...JSON.parse(ROUTING), mode: 'on' }) // another session's Settings wrote it
  await clock.advance(11_000)
  await band.unmount()
  const again = await mountBoth($, { ...BAND, surface: 'desktop' })
  await clock.advance(1_000)
  expect(await again.find({ type: 'Text', text: 'off in this chat' })).toBeTruthy() // still this chat's choice
  await again.press({ key: 'router-settings' })
  expect((await again.find({ key: 'router-chat-awake-off' }))?.props.variant).toBe('primary')
  expect((await again.find({ key: 'router-effort-high' }))?.props.variant).toBe('primary')
  await again.press({ key: 'router-chat-both' })
  await again.press({ key: 'router-chat-awake-on' })
  expect(store.get('chat:sess-1')).toEqual({ mode: 'both', awake: true, effort: 'high' })
  expect(store.get('chats')).toEqual(['sess-1'])
  await again.press({ key: 'router-global-off' }) // a switch made here: the chat follows it
  expect(await again.find({ type: 'Text', text: 'off everywhere' })).toBeTruthy()
  expect((store.get('chat:sess-1') as { mode: unknown }).mode).toBe(null)
  await again.unmount()
})

test('Compact at after a restart: colours and the cheapest point from the kept growth, the scale to the model\'s own limit, now as an arrow when under the track (owner case 2026-11-26)', async (engine, on) => {
  const $ = engine as any
  const files: Record<string, string> = { '/home/.claude/routing.json': ROUTING }
  const store = new Map<string, unknown>([['chat:sess-1', { growth: 5_000 }]]) // kept before the restart
  const opts = { sent: [] as Array<unknown>, files, store, read: 171_000, write: 0, window: 1_000_000, engineAt: 367_000, rawMax: 400_000 }
  wire(on, opts)
  await $.session.start({ cwd: '/proj', surface: 'desktop', isInteractive: true })
  await step($, 'medium') // one step since the restart: too few to measure growth again
  const panel = await $.ui.mount({ ...PANEL, surface: 'terminal' })
  await panel.press({ key: 'router-tab-settings' })
  const p = (await panel.find({ type: 'Client' }))?.props.props as SliderProps
  expect(p.max).toBe(1_000_000) // the model's limit, not settings.json's 400K window
  expect(p.marks.find(m => m[1] === '★')?.[0]).toBe(300_000)
  expect(p.zones[0]?.[1]).toBe('#9061c2') // coloured at once
  expect(await panel.find({ type: 'Text', text: /This chat grows 5K a step/ })).toBeTruthy()
  for (const r of [181_000, 191_000, 201_000, 211_000, 221_000]) { opts.read = r; await step($, 'medium') }
  expect(Math.round((store.get('chat:sess-1') as { growth: number }).growth)).toBe(10_000) // measured again and kept every 5th step
  await panel.unmount()
})

test('a chat that grows under 1K a step says so in tokens, never as 0K or with decimals on K (owner case 2026-11-26)', { timeoutMs: 20_000 }, async (engine, on) => {
  const $ = engine as any
  wire(on, { sent: [], store: new Map<string, unknown>([['chat:sess-1', { growth: 412 }]]), read: 171_000, write: 0, window: 1_000_000 })
  await $.session.start({ cwd: '/proj', surface: 'desktop', isInteractive: true })
  await step($, 'medium')
  const panel = await $.ui.mount({ ...PANEL, surface: 'terminal' })
  await panel.press({ key: 'router-tab-settings' })
  expect(await panel.find({ type: 'Text', text: /This chat grows 410 tokens a step\./ })).toBeTruthy()
  await panel.unmount()
})

test('routing turned on for the project in another session reaches this one: the band follows within seconds (owner case 2026-11-25)', { timeoutMs: 20_000 }, async (engine, on) => {
  const $ = engine as any
  const files: Record<string, string> = { '/proj/.claude/routing.json': JSON.stringify({ mode: 'off' }) }
  wire(on, { sent: [], files, ownClock: true })
  const clock = mock.clock(on, { now: 1_000 })
  await $.session.start({ cwd: '/proj', surface: 'desktop', isInteractive: true })
  const band = await mountBoth($, { ...BAND, surface: 'desktop' })
  expect(await band.find({ type: 'Text', text: 'off in this project' })).toBeTruthy()
  files['/proj/.claude/routing.json'] = JSON.stringify({ mode: 'on' }) // another session's Settings wrote it
  await clock.advance(11_000)
  await band.unmount()
  const again = await mountBoth($, { ...BAND, surface: 'desktop' }) // a redraw notices the change and draws again
  await clock.advance(1_000)
  expect(await again.find({ type: 'Text', text: 'off in this project' })).toBeFalsy()
  await again.unmount()
  // and a prompt follows it at once, without waiting for a redraw
  files['/proj/.claude/routing.json'] = JSON.stringify({ mode: 'off' })
  await clock.advance(11_000)
  await $.prompt.submit({ text: 'please review this PR for bugs and missing edge cases', origin: { kind: 'composer' }, wait: false })
  const fourth = await mountBoth($, { ...BAND, surface: 'desktop' })
  expect(await fourth.find({ type: 'Text', text: 'off in this project' })).toBeTruthy()
  await fourth.unmount()
})

test("an Everywhere switch flipped in another session reaches this one: keep awake, units, hours (owner case 2026-12-03)", { timeoutMs: 20_000 }, async (engine, on) => {
  const $ = engine as any
  const store = new Map<string, unknown>([['features', { awake: false }]])
  wire(on, { sent: [], files: { '/home/.claude/routing.json': ROUTING }, store, ownClock: true })
  const clock = mock.clock(on, { now: 1_000 })
  await $.session.start({ cwd: '/proj', surface: 'desktop', isInteractive: true })
  const band = await mountBoth($, { ...BAND, surface: 'desktop' })
  await band.press({ key: 'router-settings' })
  expect((await band.find({ key: 'router-f-awake-off' }))?.props.variant).toBe('primary')
  await band.unmount()
  // another session's Settings saved these
  store.set('features', { awake: true })
  store.set('units', 'plan')
  store.set('awakeHours', 4)
  await clock.advance(11_000)
  const again = await mountBoth($, { ...BAND, surface: 'desktop' }) // a redraw notices the change and draws again
  await clock.advance(1_000)
  await again.press({ key: 'router-settings' })
  expect((await again.find({ key: 'router-f-awake-on' }))?.props.variant).toBe('primary')
  expect((await again.find({ key: 'router-units-plan' }))?.props.variant).toBe('primary')
  expect((await again.find({ key: 'router-awake-hours-4' }))?.props.variant).toBe('primary')
  await again.unmount()
})

test('one prompt never proposes a cheaper model for the chat; a stronger one is still suggested', { timeoutMs: 20_000 }, async (engine, on) => {
  const $ = engine as any // the test engine fills origin, wait and the other session-set fields
  const routing = JSON.stringify({
    main: { model: 'opus', effort: 'medium' },
    classes: { 'scoped-code': { model: 'sonnet', effort: 'medium' }, 'rare-hard': { model: 'fable', effort: 'medium', floor: true } },
  })
  wire(on, { sent: [], files: { '/home/.claude/routing.json': routing } })
  await $.session.start({ cwd: '/proj', surface: 'desktop', isInteractive: true })
  const band = await mountBoth($, { ...BAND, surface: 'desktop' })
  await $.prompt.submit({ text: 'The billing build finished, check it and fix the failing test' }) // scoped-code -> Sonnet, below the Opus chat
  expect(await band.find({ type: 'Text', text: /fits this task better/ })).toBeFalsy()
  await $.prompt.submit({ text: 'Plan the migration of the whole billing service to the new ledger' }) // rare-hard -> Fable, above it
  expect(await band.find({ type: 'Text', text: /Fable fits this task better \(rare-hard\)/ })).toBeTruthy()
  await band.unmount()
})

test('a model the account cannot use gives the chat back and is not offered again (owner case 2026-11-27)', { timeoutMs: 20_000 }, async (engine, on) => {
  const $ = engine as any
  const models: Array<string> = []
  const toasts: Array<string> = []
  const routing = JSON.stringify({ main: { model: 'opus', effort: 'medium' }, classes: { 'rare-hard': { model: 'fable', effort: 'xhigh', floor: true } } })
  wire(on, { sent: [], models, files: { '/home/.claude/routing.json': routing } })
  on('ui.toast', (_: unknown, e: { text: string }) => { toasts.push(e.text); return { value: undefined } })
  on('classic.StopFailure', () => ({}))
  const spawned: Array<string | undefined> = []
  on('agent.spawn', (_: unknown, e: { model?: string }) => { spawned.push(e.model); return { model: e.model ?? 'inherit', agentId: 'sub1' } })
  await $.session.start({ cwd: '/proj', surface: 'desktop', isInteractive: true })
  const band = await mountBoth($, { ...BAND, surface: 'desktop' })
  await $.prompt.submit({ text: 'Do a deep research of side jobs I could run online' }) // rare-hard: a Fable tip
  await band.press({ key: 'router-switch' })
  await step($, 'medium')
  expect(models).toEqual(['fable'])
  // a Pro plan with usage credits off: the Fable request fails on billing
  await $.classic.StopFailure({ error: 'billing_error' })
  expect(toasts.some(t => /Fable is not available on this account.*back on Opus/.test(t))).toBe(true)
  await step($, 'medium') // "Try again": the session's own model, not Fable again
  expect(models).toEqual(['fable', 'claude-opus-5-5'])
  await $.agent.spawn({ prompt: 'research side jobs', parentModel: 'claude-opus-5-5', subagentType: 'general-purpose', model: 'fable' })
  expect(spawned).toEqual(['opus']) // the main model asked for Fable: it would fail, so the parent's model runs
  await $.session.end({ reason: 'clear', sessionId: 'sess-1', resume: { sessionId: 'sess-1' } }) // a new chat in the same process
  await $.prompt.submit({ text: 'Now a deep research of bigger business ideas' })
  expect(await band.find({ type: 'Text', text: /fits this task better/ })).toBeFalsy() // no Fable tip for the rest of the process
  await band.unmount()
})

test("a model picked in the app beats the router's pick for the chat (owner case 2026-11-27)", { timeoutMs: 20_000 }, async (engine, on) => {
  const $ = engine as any
  const models: Array<string> = []
  wire(on, { sent: [], models })
  on('ui.toast', () => ({ value: undefined }))
  on('classic.PostModelSwitch', () => ({}))
  await $.session.start({ cwd: '/proj', surface: 'desktop', isInteractive: true })
  const band = await mountBoth($, { ...BAND, surface: 'desktop' })
  await band.press({ key: 'router-settings' })
  await band.press({ key: 'router-model-sonnet' })
  await step($, 'medium')
  expect(models).toEqual(['sonnet'])
  await $.classic.PostModelSwitch({ from_model: 'claude-opus-5-5', to_model: 'claude-haiku-5-5', requested_model: 'haiku' })
  await step($, 'medium') // the step helper sends Opus as the session's model: no router override on top
  expect(models).toEqual(['sonnet', 'claude-opus-5-5'])
  await band.unmount()
})

test('a model named in the prompt drops the model tip; a model with its effort in any language only quiets it, the turn stays as it is (owner case 2026-12-10)', { timeoutMs: 20_000 }, async (engine, on) => {
  const $ = engine as any
  const models: Array<string> = []
  const routing = JSON.stringify({ main: { model: 'sonnet', effort: 'medium' }, classes: { 'rare-hard': { model: 'fable', effort: 'xhigh', floor: true } } })
  wire(on, { sent: [], models, files: { '/home/.claude/routing.json': routing } })
  await $.session.start({ cwd: '/proj', surface: 'desktop', isInteractive: true })
  const band = await mountBoth($, { ...BAND, surface: 'desktop' })
  await $.prompt.submit({ text: 'Plan the migration of the whole billing service, use opus' }) // rare-hard with a model of yours: no tip
  expect(await band.find({ type: 'Text', text: /fits this task better/ })).toBeFalsy()
  await $.prompt.submit({ text: 'Do a deep research of side jobs I could run online' }) // rare-hard: a Fable tip
  expect(await band.find({ type: 'Text', text: /Fable fits this task better/ })).toBeTruthy()
  await $.prompt.submit({ text: 'Was ist Lastverteilung? Und stell das Modell auf Haiku Low um.' }) // a question, then the model in another language
  expect(await band.find({ type: 'Text', text: /fits this task better/ })).toBeFalsy()
  await step($, 'medium')
  expect(models.at(-1)).not.toBe('haiku') // it may be for another session: nothing is set from it
  await band.unmount()
})

test('a model picked in the app drops a model tip raised before it (owner case 2026-12-10)', { timeoutMs: 20_000 }, async (engine, on) => {
  const $ = engine as any
  const routing = JSON.stringify({ main: { model: 'sonnet', effort: 'medium' }, classes: { 'rare-hard': { model: 'fable', effort: 'xhigh', floor: true } } })
  wire(on, { sent: [], files: { '/home/.claude/routing.json': routing } })
  on('classic.PostModelSwitch', () => ({}))
  await $.session.start({ cwd: '/proj', surface: 'desktop', isInteractive: true })
  const band = await mountBoth($, { ...BAND, surface: 'desktop' })
  await $.prompt.submit({ text: 'Do a deep research of side jobs I could run online' })
  expect(await band.find({ type: 'Text', text: /Fable fits this task better/ })).toBeTruthy()
  await $.classic.PostModelSwitch({ from_model: 'claude-sonnet-5-5', to_model: 'claude-opus-5-5', requested_model: 'opus', source: 'sdk' }) // the desktop app's own switch
  expect(await band.find({ type: 'Text', text: /fits this task better/ })).toBeFalsy()
  await band.unmount()
})

test('the band model arrows aim one family at a time and switch only from the row that names the cost (owner ask 2026-12-10)', { timeoutMs: 20_000 }, async (engine, on) => {
  const $ = engine as any
  const models: Array<string> = []
  const toasts: Array<string> = []
  wire(on, { sent: [], models, tokens: 50_000, haiku: 'critique 0.95' })
  on('ui.toast', (_: unknown, e: { text: string }) => { toasts.push(e.text); return { value: undefined } })
  on('classic.PostModelSwitch', () => ({}))
  await $.session.start({ cwd: '/proj', surface: 'desktop', isInteractive: true })
  const band = await mountBoth($, { ...BAND, surface: 'desktop', props: { ...BAND.props, bodyColumns: 200 } }) // the model arrows come last: a wide band
  await $.prompt.submit({ text: 'please review this PR for bugs and missing edge cases' })
  await step($, 'medium')
  await band.press({ key: 'router-aim-down' }) // Opus → Sonnet
  await band.press({ key: 'router-aim-down' }) // → Haiku
  expect(await band.find({ type: 'Text', text: /^Haiku for this chat\? Switching re-reads the chat: about \$/ })).toBeTruthy()
  // a switch that keeps the chat's family (the router's own picker sync, a resume) leaves the question up (review 2026-12-11)
  await $.classic.PostModelSwitch({ from_model: 'claude-opus-5-5', to_model: 'claude-opus-5-5', requested_model: 'opus', source: 'auto' })
  expect(await band.find({ type: 'Text', text: /^Haiku for this chat\?/ })).toBeTruthy()
  // the lowest: the arrow stays, grey, takes no press, and says why on hover (owner ask 2026-12-10)
  const end = await band.find({ key: 'router-aim-down' })
  expect(end?.type).toBe('Box')
  expect(JSON.stringify(await band.find({ key: 'router-aim-down-why' }))).toContain('Already the lowest model')
  await step($, 'medium')
  expect(models.at(-1)).not.toBe('haiku') // nothing switched by the arrows alone
  await band.press({ key: 'router-aim-up' }) // back to Sonnet
  expect(await band.find({ type: 'Text', text: /^Sonnet for this chat\?/ })).toBeTruthy()
  await band.press({ key: 'router-switch' })
  await step($, 'medium')
  expect(models.at(-1)).toBe('sonnet')
  expect(await band.find({ type: 'Text', text: /for this chat\?/ })).toBeFalsy()
  await band.press({ key: 'router-aim-up' }) // Sonnet → Opus, then back: nothing aimed
  await band.press({ key: 'router-aim-down' })
  expect(await band.find({ type: 'Text', text: /for this chat\?/ })).toBeFalsy()
  await band.unmount()
})

test('the model arrows sit right after the effort arrows; running nudges keep their Stop ahead of them (owner pick 2026-12-10)', { timeoutMs: 30_000 }, async (engine, on) => {
  const $ = engine as any
  wire(on, { sent: [], nudges: [], store: new Map([['gaps', []]]), files: { '/home/.claude/routing.json': ROUTING }, read: 200_000, write: 0, ownClock: true })
  mock.clock(on, { now: 1_000 })
  on('ui.toast', () => ({ value: undefined }))
  await $.session.start({ cwd: '/proj', surface: 'desktop', isInteractive: true })
  await $.prompt.submit({ text: 'please review this PR for bugs and missing edge cases', origin: { kind: 'composer' }, wait: false })
  await step($, 'medium')
  // the widths, 60 to 200 cells, where the lower part shows while the higher one does not (greedy fit allows a smaller
  // part into the room a bigger one left, so the rule is about room: the higher part takes it first)
  const outranked = async (higher: string, lower: string) => {
    const bad: Array<number> = []
    for (let w = 60; w <= 200; w += 2) {
      const b = await $.ui.mount({ ...BAND, surface: 'desktop', props: { ...BAND.props, bodyColumns: w } })
      const all = await b.drawn()
      const has = (k: string) => JSON.stringify(all).includes(`"${k}"`)
      if (has(lower) && !has(higher) && w >= 110) bad.push(w)
      await b.unmount()
    }
    return bad
  }
  const band = await mountBoth($, { ...BAND, surface: 'desktop' })
  expect((await band.find({ key: 'router-awake' }))?.props.label).toBe('Stop nudges')
  expect(await outranked('router-awake', 'router-aim-up')).toEqual([]) // nudges run: their Stop takes the room first
  await band.press({ key: 'router-awake' }) // keep awake off: the model arrows go ahead of it
  expect(await band.find({ key: 'router-aim-up' })).toBeTruthy() // at 100 cells, the owner's band
  expect(await outranked('router-aim-up', 'router-awake')).toEqual([])
  await band.unmount()
})
test('effort only: a subagent keeps its model but gets its tier effort', { timeoutMs: 20_000 }, async (engine, on) => {
  const $ = engine as any // the test engine fills origin, wait and the other session-set fields
  const sent: Array<unknown> = []
  const models: Array<string | undefined> = []
  wire(on, { sent })
  on('agent.spawn', (_: unknown, e: { model?: string }) => { models.push(e.model); return { model: e.model ?? 'inherit', agentId: 'sub1' } })
  await $.session.start({ cwd: '/proj', surface: 'desktop', isInteractive: true })
  await $.command.run({ command: 'route', args: 'models off' })
  await $.agent.spawn({ prompt: 'look around', parentModel: 'claude-opus-5-5', subagentType: 'Explore' })
  await step($, 'high', 'sub1')
  expect(models).toEqual([undefined])
  expect(sent).toEqual(['medium'])
})

test('the ledger keeps each session per day; the classifier counts as spend with no baseline', { timeoutMs: 20_000 }, async (engine, on) => {
  const $ = engine as any // the test engine fills origin, wait and the other session-set fields
  const files: Record<string, string> = { '/home/.claude/routing.json': ROUTING }
  const batches: Array<Array<Step>> = []
  wire(on, { sent: [], files, batches, haiku: 'mechanical 0.95' })
  await $.session.start({ cwd: '/proj', surface: 'desktop', isInteractive: true })
  await $.prompt.submit({ text: '<system-reminder>injected</system-reminder>\nSwap every variable called foo for bar in the utils module and the tests too' })
  await step($, 'high')
  await step($, 'high') // a second step of the same turn: still one turn
  await end($)

  const d = new Date(1_000)
  const day = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
  expect(files['/home/.claude/router/sqlite.mjs']).toBe(RUNNER)
  const label = 'Swap every variable called foo for bar in the utils module a' // cut at 60 characters
  expect(rows(batches, 'sessions').at(-1)).toEqual(['sess-1', 'proj', label])
  expect(rows(batches, 'days').reduce((n, r) => n + Number(r[2]), 0)).toBe(1)
  // the first prompt's 3 classifier samples (who 'router', no baseline, all extra) and the 2 steps, moved to Haiku low by
  // itself; with no router they run on Opus at the picker's high effort
  const usage = rows(batches, 'usage')
  expect(usage.every(r => r[0] === day && r[1] === 'sess-1' && r[3] === 'haiku')).toBe(true)
  expect(usage.map(r => r[2])).toEqual(['router', 'router', 'router', 'main', 'main'])
  expect(usage.filter(r => r[2] === 'router').every(r => r[6] === 0 && r[7] === r[5])).toBe(true)
  const main = usage.find(r => r[2] === 'main')!
  expect(Math.round(Number(main[6]) * 1e8)).toBe(27222) // Opus, the whole step x 1.4/0.72 for high vs low: (10 x $4 + 5 x $20) per M
  expect(Math.round(Number(main[5]) * 1e8)).toBe(350) // $0.0000035 on Haiku
  expect(main[7]).toBe(0) // cheaper than with no router: nothing extra
  // the same steps by effort: low for the class, high with no router, why 'class'; money matches the usage rows
  const eff = rows(batches, 'efforts')
  expect(eff.map(r => r.slice(2, 8))).toEqual([['main', 'haiku', 'low', 'high', 'mechanical', 'class'], ['main', 'haiku', 'low', 'high', 'mechanical', 'class']])
  expect(eff.map(r => r[8])).toEqual([Number(main[5]), Number(main[5])])
  expect(eff.map(r => r[9])).toEqual([Number(main[6]), Number(main[6])])
  // the session's first batch trims the ledger: effort detail after 60 days, the rest after 400, sessions with no day
  const trim = batches.flat().filter(x => x.sql.startsWith('DELETE FROM'))
  expect(trim.map(x => x.sql.split(' ')[2])).toEqual(['efforts', 'usage', 'days', 'spawns', 'switches', 'switches', 'switches', 'sessions']) // the last two keep Training's unlabelled rows in balance
  const ago = (n: number) => { const t = new Date(1_000 - n * 86_400_000); return `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, '0')}-${String(t.getDate()).padStart(2, '0')}` }
  expect(trim.map(x => x.params?.[0])).toEqual([ago(60), ago(400), ago(400), ago(400), ago(400), ago(0), ago(0), undefined]) // today's unlabelled rows can still be rated
  // once per session, after the waiting rows
  const first = batches.findIndex(b => b.some(x => x.sql.startsWith('DELETE FROM')))
  expect(batches[first]!.findIndex(x => x.sql.startsWith('DELETE')) > batches[first]!.findIndex(x => x.sql.startsWith('INSERT INTO usage'))).toBe(true)
})

test('the effort ledger says why: an effort named in the prompt is booked as asked', { timeoutMs: 20_000 }, async (engine, on) => {
  const $ = engine as any
  const batches: Array<Array<Step>> = []
  wire(on, { sent: [], files: {}, batches, haiku: 'mechanical 0.95' })
  await $.session.start({ cwd: '/proj', surface: 'desktop', isInteractive: true })
  await $.prompt.submit({ text: 'Swap every variable called foo for bar in the utils module, use high effort' })
  await step($, 'medium')
  await end($)
  const eff = rows(batches, 'efforts').filter(r => r[2] === 'main')
  expect(eff.at(-1)!.slice(4, 8)).toEqual(['high', 'high', 'mechanical', 'asked']) // named in the prompt: the person's, so asked too
})

test("a subagent the router moved to Haiku is measured against its parent's model", { timeoutMs: 20_000 }, async (engine, on) => {
  const $ = engine as any // the test engine fills origin, wait and the other session-set fields
  const batches: Array<Array<Step>> = []
  wire(on, { sent: [], files: { '/home/.claude/routing.json': ROUTING }, batches })
  on('agent.spawn', (_: unknown, e: { model?: string }) => ({ model: e.model ?? 'inherit', agentId: 'sub1' }))
  await $.session.start({ cwd: '/proj', surface: 'desktop', isInteractive: true })
  await $.agent.spawn({ prompt: 'find where the config is loaded', parentModel: 'claude-opus-5-5', subagentType: 'Explore' })
  for await (const _ of $.turn.step({ turnId: 't', index: 0, model: 'haiku', effort: 'medium', messageCount: 1, agentId: 'sub1' })) { /* drain */ }
  await end($)
  const row = rows(batches, 'usage').find(r => r[2] === 'Explore')!
  expect(row[3]).toBe('haiku')
  expect(Number(row[6]) / Number(row[5]) > 4).toBe(true) // Opus prices are 5x Haiku's; a Haiku baseline would give about 1
})

test('a failed save keeps the rows for the next batch and warns once', { timeoutMs: 20_000 }, async (engine, on) => {
  const $ = engine as any // the test engine fills origin, wait and the other session-set fields
  const toasts: Array<string> = []
  const opts = { sent: [], files: { '/home/.claude/routing.json': ROUTING }, haiku: 'mechanical 0.95', batches: [] as Array<Array<Step>>, runFails: true }
  wire(on, opts)
  on('ui.toast', (_: unknown, e: { text: string }) => { toasts.push(e.text); return { value: undefined } })
  await $.session.start({ cwd: '/proj', surface: 'desktop', isInteractive: true })
  await $.prompt.submit({ text: 'Swap every variable called foo for bar in the utils module' })
  await step($, 'high')
  await end($)
  await end($)
  expect(toasts.filter(t => t.includes('need Node.js')).length).toBe(1)
  expect(opts.batches).toEqual([])
  opts.runFails = false
  await end($)
  expect(rows(opts.batches, 'usage').length).toBe(4) // nothing lost: 3 classifier samples and the step
  await end($)
  expect(rows(opts.batches, 'usage').length).toBe(4) // and nothing sent twice
})

test('only a sure quick task moves its own turn to Haiku; a follow-up, an unsure class and a floor class stay', { timeoutMs: 20_000 }, async (engine, on) => {
  const $ = engine as any // the test engine fills origin, wait and the other session-set fields
  const models: Array<string> = []
  const haikuClasses = JSON.stringify({ classes: { explore: { model: 'haiku', effort: 'medium' }, mechanical: { model: 'haiku', effort: 'low' } } })
  const opts = { sent: [] as Array<unknown>, models, haiku: 'mechanical 0.95' as string, read: 0, tokens: 5_000, files: { '/home/.claude/routing.json': haikuClasses } } // a chat under way: per-turn moves only
  wire(on, opts) // the stub reads opts.haiku on each call
  await $.session.start({ cwd: '/proj', surface: 'desktop', isInteractive: true })
  const ask = async (text: string) => { await $.prompt.submit({ text }); await step($, 'high') }

  await ask('Swap every variable called foo for bar in the utils module and the tests too')
  await ask('ok, do it') // a follow-up: back to the picked model
  opts.haiku = 'mechanical 0.75'
  await ask('Tidy the imports at the top of the payments module please') // passes 0.7, not sure enough for 0.85
  await ask('please review this PR for bugs and missing edge cases') // critique, a floor: never moved
  opts.haiku = 'explore 0.9'
  await ask('tell me the weather')
  await $.command.run({ command: 'route', args: 'models off' })
  await ask('where is the config loaded from in this repo') // effort only: the model stays
  await $.command.run({ command: 'route', args: 'models on' })
  opts.read = 120_000
  await ask('tell me the weather in Porto') // the chat was small before this step: moved
  await ask('tell me the weather in Lisbon') // now 120K in context: Haiku's long-prompt price would cost more than Opus's cache

  expect(models).toEqual(['haiku', 'claude-opus-5-5', 'claude-opus-5-5', 'claude-opus-5-5', 'haiku', 'claude-opus-5-5', 'haiku', 'claude-opus-5-5'])
})

test('the first prompt picks the chat model only when all 3 samples agree; Undo and a harder task go back', { timeoutMs: 20_000 }, async (engine, on) => {
  const $ = engine as any // the test engine fills origin, wait and the other session-set fields
  const models: Array<string> = []
  wire(on, { sent: [], models, haiku: 'mechanical 0.95' }) // no tokens yet: a new chat
  await $.session.start({ cwd: '/proj', surface: 'desktop', isInteractive: true })
  const ask = async (text: string) => { await $.prompt.submit({ text }); await step($, 'medium') }
  await ask('Swap every variable called foo for bar in the utils module and the tests too')
  await ask('ok, do it') // the chat itself moved: a follow-up stays there
  const band = await mountBoth($, { ...BAND, surface: 'desktop' })
  expect(await band.find({ type: 'Button', label: 'Picked Haiku for this chat · Undo' })).toBeTruthy()
  await band.press({ key: 'router-chat-undo' })
  await ask('ok, and the docs too')
  expect(models).toEqual(['haiku', 'haiku', 'claude-opus-5-5'])
  expect(await band.find({ key: 'router-chat-undo' })).toBeFalsy()
  await band.unmount()
})

// the Switches list's rating buttons with this label (findAll matches by type only)
const thumbs = async (band: any, label: string): Promise<Array<{ props: { key: string } }>> => (await band.findAll({ type: 'Button' })).filter((b: { props: { label?: string } }) => b.props.label === label)

test('Training on: a model pick and its effort log once each, with the prompt (masked, local); 👎 on the pick goes back as Undo, effort routing stays', { timeoutMs: 20_000 }, async (engine, on) => {
  const $ = engine as any
  const models: Array<string> = []
  const efforts: Array<unknown> = []
  const batches: Array<Array<Step>> = []
  const store = new Map<string, unknown>([['features', { labels: true }]])
  wire(on, { sent: efforts, models, batches, store, files: { '/home/.claude/routing.json': ROUTING }, haiku: 'mechanical 0.95' })
  await $.session.start({ cwd: '/proj', surface: 'desktop', isInteractive: true })
  const ask = async (text: string) => { await $.prompt.submit({ text }); await step($, 'high') }
  await ask('Swap every variable called foo for bar in the utils module and the tests too')
  await ask('ok, do it') // the same switches again: no new entries
  const band = await mountBoth($, { ...BAND, surface: 'desktop' })
  await band.press({ key: 'router-tab-switches' })
  expect(await thumbs(band, '👍')).toHaveLength(2) // newest first: the effort, then the pick
  await band.press({ key: (await thumbs(band, '👎'))[1]!.props.key })
  expect(await band.find({ type: 'Text', text: '👎 went back' })).toBeTruthy()
  expect(await thumbs(band, '👎')).toHaveLength(1) // labelled once
  await ask('ok, and the docs too')
  expect(models.at(-1)).toBe('claude-opus-5-5') // back on the chat's model, as Undo
  expect(efforts.at(-1)).toBe('medium') // the class's effort on Opus, not the picker's high: a pick's 👎 pins nothing (review 2026-11-25)
  await band.unmount()
  await $.session.end({ reason: 'other', sessionId: 'sess-1', resume: { sessionId: 'sess-1' } })
  const all = batches.flat()
  const rows = all.filter(x => x.sql.includes('INTO switches')).map(x => x.params ?? [])
  expect(rows.map(r => r.slice(3, 12))).toEqual([
    ['sess-1', 'main', 'pick', 'opus', 'high', 'haiku', 'low', 'mechanical', 'pick'],
    ['sess-1', 'main', 'effort', 'opus', 'high', 'haiku', 'low', 'mechanical', 'class'],
    ['sess-1', 'main', 'effort', 'opus', 'high', 'opus', 'medium', 'mechanical', 'class'], // back on Opus: a new effort switch
  ])
  expect(rows.map(r => r[13])).toEqual(['Swap every variable called foo for bar in the utils module and the tests too', 'Swap every variable called foo for bar in the utils module and the tests too', 'ok, and the docs too']) // the prompt each switch served (owner, 2026-11-26)
  const label = all.find(x => x.sql.startsWith('UPDATE switches'))
  expect(label?.params?.slice(0, 1)).toEqual(['bad'])
  expect(label?.params?.[2]).toBe(rows[0]![0])
})

test('Training: a quick turn on Haiku logs once as quick, its 👎 only notes it; a model named in the prompt is never logged', { timeoutMs: 20_000 }, async (engine, on) => {
  const $ = engine as any
  const batches: Array<Array<Step>> = []
  const store = new Map<string, unknown>([['features', { labels: true }]])
  const opts: Parameters<typeof wire>[1] = { sent: [], models: [], batches, store, tokens: 5_000, files: { '/home/.claude/routing.json': JSON.stringify({ classes: { explore: { model: 'haiku', effort: 'medium' } } }) }, haiku: 'explore 0.9' }
  wire(on, opts)
  await $.session.start({ cwd: '/proj', surface: 'desktop', isInteractive: true })
  await $.prompt.submit({ text: 'tell me the weather' })
  await step($, 'medium')
  await step($, 'medium') // a second step of the same turn: still one row
  expect(opts.models).toEqual(['haiku', 'haiku'])
  await $.prompt.submit({ text: 'use haiku for this: tell me the weather in Porto' })
  await step($, 'medium')
  const band = await mountBoth($, { ...BAND, surface: 'desktop' })
  await band.press({ key: 'router-tab-switches' })
  await band.press({ key: (await thumbs(band, '👎')).at(-1)!.props.key })
  expect(await band.find({ type: 'Text', text: '👎 noted' })).toBeTruthy()
  await band.unmount()
  await $.session.end({ reason: 'other', sessionId: 'sess-1', resume: { sessionId: 'sess-1' } })
  const rows = batches.flat().filter(x => x.sql.includes('INTO switches')).map(x => x.params ?? [])
  expect(rows.filter(r => r[5] !== 'effort').map(r => [r[5], r[6], r[8]])).toEqual([['quick', 'opus', 'haiku']]) // "use haiku" is yours
})

test('Training: 👎 on an effort switch pins the chat back to the effort it had with no router', { timeoutMs: 20_000 }, async (engine, on) => {
  const $ = engine as any
  const sent: Array<unknown> = []
  const batches: Array<Array<Step>> = []
  const store = new Map<string, unknown>([['features', { labels: true }]])
  wire(on, { sent, batches, store, tokens: 5_000, files: { '/home/.claude/routing.json': ROUTING }, haiku: 'mechanical 0.95' })
  await $.session.start({ cwd: '/proj', surface: 'desktop', isInteractive: true })
  await $.command.run({ command: 'route', args: 'models off' }) // effort only
  const ask = async (text: string) => { await $.prompt.submit({ text }); await step($, 'high') }
  await ask('Swap every variable called foo for bar in the utils module and the tests too')
  expect(sent.at(-1)).toBe('medium') // the class lowers the picker's high
  const band = await mountBoth($, { ...BAND, surface: 'desktop' })
  await band.press({ key: 'router-tab-switches' })
  await band.press({ key: (await thumbs(band, '👎'))[0]!.props.key })
  await ask('Rename the helper called bar to baz in the same module and its tests')
  expect(sent.at(-1)).toBe('high')
  await band.unmount()
  await $.session.end({ reason: 'other', sessionId: 'sess-1', resume: { sessionId: 'sess-1' } })
  const rows = batches.flat().filter(x => x.sql.includes('INTO switches')).map(x => x.params ?? [])
  expect(rows.map(r => [r[5], r[7], r[9], r[11]])).toEqual([['effort', 'high', 'medium', 'class']])
})

test('Training: 👎 on an old pick leaves a model you chose since in Settings', { timeoutMs: 20_000 }, async (engine, on) => {
  const $ = engine as any
  const store = new Map<string, unknown>([['features', { labels: true }]])
  const models: Array<string> = []
  wire(on, { sent: [], models, store, haiku: 'mechanical 0.95' })
  await $.session.start({ cwd: '/proj', surface: 'desktop', isInteractive: true })
  await $.prompt.submit({ text: 'Swap every variable called foo for bar in the utils module and the tests too' })
  await step($, 'medium')
  const band = await mountBoth($, { ...BAND, surface: 'desktop' })
  await band.press({ key: 'router-settings' })
  await band.press({ key: 'router-model-sonnet' })
  await band.press({ key: 'router-settings' })
  await band.press({ key: 'router-tab-switches' })
  for (const b of await thumbs(band, '👎')) await band.press({ key: b.props.key })
  await $.prompt.submit({ text: 'ok, do it' })
  await step($, 'medium')
  expect(models.at(-1)).toBe('sonnet')
  await band.unmount()
})

test('Training: claude -p runs (evals, scripts) log nothing', { timeoutMs: 20_000 }, async (engine, on) => {
  const $ = engine as any
  const batches: Array<Array<Step>> = []
  const store = new Map<string, unknown>([['features', { labels: true }]])
  wire(on, { sent: [], batches, store, surfaces: [], files: { '/home/.claude/routing.json': ROUTING }, haiku: 'explore 0.95' })
  on('agent.spawn', (_: unknown, e: { model?: string }) => ({ model: e.model ?? 'inherit', agentId: 'sub1' }))
  await $.session.start({ cwd: '/proj', surface: 'desktop', isInteractive: false })
  await $.agent.spawn({ prompt: 'find where the config is loaded', parentModel: 'claude-opus-5-5', subagentType: 'Explore' }) // routed to Haiku
  await $.session.end({ reason: 'other', sessionId: 'sess-1', resume: { sessionId: 'sess-1' } })
  expect(batches.flat().some(x => x.sql.includes('INTO switches'))).toBe(false)
})

test('Training: an ultrathink turn is yours and logs nothing', { timeoutMs: 20_000 }, async (engine, on) => {
  const $ = engine as any
  const store = new Map<string, unknown>([['features', { labels: true }]])
  const interactive: Array<Array<Step>> = []
  wire(on, { sent: [], batches: interactive, store, tokens: 5_000, files: { '/home/.claude/routing.json': ROUTING }, haiku: 'mechanical 0.95' })
  await $.session.start({ cwd: '/proj', surface: 'desktop', isInteractive: true })
  const band = await mountBoth($, { ...BAND, surface: 'desktop' })
  await band.press({ key: 'router-settings' })
  await band.press({ key: 'router-effort-medium' }) // your pick; ultrathink then runs at the picker's high (review 2026-11-25)
  await band.unmount()
  await $.prompt.submit({ text: 'ultrathink: swap every variable called foo for bar in the utils module and the tests too' })
  await step($, 'high')
  await $.session.end({ reason: 'other', sessionId: 'sess-1', resume: { sessionId: 'sess-1' } })
  expect(interactive.flat().some(x => x.sql.includes('INTO switches'))).toBe(false)
})

test('Training off (the default): no switch rows and no Switches button', { timeoutMs: 20_000 }, async (engine, on) => {
  const $ = engine as any
  const batches: Array<Array<Step>> = []
  wire(on, { sent: [], models: [], batches, files: { '/home/.claude/routing.json': ROUTING }, haiku: 'mechanical 0.95' })
  await $.session.start({ cwd: '/proj', surface: 'desktop', isInteractive: true })
  await $.prompt.submit({ text: 'Swap every variable called foo for bar in the utils module and the tests too' })
  await step($, 'medium')
  const band = await mountBoth($, { ...BAND, surface: 'desktop' })
  expect(await band.find({ key: 'router-switches' })).toBeFalsy()
  await band.unmount()
  await $.session.end({ reason: 'other', sessionId: 'sess-1', resume: { sessionId: 'sess-1' } })
  expect(batches.flat().some(x => x.sql.includes('INTO switches') || x.sql.startsWith('UPDATE switches'))).toBe(false) // the trim still runs
})

test('Training: a turn the router kept logs a stay row with its prompt; your reply labels it (thanks 👍, unhappy 👎); a model you named is no stay (owner, 2026-11-26)', { timeoutMs: 20_000 }, async (engine, on) => {
  const $ = engine as any
  const batches: Array<Array<Step>> = []
  const store = new Map<string, unknown>([['features', { labels: true }]])
  const haiku = (e: { system?: string; prompt?: unknown }) => (e.system?.startsWith('You read one exchange') ? (/that is wrong/.test(JSON.stringify(e)) ? 'unhappy 0.9' : 'same 0.9') : 'default 0.9')
  wire(on, { sent: [], batches, store, haiku, tokens: 5_000, messages: EXCHANGE, files: {} })
  await $.session.start({ cwd: '/proj', surface: 'desktop', isInteractive: true })
  const turn = async (text: string) => { await $.prompt.submit({ text }); await step($, 'medium') }
  await turn('please look over the deploy notes for the staging box')
  await turn('thanks!') // 👍 for the turn before
  await turn('and the onboarding page too')
  await turn('that is wrong, the page still says the old thing') // 👎 for the turn before
  await turn('use opus for this: check the page once more') // your model: not the router's stay
  const band = await mountBoth($, { ...BAND, surface: 'desktop' })
  await band.press({ key: 'router-tab-switches' })
  expect(await thumbs(band, '👍')).toHaveLength(0) // stays are not in the Switches list
  await band.unmount()
  await end($)
  const all = batches.flat()
  const stays = all.filter(x => x.sql.includes('INTO switches')).map(x => x.params ?? []).filter(r => r[5] === 'stay')
  expect(stays.map(r => [r[6], r[7], r[8], r[9], r[13]])).toEqual([
    ['opus', 'medium', 'opus', 'medium', 'please look over the deploy notes for the staging box'],
    ['opus', 'medium', 'opus', 'medium', 'thanks!'],
    ['opus', 'medium', 'opus', 'medium', 'and the onboarding page too'],
    ['opus', 'medium', 'opus', 'medium', 'that is wrong, the page still says the old thing'],
  ])
  const moodsSet = all.filter(x => x.sql.includes("source = 'mood'")).map(x => [x.params?.[0], x.params?.[2]])
  expect(moodsSet).toEqual([['good', stays[0]![0]], ['bad', stays[2]![0]]])
  expect(all.find(x => x.sql.includes("source = 'mood'"))?.sql).toContain('AND source IS NULL') // never over a button label
})

test('Training: a subagent the router moves logs one entry; its 👎 only records the label', { timeoutMs: 20_000 }, async (engine, on) => {
  const $ = engine as any
  const batches: Array<Array<Step>> = []
  const store = new Map<string, unknown>([['features', { labels: true }]])
  wire(on, { sent: [], batches, store, files: { '/home/.claude/routing.json': ROUTING }, haiku: 'explore 0.95' })
  on('agent.spawn', (_: unknown, e: { model?: string }) => ({ model: e.model ?? 'inherit', agentId: 'sub1' }))
  await $.session.start({ cwd: '/proj', surface: 'desktop', isInteractive: true })
  await $.agent.spawn({ prompt: 'Where is the config loaded from? List the files.', subagentType: 'general-purpose', parentModel: 'claude-opus-5-5' })
  const band = await mountBoth($, { ...BAND, surface: 'desktop' })
  await band.press({ key: 'router-tab-switches' })
  await band.press({ key: (await thumbs(band, '👎'))[0]!.props.key })
  expect(await band.find({ type: 'Text', text: '👎 noted' })).toBeTruthy()
  await band.unmount()
  await $.session.end({ reason: 'other', sessionId: 'sess-1', resume: { sessionId: 'sess-1' } })
  const rows = batches.flat().filter(x => x.sql.includes('INTO switches')).map(x => x.params ?? [])
  expect(rows.map(r => [r[4], r[5], r[6], r[13]])).toEqual([['general-purpose', 'agent', 'opus', null]]) // a brief is the model's text: never stored
})

test('Training: 👎 on a model pick over $0.10 of cache says the price first, still goes back', { timeoutMs: 20_000 }, async (engine, on) => {
  const $ = engine as any
  const toasts: Array<string> = []
  const store = new Map<string, unknown>([['features', { labels: true }]])
  const opts: Parameters<typeof wire>[1] = { sent: [], models: [], store, haiku: 'mechanical 0.95' }
  wire(on, opts)
  on('ui.toast', (_: unknown, e: { text: string }) => { toasts.push(e.text); return { value: undefined } })
  await $.session.start({ cwd: '/proj', surface: 'desktop', isInteractive: true })
  await $.prompt.submit({ text: 'Swap every variable called foo for bar in the utils module and the tests too' })
  await step($, 'medium')
  opts.read = 200_000 // the chat has grown: going back to Opus re-reads 200K once
  await $.prompt.submit({ text: 'ok, do it' })
  await step($, 'medium')
  const band = await mountBoth($, { ...BAND, surface: 'desktop' })
  await band.press({ key: 'router-tab-switches' })
  await band.press({ key: (await thumbs(band, '👎')).at(-1)!.props.key })
  await band.unmount()
  expect(toasts.join('\n')).toMatch(/Back to Opus; the next request re-reads this chat once, about \$/)
})

test('first prompt: split samples keep the default; the auto pick steps back for a floor task', { timeoutMs: 20_000 }, async (engine, on) => {
  const $ = engine as any // the test engine fills origin, wait and the other session-set fields
  const models: Array<string> = []
  const answers = ['mechanical 0.95', 'explore 0.9', 'mechanical 0.95']
  wire(on, { sent: [], models, haiku: () => answers.shift() ?? 'mechanical 0.95' })
  await $.session.start({ cwd: '/proj', surface: 'desktop', isInteractive: true })
  const ask = async (text: string) => { await $.prompt.submit({ text }); await step($, 'medium') }
  await ask('Tidy the imports at the top of the payments module please') // samples disagree: the chat keeps Opus
  expect(models).toEqual(['claude-opus-5-5'])
})

test('first prompt: three agreeing samples that are not sure keep the default', { timeoutMs: 20_000 }, async (engine, on) => {
  const $ = engine as any // the test engine fills origin, wait and the other session-set fields
  const models: Array<string> = []
  wire(on, { sent: [], models, haiku: 'mechanical 0.8' })
  await $.session.start({ cwd: '/proj', surface: 'desktop', isInteractive: true })
  await $.prompt.submit({ text: 'Tidy the imports at the top of the payments module please' })
  await step($, 'medium')
  expect(models).toEqual(['claude-opus-5-5'])
})

test('a new chat whose first task is easy runs on Haiku until a floor task arrives', { timeoutMs: 20_000 }, async (engine, on) => {
  const $ = engine as any // the test engine fills origin, wait and the other session-set fields
  const models: Array<string> = []
  wire(on, { sent: [], models, haiku: 'mechanical 0.95' })
  await $.session.start({ cwd: '/proj', surface: 'desktop', isInteractive: true })
  const ask = async (text: string) => { await $.prompt.submit({ text }); await step($, 'medium') }
  await ask('Tidy the imports at the top of the payments module please')
  await ask('please review this PR for bugs and missing edge cases') // critique, a floor: back to the default
  await ask('ok, go on')
  expect(models).toEqual(['haiku', 'claude-opus-5-5', 'claude-opus-5-5'])
})

test('the widget is a glance of two rows and the bars; expanded it is the Stats card', { timeoutMs: 20_000 }, async (engine, on) => {
  const $ = engine as any // the test engine fills origin, wait and the other session-set fields
  wire(on, { sent: [], haiku: 'mechanical 0.95', tokens: 5_000 }) // a chat under way: one turn moved, not the chat
  await $.session.start({ cwd: '/proj', surface: 'desktop', isInteractive: true })
  await $.prompt.submit({ text: 'Swap every variable called foo for bar in the utils module and the tests too' })
  await step($, 'high')

  const widget = await $.ui.mount({ ...PANE, props: { ...PANE.props, placement: 'widget', anchoredEdges: [] }, surface: 'desktop' })
  expect((await widget.findAll({ type: 'Text' })).map((x: { text: string }) => x.text)).toEqual(['Routing', 'Haiku low (auto)', 'Saved this chat', '$0.00 · 97%'])
  await widget.unmount()

  const dock = await $.ui.mount({ ...PANE, surface: 'desktop' })
  const card = await dock.find({ type: 'Svg' })
  expect(card?.props.alt).toMatch(/Spent this chat \$[0-9.]+, cache hit not known yet/) // the stub steps read nothing from cache: no "0%"
  expect(card?.props.source).toContain('1 turn, 0 agents re-routed')
  expect(card?.props.source).toContain('class="m-haiku-0"') // the model band: this turn ran on Haiku at low effort
  await dock.unmount()
})

test('cache sheet and reasons: what losing the cache costs, and where saved and extra money went', () => {
  const sh = cacheSheet('claude-opus-5-5', 100_000)
  expect(sh.switches.map(x => [x.model, Math.round(x.usd * 100)])).toEqual([['haiku', 2], ['sonnet', 40], ['fable', 160]])
  expect(Math.round(sh.reset * 100)).toBe(80) // Opus writes 100K again at $8/M
  expect(Math.round(sh.compact * 100)).toBe(60) // reads 100K ($0.02), writes a 3K summary out ($0.06) and 65K back ($0.52)
  expect(Math.round(cacheSheet('opus', 30_000).compact * 1000)).toBe(306) // a small cache is written back whole
  // a keep-awake nudge: reads 100K ($0.02), a word out, and writes its own 150 tokens ($0.0012)
  expect(Math.round(sh.ping * 10000)).toBe(216)
  let by = addWhy(undefined, 'agents', 2, 0)
  by = addWhy(by, 'effort', 0, 0.1)
  by = addWhy(by, 'router', 0, 0.004) // under half a cent: not worth a word
  expect(whyWords(by)).toEqual({ value: 'Subagents', sub: 'saved $2.00 · +$0.10 effort' })
  expect(whyWords(addWhy(by, 'agents', -2, 1))).toEqual({ value: 'Nothing saved', sub: '+$1.00 subagents' }) // a take-back
  expect(whyWords(undefined).value).toBe('Nothing moved yet')
})

test('the band says the cache in the longest words that fit, and "Cache expired" fits at every width (owner ask 2026-11-26)', { timeoutMs: 20_000 }, async (engine, on) => {
  const $ = engine as any
  wire(on, { sent: [], haiku: 'engineering 0.95', tokens: 100_000, read: 100_000, ownClock: true })
  const clock = mock.clock(on, { now: 1_000 })
  await $.session.start({ cwd: '/proj', surface: 'desktop', isInteractive: true })
  await $.prompt.submit({ text: 'set up the release pipeline for the app' })
  await step($, 'medium')
  const at = async (cols: number) => {
    const band = await $.ui.mount({ ...BAND_SITE, surface: 'terminal', props: { ...BAND_SITE.props, bodyColumns: cols } })
    const b = await band.find({ key: 'router-cache' })
    const txt = (n: any): string => (typeof n === 'string' ? n : (n?.children ?? []).map(txt).join(''))
    const label = String(b?.props.label ?? txt(b))
    const hit = Boolean(await band.find({ type: 'Text', text: /^hit [\d.]+%$/ }))
    await band.unmount()
    return { label, hit }
  }
  const warm = await Promise.all([140, 100, 72, 40].map(at))
  expect(warm.map(w => w.label)).toEqual(['Cache 100K · 60 min left', 'Cache', 'Cache', 'Cache'])
  expect([warm[0]!.hit, warm[3]!.hit]).toEqual([true, false]) // the hit only where room is left over
  // the row never runs past one line from 72 cells, on either surface, with every part on (owner case 2026-11-27)
  const panel = await $.ui.mount({ ...PANEL, surface: 'terminal' })
  await panel.press({ key: 'router-tab-settings' })
  await panel.press({ key: 'router-f-labels-on' })
  await panel.unmount()
  for (const surface of ['terminal', 'desktop'])
    for (let cols = 72; cols <= 160; cols += 4) {
      const band = await $.ui.mount({ ...BAND_SITE, surface, props: { ...BAND_SITE.props, bodyColumns: cols } })
      const row = await band.find({ key: 'router-row' })
      expect([surface, cols, oneRowOverflow(row, cols, surface)]).toEqual([surface, cols, 0])
      await band.unmount()
    }
  await clock.advance(61 * 60_000)
  for (const cols of [140, 72, 40]) expect((await at(cols)).label).toContain('expired') // the warning always fits
  expect((await at(40)).label).toContain('Cache expired')
})

test('after a first reply, which only writes the cache, the band shows no "hit 0%" and Stats says the hit is not known yet (owner case 2026-11-27)', { timeoutMs: 20_000 }, async (engine, on) => {
  const $ = engine as any
  wire(on, { sent: [], haiku: 'engineering 0.95', tokens: 54_000, read: 0, write: 54_000 })
  await $.session.start({ cwd: '/proj', surface: 'terminal', isInteractive: true })
  await $.prompt.submit({ text: 'set up the release pipeline for the app' })
  await step($, 'medium')
  const band = await mountBoth($, { ...BAND, surface: 'desktop', props: { ...BAND.props, bodyColumns: 160 } })
  expect(await band.find({ type: 'Text', text: /^hit / })).toBeFalsy()
  await band.press({ key: 'router-stats' })
  expect((await band.find({ type: 'Svg' }))?.props.alt).toContain('cache hit not known yet')
})

test('with a real cache the widget and the Stats card show its size, what losing it costs and what each switch costs', { timeoutMs: 20_000 }, async (engine, on) => {
  const $ = engine as any
  wire(on, { sent: [], haiku: 'engineering 0.95', tokens: 100_000, read: 100_000 })
  await $.session.start({ cwd: '/proj', surface: 'desktop', isInteractive: true })
  await $.prompt.submit({ text: 'set up the release pipeline for the app' })
  await step($, 'medium')
  const widget = await $.ui.mount({ ...PANE, props: { ...PANE.props, placement: 'widget', anchoredEdges: [] }, surface: 'desktop' })
  const texts = (await widget.findAll({ type: 'Text' })).map((x: { text: string }) => x.text)
  expect(texts).toContain('Cache')
  expect(texts).toContain('100K · losing it $0.80')
  expect(texts).toContain('Haiku $0.10, Sonnet $0.40, Fable $1.60') // just over 100K: Haiku's long-prompt price, x5
  await widget.unmount()
  const band = await mountBoth($, { ...BAND, surface: 'desktop' })
  await band.press({ key: 'router-stats' })
  const card = await band.find({ type: 'Svg' })
  expect(card?.props.alt).toContain('Cache 100K tokens, warm 60 min · rebuild $0.80')
  expect([cacheClock(0, 5), cacheClock(1_000, 1_000 + 20 * 60_000), cacheClock(1_000, 1_000 + 61 * 60_000), minutesLeft(1_000, 1_000 + 20 * 60_000, 50)]).toEqual(['', 'warm 40 min', 'expired', 30])
  expect(card?.props.alt).toMatch(/Where it went .*\+\$[0-9.]+ effort/) // engineering raised Opus to high
  // the Cache tab: size, the hour's clock, and what each move costs, a row each (owner case 2026-11-26)
  await band.press({ key: 'router-cache' })
  const sheet = (await band.panel.findAll({ type: 'Text' })).map((x: { text: string }) => x.text)
  for (const t of ['Cache: 100K of 200K', 'Lose the cache', '$0.80', 'Switch to Haiku', '$0.10', 'Switch to Sonnet', '$0.40', 'Switch to Fable', '$1.60', 'Compact now', 'about $0.60', 'Keep it warm', 'about $0.02']) expect(sheet).toContain(t)
  expect(await band.panel.find({ type: 'Text', text: 'Warm for 60 min more' })).toBeTruthy() // the hour left, as a bar
  expect((await band.band.find({ key: 'router-cache' }))?.props.label).toBe('Cache 100K · 60 min left') // the cache is the Cache button itself, its words a tabular Text inside; a wide band has room for its longest words
  // compact and proportional (owner ask 2026-11-26): a heading opens each block, blank lines only between blocks; the
  // note sits beside its price when there is room and under it when narrow
  type N = { type: string; props?: Record<string, unknown>; children?: Array<N | string> }
  const find = (n: N | string, key: string): N | undefined => typeof n === 'string' ? undefined : n.props?.key === key ? n : (n.children ?? []).map(c => find(c, key)).find(Boolean)
  const tree = await band.panel.drawn() as N
  const firstKeys = [0, 1, 2].map(i => { const b = find(tree, `router-block-${i}`); const c = b?.children?.[0]; return typeof c === 'object' ? c.props?.key : undefined })
  expect(firstKeys).toEqual(['router-cache-h', 'router-cost-h', 'router-awake-h'])
  expect(find(tree, 'router-block-1')?.props?.gap).toBe(1) // the desktop: a little air between rows
  expect(find(tree, 'router-cost-lose')?.props?.flexDirection).toBe('row')
  const narrow = await $.ui.mount({ ...PANEL, surface: 'terminal', props: { ...PANEL.props, bodyColumns: 50 } })
  const small = await narrow.drawn() as N
  expect(find(small, 'router-cost-lose')?.props?.flexDirection).toBe('column')
  expect(find(small, 'router-block-1')?.props?.gap).toBeUndefined() // a terminal: rows packed
  await narrow.unmount()
  await band.unmount()
})

test('Settings switches the saving features off and on; the choice is kept for later sessions', { timeoutMs: 20_000 }, async (engine, on) => {
  const $ = engine as any
  const store = new Map<string, unknown>()
  const files: Record<string, string> = { '/home/.claude/routing.json': ROUTING }
  const spawned: Array<string | undefined> = []
  wire(on, { sent: [], files, store, tokens: 5_000, haiku: (e: any) => (e.system === pasteSystem ? 'Request: x\nAnalysis: y' : 'engineering 0.95') })
  on('agent.spawn', (_: unknown, e: { model?: string }) => { spawned.push(e.model); return { model: e.model ?? 'inherit', agentId: 'sub1' } })
  on('fs.stat', () => ({ value: { kind: 'file', size: 4_000, mtimeMs: 0, isLink: false } }))
  on('ui.toast', () => ({ value: undefined }))
  await $.session.start({ cwd: '/proj', surface: 'desktop', isInteractive: true })
  const band = await mountBoth($, { ...BAND, surface: 'desktop' })
  await band.press({ key: 'router-settings' })
  await band.press({ key: 'router-f-pastes-off' })
  await band.press({ key: 'router-f-sizing-off' })
  const big = `Find the error\n${'step ok\n'.repeat(6_000)}`
  expect((await $.prompt.submit({ text: big, origin: { kind: 'composer' }, wait: false })).text).toBe(big)
  await $.agent.spawn({ prompt: 'Find the timeouts in logs/a.log', subagentType: 'router:document-reader', parentModel: 'claude-opus-5-5' })
  expect(spawned).toEqual([undefined]) // the agent's own model, no sizing
  expect(store.get('features')).toEqual({ autoSwitch: true, sizing: false, pastes: false, awake: true, labels: false, fable: true })
  await band.press({ key: 'router-f-pastes-on' })
  expect((await $.prompt.submit({ text: big, origin: { kind: 'composer' }, wait: false })).text).not.toBe(big)
  await band.unmount()
})

test('after the cache lapsed: resuming re-reads the whole chat; compacting first costs the kept part and a summary, and pays back per step', () => {
  const c = (x: number) => Math.round(x * 1000) // tenths of a cent
  // Opus: 1-hour write $8/M, read $0.20/M, output $20/M. 200K resumed = $1.60; compacting first writes a 3K summary
  // ($0.06) and 65K back ($0.52); each later step reads 135K less = $0.027, so it pays back in 22 steps
  const m = coldMath('opus', 200_000)
  expect([c(m.resume), c(m.extra), c(m.perStep), m.payback, m.pays]).toEqual([1600, 580, 27, 22, true])
  expect(coldMath('opus', 120_000).pays).toBe(false) // 55K less a step pays back only after 53 steps
  expect(coldMath('opus', 60_000).pays).toBe(false) // already smaller than a compacted chat
})

test('keep-awake decides: nudge before the hour, compact when the window ends, offer once the cache lapsed or when off or small', () => {
  const m = 60_000
  const at = { on: true, lastStep: 0, since: 0, hours: 2, cache: 200_000 }
  expect(awakeNext({ ...at, now: 50 * m })).toBe('ping') // 50 + 50 minutes still inside 2 hours
  expect(awakeNext({ ...at, now: 100 * m, lastStep: 50 * m })).toBe('compact') // the next nudge would land past 2 hours
  expect(awakeNext({ ...at, now: 70 * m, lastStep: 0 })).toBe('cold') // the timer ran late (the machine slept): the cache is gone
  expect(awakeNext({ ...at, now: 50 * m, on: false })).toBe('cold')
  expect(awakeNext({ ...at, now: 50 * m, cache: 15_000 })).toBe('cold') // a rebuild costs cents
})

// Someone who comes back within the afternoon and leaves chats overnight (local time)
function habits(days = 22): { gaps: Array<Gap>; now: number } {
  const at = (d: number, h: number, min = 0) => new Date(2026, 9, 1 + d, h, min).getTime()
  const gaps: Array<Gap> = []
  for (let d = 0; d < days; d++) {
    gaps.push({ s: `day${d}`, start: at(d, 13), end: at(d, 15, 10) }) // back after about 2 hours
    gaps.push({ s: `night${d}`, start: at(d, 0, 30), end: d % 4 ? null : at(d, 12, 40) }) // 1 in 4 picked up after noon; the rest left for a new chat
  }
  gaps.push({ s: 'left', start: at(days, 23), end: null }) // still open
  return { gaps, now: at(days + 1, 12) }
}

test('keep awake learns when people come back: an afternoon nudge pays, a 1 a.m. one does not (owner case 2026-11-25)', () => {
  const { gaps, now } = habits()
  const curve = returnCurve(gaps, now)!
  const day = new Date(now), at = (h: number) => new Date(day.getFullYear(), day.getMonth(), day.getDate(), h, 0).getTime()
  expect(curve[15]! > curve[3]! * 5).toBe(true)
  expect(curve[15]! > curve[14]! * 5).toBe(true) // a 15:10 return counts in the 15:00 hour, not the hour its 50-minute chunk began (review 2026-11-25)
  expect(Math.round(writeOverRead('claude-opus-5-5'))).toBe(40)
  expect(nudgePays(curve, at(14), 14, 40)).toBe(true)
  expect(nudgePays(curve, at(1) + 15 * 60_000, 14, 40)).toBe(false) // a night of nudges for a 1-in-4 chance at noon costs more than the rebuild
  expect(nudgePays(curve, at(14), 0, 40)).toBe(false) // no nudges left in the window
  expect(nudgePays(curve, at(1) + 15 * 60_000, 28, 80)).toBe(true) // on Fable, with a 24-hour window, the night pays: a rebuild is twice as dear
  expect(backAtAll(curve.map(() => 0), at(1))).toBe(0)
  expect(backAtAll(curve.map(() => 0.5), at(1)) > 0.99).toBe(true)
  expect(returnCurve(habits(9).gaps, now)).toBe(null) // under 20 closed gaps: the fixed window stays
})

test('keep awake: a finished chat gets no nudge; its idle gap is kept, a notification does not close it, your own message does (owner case 2026-11-25)', { timeoutMs: 20_000 }, async (engine, on) => {
  const $ = engine as any
  const store = new Map<string, unknown>()
  const nudges: Array<{ text: string }> = []
  const messages = [{ role: 'user', text: 'great, thanks, that is all for today', toolUses: [] }, { role: 'assistant', text: 'Done: pushed and released. Nothing left to do.', toolUses: [] }]
  wire(on, { sent: [], nudges, store, messages, haiku: 'done 0.95', files: {}, read: 200_000, write: 0, ownClock: true })
  const clock = mock.clock(on, { now: 1_000 })
  await $.session.start({ cwd: '/proj', surface: 'desktop', isInteractive: true })
  await step($, 'medium')
  await clock.advance(3_000_000)
  expect(nudges.length).toBe(0) // Haiku read it as finished: nothing to keep warm
  const gaps = () => store.get('gaps') as Array<Gap>
  expect(gaps()).toEqual([{ s: 'sess-1', start: 1_000, end: null }])
  await $.prompt.submit({ text: '<task-notification>done</task-notification>', isMeta: true, wait: false })
  await step($, 'medium')
  expect(gaps()[0]!.end).toBe(null) // a notification is not the person coming back
  await clock.advance(600_000)
  await $.prompt.submit({ text: 'one more thing', origin: { kind: 'composer' }, wait: false })
  await step($, 'medium')
  expect(gaps()).toEqual([{ s: 'sess-1', start: 1_000, end: 3_601_000 }])
})

test('keep awake after a restart or a plugin reload: a warm chat nudges on time and shows Stop nudges at once, with no step since (owner case 2026-11-29)', { timeoutMs: 20_000 }, async (engine, on) => {
  const $ = engine as any
  const now = 10_000_000
  const store = new Map<string, unknown>([['gaps', []], ['chat:sess-1', { last: { at: now - 30 * 60_000, since: now - 30 * 60_000, ctx: 200_000, model: 'opus' } }]])
  const nudges: Array<{ text: string }> = []
  wire(on, { sent: [], nudges, store, files: {}, read: 200_000, write: 0, ownClock: true })
  const clock = mock.clock(on, { now })
  await $.session.start({ cwd: '/proj', surface: 'desktop', isInteractive: true })
  const band = await $.ui.mount({ ...BAND, surface: 'desktop', props: { ...BAND.props, bodyColumns: 180 } })
  expect((await band.find({ key: 'router-awake' }))?.props.label).toBe('Stop nudges')
  expect((await band.find({ key: 'router-cache' }))?.props.label).toMatch(/· 30 min left$/) // the countdown from the real last step
  await clock.advance(19 * 60_000)
  expect(nudges.length).toBe(0)
  await clock.advance(60_000) // 50 minutes after the last step before the restart
  expect(nudges.length).toBe(1)
  await band.unmount()
})

test('keep awake after a restart past the hour: no nudge (the cache is gone), the compact-first offer instead (owner case 2026-11-29)', { timeoutMs: 20_000 }, async (engine, on) => {
  const $ = engine as any
  const now = 10_000_000
  const store = new Map<string, unknown>([['gaps', []], ['chat:sess-1', { last: { at: now - 2 * 3_600_000, since: now - 2 * 3_600_000, ctx: 200_000, model: 'opus' } }]])
  const nudges: Array<{ text: string }> = []
  wire(on, { sent: [], nudges, store, files: {}, read: 200_000, write: 0, ownClock: true })
  const clock = mock.clock(on, { now })
  await $.session.start({ cwd: '/proj', surface: 'desktop', isInteractive: true })
  const band = await $.ui.mount({ ...BAND, surface: 'desktop', props: { ...BAND.props, bodyColumns: 140 } })
  await clock.advance(1_000)
  expect(await band.find({ type: 'Text', text: /^Cache expired: your next message re-reads 200K/ })).toBeTruthy()
  await clock.advance(3_600_000)
  expect(nudges.length).toBe(0)
  await band.unmount()
})

test('each main turn end keeps the last step for a restart; a subagent turn does not (owner case 2026-11-29)', { timeoutMs: 20_000 }, async (engine, on) => {
  const $ = engine as any
  const store = new Map<string, unknown>()
  wire(on, { sent: [], nudges: [], store, files: {}, read: 200_000, write: 0, ownClock: true })
  on('turn.complete', () => ({ text: '' }))
  mock.clock(on, { now: 5_000 })
  await $.session.start({ cwd: '/proj', surface: 'desktop', isInteractive: true })
  await step($, 'medium')
  await $.turn.complete({ turnId: 'u', agentId: 'a1', answer: '', durationMs: 1, isAborted: false, reason: 'answer' })
  expect((store.get('chat:sess-1') as { last?: unknown } | undefined)?.last).toBe(undefined)
  await $.turn.complete({ turnId: 'u', answer: '', durationMs: 1, isAborted: false, reason: 'answer' })
  expect((store.get('chat:sess-1') as { last: unknown }).last).toEqual({ at: 5_000, since: 5_000, ctx: 200_010, model: 'opus' }) // 10 fresh input tokens on top of the cache
})

test('keep awake after a restart in the desktop app: the chat is picked up once the app attaches, not before (review 2026-11-29)', { timeoutMs: 20_000 }, async (engine, on) => {
  const $ = engine as any
  const now = 10_000_000
  const store = new Map<string, unknown>([['gaps', []], ['chat:sess-1', { last: { at: now - 30 * 60_000, since: now - 30 * 60_000, ctx: 200_000, model: 'opus' } }]])
  const nudges: Array<{ text: string }> = []
  const surfaces: Array<string> = []
  wire(on, { sent: [], nudges, store, files: {}, read: 200_000, write: 0, ownClock: true, surfaces })
  on('session.attach', (_: unknown, e: { clientId: string }) => ({ clientId: e.clientId }))
  const clock = mock.clock(on, { now })
  await $.session.start({ cwd: '/proj', surface: null, isInteractive: false })
  surfaces.push('desktop')
  await $.session.attach({ surface: 'desktop', clientId: 'app-1' })
  await clock.advance(20 * 60_000)
  expect(nudges.length).toBe(1)
})

test('claude -p keeps no last step, and a compaction forgets it, so a restart never offers to compact a compacted chat (review 2026-11-29)', { timeoutMs: 20_000 }, async (engine, on) => {
  const $ = engine as any
  const store = new Map<string, unknown>()
  wire(on, { sent: [], store, surfaces: [], files: {}, read: 200_000, write: 0, ownClock: true })
  on('turn.complete', () => ({ text: '' }))
  mock.clock(on, { now: 5_000 })
  await $.session.start({ cwd: '/proj', surface: null, isInteractive: false })
  await step($, 'medium')
  await $.turn.complete({ turnId: 'u', answer: '', durationMs: 1, isAborted: false, reason: 'answer' })
  expect(store.get('chat:sess-1')).toBe(undefined) // no surface ever: nothing written
})

test('another app attaching to a live chat does not rewind keep awake to an older kept step (review 2026-11-29)', { timeoutMs: 20_000 }, async (engine, on) => {
  const $ = engine as any
  const store = new Map<string, unknown>([['gaps', []]])
  const nudges: Array<{ text: string }> = []
  wire(on, { sent: [], nudges, store, files: {}, read: 200_000, write: 0, ownClock: true })
  on('turn.complete', () => ({ text: '' }))
  on('session.attach', (_: unknown, e: { clientId: string }) => ({ clientId: e.clientId }))
  const clock = mock.clock(on, { now: 1_000 })
  await $.session.start({ cwd: '/proj', surface: 'desktop', isInteractive: true })
  await step($, 'medium')
  await $.turn.complete({ turnId: 'u', answer: '', durationMs: 1, isAborted: false, reason: 'answer' }) // kept: the step at 1 s
  await clock.advance(40 * 60_000)
  await step($, 'medium') // a later step
  await $.session.attach({ surface: 'mobile', clientId: 'phone' })
  await clock.advance(15 * 60_000) // 55 min after the kept step, 15 after the live one
  expect(nudges.length).toBe(0)
  await clock.advance(36 * 60_000)
  expect(nudges.length).toBe(1) // 50 min after the live step
})

test('a compaction forgets the kept last step (review 2026-11-29)', { timeoutMs: 20_000 }, async (engine, on) => {
  const $ = engine as any
  const store = new Map<string, unknown>()
  wire(on, { sent: [], store, files: {}, read: 200_000, write: 0, ownClock: true })
  on('turn.complete', () => ({ text: '' }))
  on('session.compact', () => ({ messages: [{ role: 'user', text: 'summary', toolUses: [] }] }))
  mock.clock(on, { now: 5_000 })
  await $.session.start({ cwd: '/proj', surface: 'desktop', isInteractive: true })
  await step($, 'medium')
  await $.turn.complete({ turnId: 'u', answer: '', durationMs: 1, isAborted: false, reason: 'answer' })
  expect((store.get('chat:sess-1') as { last?: unknown }).last).toBeTruthy()
  await $.session.compact({ trigger: 'manual', messages: [{ role: 'user', text: 'summary', toolUses: [] }] })
  expect((store.get('chat:sess-1') as { last?: unknown }).last).toBe(undefined)
})

test('keep awake says why no nudge came: on return the band reports it, and the expired-cache offer names it (owner ask 2026-11-29)', { timeoutMs: 20_000 }, async (engine, on) => {
  const $ = engine as any
  const nudges: Array<{ text: string }> = []
  const messages = [{ role: 'user', text: 'great, thanks, that is all for today', toolUses: [] }, { role: 'assistant', text: 'Done: pushed and released. Nothing left to do.', toolUses: [] }]
  wire(on, { sent: [], nudges, store: new Map(), messages, haiku: 'done 0.95', files: {}, read: 200_000, write: 0, ownClock: true })
  const clock = mock.clock(on, { now: 1_000 })
  await $.session.start({ cwd: '/proj', surface: 'desktop', isInteractive: true })
  const band = await $.ui.mount({ ...BAND, surface: 'desktop', props: { ...BAND.props, bodyColumns: 140 } })
  await step($, 'medium')
  await clock.advance(3_000_000)
  expect(nudges.length).toBe(0)
  expect(await band.find({ type: 'Text', text: 'While away: no nudges: the work looked finished.' })).toBeTruthy()
  await clock.advance(700_000) // the hour is up: the offer takes the row and keeps the reason
  expect(await band.find({ type: 'Text', text: /^Keep awake stopped \(work looked done\)\. Cache expired: re-reading 200K costs \$[\d.]+; compacting first adds \$[\d.]+\.$/ })).toBeTruthy()
  await band.unmount()
})

test('keep awake that sent no nudge still says why once you are back within the hour; your next message clears it (owner ask 2026-11-29)', { timeoutMs: 20_000 }, async (engine, on) => {
  const $ = engine as any
  const messages = [{ role: 'user', text: 'great, thanks, that is all for today', toolUses: [] }, { role: 'assistant', text: 'Done: pushed and released. Nothing left to do.', toolUses: [] }]
  wire(on, { sent: [], nudges: [], store: new Map(), messages, haiku: 'done 0.95', files: {}, read: 200_000, write: 0, ownClock: true })
  const clock = mock.clock(on, { now: 1_000 })
  await $.session.start({ cwd: '/proj', surface: 'desktop', isInteractive: true })
  const band = await $.ui.mount({ ...BAND, surface: 'desktop', props: { ...BAND.props, bodyColumns: 140 } })
  await step($, 'medium')
  await clock.advance(3_100_000)
  await $.prompt.submit({ text: 'one more thing', origin: { kind: 'composer' }, wait: false })
  await step($, 'medium')
  expect(await band.find({ type: 'Text', text: 'While away: no nudges: the work looked finished.' })).toBeTruthy()
  await $.prompt.submit({ text: 'and another', origin: { kind: 'composer' }, wait: false })
  expect(await band.find({ type: 'Text', text: /^While away/ })).toBeFalsy()
  await band.unmount()
})

test('Stop nudges stays on a desktop band of 110 cells with the effort arrows; Stop router gives way first (owner 2026-11-29)', { timeoutMs: 20_000 }, async (engine, on) => {
  const $ = engine as any
  wire(on, { sent: [], nudges: [], store: new Map([['gaps', []]]), haiku: 'critique 0.95', files: {}, read: 200_000, write: 0, ownClock: true })
  mock.clock(on, { now: 1_000 })
  await $.session.start({ cwd: '/proj', surface: 'desktop', isInteractive: true })
  await $.prompt.submit({ text: 'please review this PR for bugs and missing edge cases' })
  await step($, 'medium')
  const band = await $.ui.mount({ ...BAND, surface: 'desktop', props: { ...BAND.props, bodyColumns: 110 } })
  expect(await band.find({ key: 'router-arrow-up' })).toBeTruthy()
  expect(await band.find({ key: 'router-awake' })).toBeTruthy()
  expect(await band.find({ key: 'router-power' })).toBeFalsy()
  await band.unmount()
  const wide = await $.ui.mount({ ...BAND, surface: 'desktop', props: { ...BAND.props, bodyColumns: 150 } })
  expect(await wide.find({ key: 'router-power' })).toBeTruthy()
  await wide.unmount()
})

test('keep awake stops when, by past gaps, a return is too unlikely to pay; "Stop for this chat" stops it too', { timeoutMs: 20_000 }, async (engine, on) => {
  const $ = engine as any
  const nudges: Array<{ text: string }> = []
  // people who left chats idle came back only after about 40 hours: nudging through the window cannot pay
  const store = new Map<string, unknown>([['gaps', Array.from({ length: 25 }, (_, i) => ({ s: `old${i}`, start: i * 86_400_000, end: i * 86_400_000 + 40 * 3_600_000 }))]])
  wire(on, { sent: [], nudges, store, files: {}, read: 200_000, write: 0, ownClock: true })
  const clock = mock.clock(on, { now: 40 * 86_400_000 })
  await $.session.start({ cwd: '/proj', surface: 'desktop', isInteractive: true })
  await step($, 'medium')
  await clock.advance(3_000_000)
  expect(nudges.length).toBe(0)
  // with no history the fixed window nudges; the away report's button turns it off for this chat
  store.set('gaps', [])
  await $.prompt.submit({ text: 'back again', origin: { kind: 'composer' }, wait: false })
  await step($, 'medium')
  await clock.advance(3_000_000)
  expect(nudges.length).toBe(1)
  await step($, 'medium') // the nudge's turn
  const band = await mountBoth($, { ...BAND, surface: 'desktop' })
  await band.press({ key: 'router-away-stop' })
  await clock.advance(3_000_000)
  expect(nudges.length).toBe(1)
  await band.unmount()
})

test('keep-awake turned off in another copy of the plugin stops the nudges here too (owner case 2026-11-28)', { timeoutMs: 20_000 }, async (engine, on) => {
  const $ = engine as any
  const nudges: Array<{ text: string }> = []
  const store = new Map<string, unknown>([['gaps', []]])
  wire(on, { sent: [], nudges, store, files: {}, read: 200_000, write: 0, ownClock: true })
  const clock = mock.clock(on, { now: 1_000 })
  await $.session.start({ cwd: '/proj', surface: 'desktop', isInteractive: true })
  await step($, 'medium')
  // the plugin was reloaded (an update): the new copy saved "off" for this chat; this copy's own switch still says on
  store.set('chat:sess-1', { awake: false })
  await clock.advance(3_000_000)
  expect(nudges.length).toBe(0) // the timer reads the saved setting
  // a nudge the old copy already sent is dropped before it reaches the model
  await $.prompt.submit({ text: AWAKE_TEXT, origin: { kind: 'plugin' }, wait: false })
  expect(nudges.length).toBe(0)
  // switched off everywhere in Settings (saved), with nothing chosen for this chat: no nudge goes through
  store.set('chat:sess-1', {})
  store.set('features', { autoSwitch: true, sizing: true, pastes: true, awake: false, labels: false })
  await $.prompt.submit({ text: AWAKE_TEXT, origin: { kind: 'plugin' }, wait: false })
  expect(nudges.length).toBe(0)
  store.set('features', { autoSwitch: true, sizing: true, pastes: true, awake: true, labels: false })
  await $.prompt.submit({ text: AWAKE_TEXT, origin: { kind: 'plugin' }, wait: false })
  expect(nudges.length).toBe(1) // on in both places: the nudge goes through
})

test('keep-awake: any off wins, and one switched off while the stop check runs sends nothing (owner case 2026-11-28)', { timeoutMs: 20_000 }, async (engine, on) => {
  const $ = engine as any
  const nudges: Array<{ text: string }> = []
  const store = new Map<string, unknown>([['gaps', []]])
  const messages = [{ role: 'user', text: 'run the long job', toolUses: [] }, { role: 'assistant', text: 'Started; it runs for a while.', toolUses: [] }]
  // the stop check is the last await before a nudge: the person switches keep-awake off for the chat meanwhile
  const haiku = (e: { system?: string }) => { if (e.system?.startsWith('You read the end of a conversation')) store.set('chat:sess-1', { awake: false }); return 'open 0.9' }
  wire(on, { sent: [], nudges, store, messages, haiku, files: {}, read: 200_000, write: 0, ownClock: true })
  on('ui.toast', () => ({ value: undefined }))
  const clock = mock.clock(on, { now: 1_000 })
  await $.session.start({ cwd: '/proj', surface: 'desktop', isInteractive: true })
  await step($, 'medium')
  await clock.advance(3_000_000)
  expect(nudges.length).toBe(0)
  // off in this copy, while the store still says on (its save not landed): off wins
  store.set('chat:sess-1', { awake: true })
  const band = await $.ui.mount({ ...BAND, surface: 'desktop', props: { ...BAND.props, bodyColumns: 140 } })
  await band.press({ key: 'router-awake' }) // Stop nudges: this copy's switch off (and saved off)
  store.set('chat:sess-1', { awake: true }) // as if the save were still under way
  await $.prompt.submit({ text: AWAKE_TEXT, origin: { kind: 'plugin' }, wait: false })
  expect(nudges.length).toBe(0)
  await band.unmount()
})

test('the band turns keep-awake off and on for this chat in one press (owner ask 2026-11-27)', { timeoutMs: 20_000 }, async (engine, on) => {
  const $ = engine as any
  const nudges: Array<{ text: string }> = []
  wire(on, { sent: [], nudges, store: new Map([['gaps', []]]), files: {}, read: 200_000, write: 0, ownClock: true })
  const clock = mock.clock(on, { now: 1_000 })
  await $.session.start({ cwd: '/proj', surface: 'desktop', isInteractive: true })
  await step($, 'medium')
  const band = await $.ui.mount({ ...BAND, surface: 'desktop', props: { ...BAND.props, bodyColumns: 140 } })
  expect((await band.find({ key: 'router-awake' }))?.props.label).toBe('Stop nudges')
  await band.press({ key: 'router-awake' })
  expect((await band.find({ key: 'router-awake' }))?.props.label).toBe('Keep awake')
  await clock.advance(3_000_000)
  expect(nudges.length).toBe(0) // off for this chat: no nudge at 50 minutes
  await band.press({ key: 'router-awake' })
  expect((await band.find({ key: 'router-awake' }))?.props.label).toBe('Stop nudges')
  await clock.advance(1_000)
  expect(nudges.length).toBe(1) // on again while idle and warm: the overdue nudge goes at once, no message needed (owner case 2026-12-09)
  await band.unmount()
})

test('keep awake switched on while idle and warm arms the next nudge on time, not at the next message (owner case 2026-12-09)', { timeoutMs: 20_000 }, async (engine, on) => {
  const $ = engine as any
  const nudges: Array<{ text: string }> = []
  const store = new Map<string, unknown>([['gaps', []], ['features', { awake: false }]])
  wire(on, { sent: [], nudges, store, files: {}, read: 200_000, write: 0, ownClock: true })
  on('ui.toast', () => ({ value: undefined }))
  const clock = mock.clock(on, { now: 1_000 })
  await $.session.start({ cwd: '/proj', surface: 'desktop', isInteractive: true })
  await step($, 'medium')
  await clock.advance(10 * 60_000)
  const band = await mountBoth($, { ...BAND, both: true, surface: 'desktop', props: { ...BAND.props, bodyColumns: 140 } })
  await band.press({ key: 'router-cache' })
  await band.press({ key: 'router-chat-awake-on' }) // the Cache tab's Nudges switch, for this chat only
  await clock.advance(39 * 60_000)
  expect(nudges.length).toBe(0)
  await clock.advance(60_000) // 50 minutes after the last step
  expect(nudges.length).toBe(1)
  await band.unmount()
})

test('keep awake switched on Everywhere in another session reaches this idle chat at once (owner case 2026-12-09)', { timeoutMs: 20_000 }, async (engine, on) => {
  const $ = engine as any
  const nudges: Array<{ text: string }> = []
  const store = new Map<string, unknown>([['gaps', []], ['features', { awake: false }]])
  wire(on, { sent: [], nudges, store, files: {}, read: 200_000, write: 0, ownClock: true })
  const clock = mock.clock(on, { now: 1_000 })
  await $.session.start({ cwd: '/proj', surface: 'desktop', isInteractive: true })
  await step($, 'medium')
  await clock.advance(55 * 60_000)
  expect(nudges.length).toBe(0)
  store.set('features', { awake: true }) // flipped in another session's Settings
  const band = await $.ui.mount({ ...BAND, surface: 'desktop', props: { ...BAND.props, bodyColumns: 140 } }) // a draw reads Everywhere again
  await clock.advance(1_000)
  expect(nudges.length).toBe(1) // still warm (56 minutes): the overdue nudge goes now
  await band.unmount()
})

test("keep awake off Everywhere: the band offers it for this chat, and this chat's own on wins; an Everywhere switch made here clears it (owner case 2026-12-03)", { timeoutMs: 20_000 }, async (engine, on) => {
  const $ = engine as any
  const nudges: Array<{ text: string }> = []
  const store = new Map<string, unknown>([['gaps', []], ['features', { awake: false }]])
  wire(on, { sent: [], nudges, store, files: {}, read: 200_000, write: 0, ownClock: true })
  on('ui.toast', () => ({ value: undefined }))
  const clock = mock.clock(on, { now: 1_000 })
  await $.session.start({ cwd: '/proj', surface: 'desktop', isInteractive: true })
  await step($, 'medium')
  const band = await mountBoth($, { ...BAND, surface: 'desktop', props: { ...BAND.props, bodyColumns: 140 } })
  expect((await band.find({ key: 'router-awake' }))?.props.label).toBe('Keep awake')
  await clock.advance(3_000_000)
  expect(nudges.length).toBe(0) // off everywhere, nothing chosen here: no nudge
  await band.press({ key: 'router-awake' })
  expect((await band.find({ key: 'router-awake' }))?.props.label).toBe('Stop nudges')
  expect((store.get('chat:sess-1') as { awake: unknown }).awake).toBe(true)
  await clock.advance(1_000)
  expect(nudges.length).toBe(1) // this chat's own on wins over Everywhere off, at once while warm
  await step($, 'medium') // the nudge's turn
  await band.press({ key: 'router-settings' })
  await band.press({ key: 'router-f-awake-off' }) // Everywhere switched from this chat: the chat follows it
  expect((store.get('chat:sess-1') as { awake: unknown }).awake).toBe(null)
  expect((await band.find({ key: 'router-awake' }))?.props.label).toBe('Keep awake')
  await clock.advance(3_000_000)
  expect(nudges.length).toBe(1)
  await band.unmount()
})

test('idle or working, the effort arrows never give way, and running nudges keep Stop ahead of the saving (owner ask 2026-12-10)', { timeoutMs: 20_000 }, async (engine, on) => {
  const $ = engine as any
  wire(on, { sent: [], nudges: [], store: new Map([['gaps', []]]), files: { '/home/.claude/routing.json': ROUTING }, read: 200_000, write: 0, ownClock: true })
  const clock = mock.clock(on, { now: 1_000 })
  await $.session.start({ cwd: '/proj', surface: 'desktop', isInteractive: true })
  await $.prompt.submit({ text: 'please review this PR for bugs and missing edge cases', origin: { kind: 'composer' }, wait: false })
  await step($, 'medium')
  // the arrows never give way, working or idle (owner ask 2026-12-10); running nudges' Stop takes the room next
  const widths = async () => {
    const out = { arrows: [] as Array<number>, awakeOnly: [] as Array<number> }
    for (let w = 60; w <= 160; w += 4) {
      const b = await $.ui.mount({ ...BAND, surface: 'desktop', props: { ...BAND.props, bodyColumns: w } })
      const arrows = !!(await b.find({ key: 'router-arrow-up' }))
      if (!arrows) out.arrows.push(w)
      if ((await b.find({ type: 'Text', text: /^saved / })) && !(await b.find({ key: 'router-awake' }))) out.awakeOnly.push(w)
      await b.unmount()
    }
    return out
  }
  expect(await widths()).toEqual({ arrows: [], awakeOnly: [] })
  await clock.advance(6 * 60_000)
  expect(await widths()).toEqual({ arrows: [], awakeOnly: [] })
})

test('a small chat shows its keep-awake switch, so it can be set ahead, but sends no nudge under 20K tokens (owner case 2026-12-09)', { timeoutMs: 20_000 }, async (engine, on) => {
  const $ = engine as any
  const nudges: Array<{ text: string }> = []
  wire(on, { sent: [], nudges, store: new Map([['gaps', []]]), files: {}, read: 5_000, write: 0, ownClock: true })
  const clock = mock.clock(on, { now: 1_000 })
  await $.session.start({ cwd: '/proj', surface: 'desktop', isInteractive: true })
  await step($, 'medium')
  const band = await $.ui.mount({ ...BAND, surface: 'desktop', props: { ...BAND.props, bodyColumns: 140 } })
  expect((await band.find({ key: 'router-awake' }))?.props.label).toBe('Stop nudges')
  await clock.advance(3_000_000)
  expect(nudges.length).toBe(0)
  await band.unmount()
})

test('right after a compaction the band still offers keep-awake for this chat (owner case 2026-12-09)', { timeoutMs: 20_000 }, async (engine, on) => {
  const $ = engine as any
  wire(on, { sent: [], nudges: [], store: new Map([['gaps', []]]), files: {}, read: 200_000, write: 0, ownClock: true })
  on('session.compact', () => ({ messages: [{ role: 'user', text: 'summary', toolUses: [] }] }))
  on('ui.toast', () => ({ value: undefined }))
  mock.clock(on, { now: 1_000 })
  await $.session.start({ cwd: '/proj', surface: 'desktop', isInteractive: true })
  await step($, 'medium')
  await $.session.compact({ trigger: 'manual', messages: [{ role: 'user', text: 'summary', toolUses: [] }] })
  const band = await $.ui.mount({ ...BAND, surface: 'desktop', props: { ...BAND.props, bodyColumns: 140 } })
  expect((await band.find({ key: 'router-awake' }))?.props.label).toBe('Stop nudges')
  await band.unmount()
})

test('keep awake: a stopped chat still gets the compact-first offer once the cache lapses (review 2026-11-25)', { timeoutMs: 20_000 }, async (engine, on) => {
  const $ = engine as any
  const nudges: Array<{ text: string }> = []
  const messages = [{ role: 'user', text: 'thanks, that is all', toolUses: [] }, { role: 'assistant', text: 'Done. Nothing left.', toolUses: [] }]
  wire(on, { sent: [], nudges, store: new Map(), messages, haiku: 'done 0.95', files: {}, read: 200_000, write: 0, ownClock: true })
  const clock = mock.clock(on, { now: 1_000 })
  await $.session.start({ cwd: '/proj', surface: 'desktop', isInteractive: true })
  const band = await mountBoth($, { ...BAND, surface: 'desktop' })
  await step($, 'medium')
  await clock.advance(3_000_000)
  expect(nudges.length).toBe(0)
  expect(await band.find({ key: 'router-cold-compact' })).toBeFalsy() // the cache is still warm
  await clock.advance(700_000)
  expect(await band.find({ key: 'router-cold-compact' })).toBeTruthy()
  await band.unmount()
})

test('keep awake: a slash command of yours ends the idle gap, a notification does not (review 2026-11-25)', { timeoutMs: 20_000 }, async (engine, on) => {
  const $ = engine as any
  const store = new Map<string, unknown>()
  const messages = [{ role: 'user', text: 'thanks, that is all', toolUses: [] }, { role: 'assistant', text: 'Done.', toolUses: [] }]
  wire(on, { sent: [], nudges: [], store, messages, haiku: 'done 0.95', files: {}, read: 200_000, write: 0, ownClock: true })
  const clock = mock.clock(on, { now: 1_000 })
  await $.session.start({ cwd: '/proj', surface: 'desktop', isInteractive: true })
  await step($, 'medium')
  await clock.advance(3_600_000)
  await $.prompt.submit({ text: '/review', command: 'review', origin: { kind: 'composer' }, wait: false })
  await step($, 'medium')
  expect((store.get('gaps') as Array<Gap>)[0]!.end).toBe(3_601_000)
})

test('keep awake: an unlikely-back stop with no nudge compacts as a handoff and the report says it sent none (review 2026-11-25)', { timeoutMs: 20_000 }, async (engine, on) => {
  const $ = engine as any
  const nudges: Array<{ text: string }> = []
  const compacted: Array<unknown> = []
  // people come back after about 20 hours: past the 12-hour window, so nudges cannot pay, but a warm handoff does
  const store = new Map<string, unknown>([['gaps', Array.from({ length: 25 }, (_, i) => ({ s: `old${i}`, start: i * 86_400_000, end: i * 86_400_000 + 20 * 3_600_000 }))]])
  wire(on, { sent: [], nudges, store, files: {}, read: 600_000, write: 0, ownClock: true })
  appCompact(on, $, e => compacted.push(e))
  const clock = mock.clock(on, { now: 40 * 86_400_000 })
  await $.session.start({ cwd: '/proj', surface: 'desktop', isInteractive: true })
  await step($, 'medium')
  await clock.advance(3_000_000)
  expect(nudges.length).toBe(0)
  expect(compacted.length).toBe(1)
  const band = await mountBoth($, { ...BAND, surface: 'desktop' })
  expect(await band.find({ type: 'Text', text: /no nudges and compacted the chat: a return this late is unlikely/ })).toBeTruthy()
  await band.unmount()
})

test('units: the week starts at its reset time, not at the start of that day (review 2026-11-25)', { timeoutMs: 20_000 }, async (engine, on) => {
  const $ = engine as any
  const reset = new Date(2026, 10, 30, 18, 0).getTime()
  const start = reset - 7 * 86_400_000
  // this machine saw the last window, and the ledger held $500 when the new one began; $506 now, $56 on its first day
  const store = new Map<string, unknown>([['planStart', { at: Math.round(start / 3_600_000), total: 500, isExact: true }]])
  wire(on, { sent: [], files: {}, store, rateLimits: [{ kind: 'seven_day', percentUsed: 3, resetsAt: new Date(reset).toISOString() }], select: (sql, p) => (/SUM\(usd\)/.test(sql) ? [{ usd: p?.[0] === '' ? 506 : 56 }] : []) })
  await $.session.start({ cwd: '/proj', surface: 'desktop', isInteractive: true })
  await step($, 'medium')
  const band = await mountBoth($, { ...BAND, surface: 'desktop' })
  await band.press({ key: 'router-stats' })
  expect((await band.find({ type: 'Svg' }))?.props.alt).toMatch(/1% ≈ \$2\.00/) // $6 since the reset over 3 points, not $56
  await band.unmount()
  // a new window: the ledger's total then becomes its zero
  expect((store.get('planStart') as { total: number }).total).toBe(500)
})

test('units: % of the plan comes from this week\'s spend over its percent, and only once both are big enough to trust', () => {
  expect(planRate(40, 10)).toBe(4) // $40 moved the week 10 points: $4 a point
  expect(planRate(40, 2)).toBe(undefined) // too few points to trust
  expect(planRate(2, 10)).toBe(undefined)
  expect(planFmt(4)(1)).toBe('≈0.3% of week')
  expect(planFmt(40)(1)).toBe('≈0.03% of week') // small shares keep two decimals
  expect(planFmt(4)(12)).toBe('≈3.0% of week')
  expect(netWords({ actualUsd: 10, baselineUsd: 14, extraUsd: 0 }, planFmt(4))).toBe('saved ≈1.0% of week')
})

test('units: the plan\'s real usage shows in Stats, and Plan % turns the band\'s saving into a share of the week (owner ask 2026-11-25)', async (engine, on) => {
  const $ = engine as any
  const reset = new Date(2026, 10, 30, 10, 0).toISOString()
  wire(on, { sent: [], files: {}, rateLimits: [{ kind: 'seven_day', percentUsed: 20, resetsAt: reset }, { kind: 'five_hour', percentUsed: 7 }], select: sql => (/SUM\(usd\)/.test(sql) ? [{ usd: 80 }] : []) })
  await $.session.start({ cwd: '/proj', surface: 'desktop', isInteractive: true })
  await step($, 'medium')
  const band = await mountBoth($, { ...BAND, surface: 'desktop' })
  await band.press({ key: 'router-stats' })
  const card = await band.find({ type: 'Svg' })
  expect(card?.props.alt).toMatch(/Plan week 20%/)
  expect(card?.props.alt).toMatch(/5h 7% · 1% ≈ \$4\.00/) // $80 this week over 20 points
  await band.press({ key: 'router-settings' })
  await band.press({ key: 'router-units-plan' })
  expect(await band.find({ type: 'Text', text: /% of week/ })).toBeTruthy()
  await band.press({ key: 'router-units-usd' })
  expect(await band.find({ type: 'Text', text: /% of week/ })).toBeFalsy()
  await band.unmount()
})

test('keep awake reads a finished chat as done only when Haiku is sure', () => {
  expect(parseDone('done 0.9')).toBe(true)
  expect(parseDone('done 0.6')).toBe(false)
  expect(parseDone('open 0.95')).toBe(false)
  expect(parseDone('I think it is done')).toBe(false)
})

test('keep awake: a nudge every 50 minutes at low effort on the same model, booked as extra; coming back books the rebuild it avoided', { timeoutMs: 20_000 }, async (engine, on) => {
  const $ = engine as any
  const batches: Array<Array<Step>> = []
  const sent: Array<unknown> = []
  const models: Array<string> = []
  const asked = { n: 0 }
  const nudges: Array<{ text: string; origin?: { kind: string; name?: string } }> = []
  wire(on, { sent, models, asked, batches, nudges, files: {}, read: 200_000, write: 0, ownClock: true })
  const clock = mock.clock(on, { now: 1_000 })
  await $.session.start({ cwd: '/proj', surface: 'desktop', isInteractive: true })
  const band = await mountBoth($, { ...BAND, surface: 'desktop' })
  await step($, 'medium')
  await clock.advance(2_900_000)
  expect(nudges.length).toBe(0)
  await clock.advance(100_000) // 50 minutes after the last step
  expect(nudges.length).toBe(1)
  expect(nudges[0]!.text).toBe(AWAKE_TEXT)
  expect(asked.n).toBe(0) // no classifier, no mood check on a nudge
  await step($, 'medium') // the nudge's turn
  expect(sent.at(-1)).toBe('low')
  expect(models.at(-1)).toBe('claude-opus-5-5') // never another model: that would rebuild the cache
  await clock.advance(3_000_000)
  expect(nudges.length).toBe(2)
  await step($, 'medium')
  expect(await band.find({ type: 'Text', text: /2 nudges so far kept the cache warm for \$0\.08, against about \$1\.60/ })).toBeTruthy()
  // you come back after 1h40 with no router the cache would have lapsed: your step would have written 200K again
  await $.prompt.submit({ text: 'ok, where were we', origin: { kind: 'composer' }, wait: false })
  await step($, 'medium')
  expect(sent.at(-1)).not.toBe('low')
  // the report stays through your first turn back, with what it saved; your next message clears it
  expect(await band.find({ type: 'Text', text: /2 nudges kept the cache warm for \$0\.08, saving about \$1\.56 of re-reading/ })).toBeTruthy()
  await $.prompt.submit({ text: 'next thing', origin: { kind: 'composer' }, wait: false })
  expect(await band.find({ type: 'Text', text: /While you were away/ })).toBeFalsy() // (a key lookup never matched: it proved nothing)
  await end($)
  const u = rows(batches, 'usage').filter(r => r[2] === 'awake')
  const cents = (x: unknown) => Math.round(Number(x) * 10000) / 100
  expect(u.map(r => [cents(r[5]), cents(r[6]), cents(r[7])])).toEqual([[4.01, 0, 4.01], [4.01, 0, 4.01], [0, 156, 0]]) // two nudges as they really ran (200K read, 10 in, 5 out), then $1.60 - $0.04 avoided
  expect(rows(batches, 'efforts').filter(r => r[2] === 'awake').map(r => [r[4], r[7]])).toEqual([['low', 'nudge'], ['low', 'nudge']]) // the avoided rebuild is no step
  await band.unmount()
})

test('keep awake: a turn after the nudge that no prompt of yours started (a notification) is not booked as a nudge (owner case 2026-11-25: "1 nudge, $1.03")', { timeoutMs: 20_000 }, async (engine, on) => {
  const $ = engine as any
  const batches: Array<Array<Step>> = []
  const nudges: Array<{ text: string }> = []
  wire(on, { sent: [], batches, nudges, files: {}, read: 200_000, write: 0, ownClock: true })
  on('turn.start', (_: unknown, e: { turnId: string }) => ({ turnId: e.turnId }))
  on('turn.complete', () => ({ text: '' }))
  const clock = mock.clock(on, { now: 1_000 })
  await $.session.start({ cwd: '/proj', surface: 'desktop', isInteractive: true })
  const band = await mountBoth($, { ...BAND, surface: 'desktop' })
  await step($, 'medium')
  await clock.advance(3_000_000)
  expect(nudges.length).toBe(1)
  await $.turn.start({ turnId: 'n', text: AWAKE_TEXT })
  await step($, 'medium') // the nudge's own step
  await $.turn.complete({ turnId: 'n', reason: 'answer', answer: 'cache warm' })
  // a background task's notification starts a turn: a meta prompt, which returns before the prompt hook's bookkeeping
  await $.prompt.submit({ text: '<task-notification>done</task-notification>', isMeta: true, wait: false })
  await $.turn.start({ turnId: 'm', text: '' })
  await step($, 'medium')
  await step($, 'medium')
  await $.turn.complete({ turnId: 'm', reason: 'answer', answer: '' })
  await end($)
  const who = rows(batches, 'usage').map(r => r[2])
  expect(who.filter(w => w === 'awake').length).toBe(1) // the nudge's step only
  expect(await band.find({ type: 'Text', text: /1 nudge(?!s)/ })).toBeTruthy()
  await band.unmount()
})

test('keep awake waits while a turn is open (a question waiting on you), and its nudge and reply draw nothing', { timeoutMs: 20_000 }, async (engine, on) => {
  const $ = engine as any
  const nudges: Array<{ text: string }> = []
  wire(on, { sent: [], nudges, files: {}, read: 200_000, write: 0, ownClock: true })
  on('turn.start', (_: unknown, e: { turnId: string }) => ({ turnId: e.turnId }))
  on('turn.complete', () => ({ text: '' }))
  const clock = mock.clock(on, { now: 1_000 })
  await $.session.start({ cwd: '/proj', surface: 'desktop', isInteractive: true })
  await $.turn.start({ turnId: 'q', text: 'pick one' })
  await step($, 'medium') // the step that asked the question; the turn stays open while you are away
  await clock.advance(3_000_000)
  expect(nudges.length).toBe(0)
  await $.turn.complete({ turnId: 'q', reason: 'answer', answer: '' })
  await step($, 'medium')
  await clock.advance(3_000_000)
  expect(nudges.length).toBe(1)
  const row = await $.ui.mount({ plugin: 'router', component: 'UserMessage', surface: 'desktop', props: { text: AWAKE_TEXT, origin: { kind: 'plugin', name: 'router' }, isExpanded: false } })
  expect(await row.find({ type: 'Box' })).toBeTruthy() // our empty row, not the engine's
  expect(await row.find({ type: 'Text' })).toBeFalsy()
  await row.unmount()
  expect([isNudgeReply('cache warm'), isNudgeReply(' Cache warm.\n'), isNudgeReply('the cache warm-up failed')]).toEqual([true, true, false])
})

test('keep awake ends after the hours you set: the chat is compacted while warm into a handoff, and the nudges stop', { timeoutMs: 20_000 }, async (engine, on) => {
  const $ = engine as any
  const store = new Map<string, unknown>()
  const compacted: Array<{ instructions?: string }> = []
  const nudges: Array<{ text: string }> = []
  wire(on, { sent: [], store, nudges, read: 200_000, write: 0, ownClock: true })
  const clock = mock.clock(on, { now: 1_000 })
  appCompact(on, $, e => compacted.push(e))
  await $.session.start({ cwd: '/proj', surface: 'desktop', isInteractive: true })
  const band = await mountBoth($, { ...BAND, surface: 'desktop' })
  await band.press({ key: 'router-settings' })
  await band.press({ key: 'router-awake-hours-2' })
  await band.press({ key: 'router-settings' })
  expect(store.get('awakeHours')).toBe(2)
  await step($, 'medium')
  await clock.advance(3_000_000)
  await step($, 'medium') // the one nudge that fits in 2 hours
  await clock.advance(3_000_000)
  expect(nudges.length).toBe(1)
  expect(compacted.length).toBe(1)
  expect(compacted[0]!.instructions).toContain('continuation message')
  expect(await band.find({ type: 'Text', text: /warm for 2 hours \(1 nudge, \$0\.04\), then compacted into a handoff/ })).toBeTruthy()
  await clock.advance(7_200_000)
  expect(nudges.length).toBe(1)
  await band.unmount()
})

test('the away window counts from your last step, not a nudge; back within the hour of your last step books no saving', { timeoutMs: 20_000 }, async (engine, on) => {
  const $ = engine as any
  const batches: Array<Array<Step>> = []
  const nudges: Array<{ text: string }> = []
  const compacted: Array<unknown> = []
  wire(on, { sent: [], batches, nudges, files: {}, read: 200_000, write: 0, ownClock: true })
  const clock = mock.clock(on, { now: 1_000 })
  appCompact(on, $, e => compacted.push(e))
  await $.session.start({ cwd: '/proj', surface: 'desktop', isInteractive: true })
  const band = await mountBoth($, { ...BAND, surface: 'desktop' })
  await band.press({ key: 'router-settings' })
  await band.press({ key: 'router-awake-hours-2' })
  await band.press({ key: 'router-settings' })
  await step($, 'medium')
  await clock.advance(2_400_000)
  await step($, 'medium') // you work on: 40 and 80 minutes in
  await clock.advance(2_400_000)
  await step($, 'medium')
  await clock.advance(3_000_000) // 50 minutes after your last step: inside the 2 hours counted from it, so a nudge
  expect(nudges.length).toBe(1)
  await step($, 'medium')
  await clock.advance(300_000) // back 55 minutes after your last step: with no router the cache was still warm
  await $.prompt.submit({ text: 'next bit', origin: { kind: 'composer' }, wait: false })
  await step($, 'medium')
  await clock.advance(3_000_000) // the window starts again at this step
  expect([nudges.length, compacted.length]).toEqual([2, 0])
  await end($)
  expect(rows(batches, 'usage').filter(r => r[2] === 'awake').map(r => Number(r[6]))).toEqual([0]) // the one nudge that ran; no saving
  await band.unmount()
})

test('a nudge is dropped when the chat was just used, and a nudge that finds the cache gone turns keep-awake off', { timeoutMs: 20_000 }, async (engine, on) => {
  const $ = engine as any
  const store = new Map<string, unknown>()
  const toasts: Array<string> = []
  const opts = { sent: [] as Array<unknown>, store, read: 200_000, write: 0, ownClock: true }
  wire(on, opts)
  const clock = mock.clock(on, { now: 1_000 })
  on('ui.toast', (_: unknown, e: { text: string }) => { toasts.push(e.text); return { value: undefined } })
  await $.session.start({ cwd: '/proj', surface: 'desktop', isInteractive: true })
  await step($, 'medium')
  await clock.advance(60_000)
  expect(await $.prompt.submit({ text: AWAKE_TEXT, origin: { kind: 'plugin', name: 'router' }, wait: false })).toEqual({ drop: 'router: the chat was used meanwhile' })
  await clock.advance(2_940_000) // the timer's own nudge, 50 minutes after the step
  opts.read = 0
  opts.write = 200_000 // the cache was gone: the nudge wrote the whole chat again (a 5-minute cache)
  await step($, 'medium')
  expect(store.get('features')).toEqual({ autoSwitch: true, sizing: true, pastes: true, awake: false, labels: false, fable: true })
  expect(toasts.some(t => t.includes('Keep-awake found the cache already gone'))).toBe(true)
})

test('auto-compact cost: the cheapest point follows the chat\'s growth, up to the model\'s context limit; each point is coloured', () => {
  const at = (p: number, g: number) => Math.round(compactStepUsd('opus', p, g) * 1000)
  // 5K a step: half-way reads plus one compaction (read 300K, 5K out, write 116K) spread over 187K/5K steps
  expect([at(200_000, 5_000), at(300_000, 5_000), at(400_000, 5_000)]).toEqual([93, 70, 71])
  expect(compactPoints(1_000_000)).toEqual([200_000, 300_000, 400_000, 500_000, 600_000, 700_000, 800_000, 900_000])
  expect(compactPoints(200_000)).toEqual([]) // a 200K model: only Claude Code's own window
  expect(cheapestPoint('opus', 5_000, 1_000_000)).toBe(300_000)
  expect(cheapestPoint('opus', 20_000, 1_000_000)).toBe(600_000) // a fast-growing chat compacts less often
  // 5K a step: 200K compacts every 17 steps (loses detail), 300K-500K near the cheapest, 600K dearer, 700K+ too dear
  // two ways from the cheapest (owner ask 2026-11-26): below it toward -1 (too often, purple), above toward 1 (dear, red)
  const tones = compactPoints(1_000_000).map(p => compactTone('opus', p, 5_000, 300_000))
  expect([tones[0], tones[1], tones[7]]).toEqual([-1, 0, 1])
  expect(tones.slice(1).every((t, i, a) => i === 0 || t >= a[i - 1]!)).toBe(true) // dearer step by step above it
  expect(tones[2]! > 0 && tones[2]! < 0.5).toBe(true) // 400K: a little dearer, still green-amber
  // 20K a step: 500K would compact every 19 steps; 900K costs a little more than 600K
  const t20 = [200_000, 500_000, 900_000].map(p => compactTone('opus', p, 20_000, 600_000))
  expect([t20[0], t20[1]]).toEqual([-1, -1])
  expect(t20[2]! > 0 && t20[2]! < 1).toBe(true)
  expect([0, -1, 0.5, 1, -0.5].map(toneColor)).toEqual(['#4f9a5c', '#9061c2', '#d4a72c', '#c8553d', '#707e8f'])
  expect(cheapestPoint('opus', 5_000, 300_000)).toBe(200_000) // only points under the model's limit
  expect(Math.round(compactsPer100(300_000, 5_000) * 10)).toBe(27) // 187K between compactions at 5K a step
  expect(cheapestPoint('opus', 0, 1_000_000)).toBeUndefined() // a chat that doesn't grow never needs it
  expect(compactStepUsd('opus', 100_000, 5_000)).toBe(Infinity) // a point under what compaction leaves
})

test('auto-compact: the chat compacts after the turn that passes its own point, not before, not for a subagent; Clear resets it', { timeoutMs: 20_000 }, async (engine, on) => {
  const $ = engine as any
  const toasts: Array<string> = []
  const compacted: Array<unknown> = []
  const opts = { sent: [] as Array<unknown>, read: 250_000, write: 0, ownClock: true, window: 1_000_000 }
  wire(on, opts)
  const clock = mock.clock(on, { now: 1_000 })
  on('ui.toast', (_: unknown, e: { text: string }) => { toasts.push(e.text); return { value: undefined } })
  appCompact(on, $, e => compacted.push(e))
  on('turn.complete', () => ({ text: '' }))
  const done = async (agentId?: string) => { await $.turn.complete({ turnId: 't', answer: '', durationMs: 1, isAborted: false, reason: 'answer', ...(agentId ? { agentId } : {}) }); await clock.advance(1_000) }
  await $.session.start({ cwd: '/proj', surface: 'desktop', isInteractive: true })
  const band = await mountBoth($, { ...BAND, surface: 'desktop' })
  await band.press({ key: 'router-settings' })
  await band.press({ key: 'router-compact-dot-300000' }) // the desktop: the 300K point pressed
  await step($, 'medium')
  await done()
  expect(compacted.length).toBe(0) // 250K: under the point
  opts.read = 310_000
  await step($, 'medium')
  await done('a1')
  expect(compacted.length).toBe(0) // a subagent's run ending mid-turn: the main turn still runs
  await done()
  expect(compacted.length).toBe(1)
  expect(toasts.some(t => t.includes('Compacted this chat at 310K (your point: 300K)'))).toBe(true)
  await done()
  expect(compacted.length).toBe(1) // the next step tells the new size; nothing to do meanwhile
  await band.press({ key: 'router-compact-dot-auto' })
  await step($, 'medium')
  await done()
  expect(compacted.length).toBe(1) // Claude Code's own window again
  await band.unmount()
})

test('auto-compact Settings: the slider is coloured by cost and marks the cheapest point once the chat has grown a few steps; the default goes through /autocompact (owner cases 2026-11-26, 2026-12-22)', { timeoutMs: 20_000 }, async (engine, on) => {
  const $ = engine as any
  const ran: Array<string> = []
  const toasts: Array<string> = []
  let isOld = true // a Claude Code with no /autocompact
  const opts = { sent: [] as Array<unknown>, read: 150_000, write: 0, window: 1_000_000, ownClock: true, engineAt: 967_000, rawMax: 1_000_000, engineSource: 'model-default' }
  wire(on, opts)
  const clock = mock.clock(on, { now: 1_000 })
  on('ui.toast', (_: unknown, e: { text: string }) => { toasts.push(e.text); return { value: undefined } })
  on('command.run', (_: unknown, e: { command: string; args: string }) => { if (isOld) throw new Error('unknown command'); ran.push(`${e.command} ${e.args}`); Object.assign(opts, { engineAt: 400_000, rawMax: 433_000, engineSource: 'settings' }); return { text: '' } })
  await $.session.start({ cwd: '/proj', surface: 'desktop', isInteractive: true })
  const band = await mountBoth($, { ...BAND, surface: 'terminal' }) // a terminal: the text slider
  await band.press({ key: 'router-settings' })
  expect(await band.find({ type: 'Text', text: /The cheapest point shows after a few steps/ })).toBeTruthy()
  expect(await band.find({ key: 'router-compact-default-set' })).toBeFalsy() // no point picked: nothing to make default
  for (const r of [150_000, 155_000, 160_000, 165_000]) { opts.read = r; await step($, 'medium') }
  const props = (await band.panel.find({ type: 'Client' }))?.props.props as SliderProps
  expect(props.max).toBe(1_000_000) // up to the model's limit, not a fixed cap
  expect(props.marks.find(m => m[1] === '★')?.[0]).toBe(300_000) // 5K a step on Opus
  const hues = props.zones.map(z => z[1])
  expect([hues[0], hues[hues.length - 1]]).toEqual(['#9061c2', '#c8553d']) // purple too early, red too dear
  expect(props.zones.find(z => z[0] >= 300_000)?.[1]).toBe('#4f9a5c') // green at the cheapest
  expect(hues.length > 10).toBe(true) // a gradient, not three bands
  expect(await band.find({ type: 'Text', text: /★ cheapest 300K/ })).toBeTruthy()
  expect(await band.find({ type: 'Text', text: /^Compacting at 367K: about \$0\.\d\d a step; at 300K: about \$0\.\d\d\. This chat grows 5K a step\.$/ })).toBeTruthy()
  await band.panel.post({ value: 400_000 }, { in: 'router-compact-slider' })
  expect(await band.find({ type: 'Text', text: '400K' })).toBeTruthy()
  await band.press({ key: 'router-compact-default-set' })
  await clock.advance(1)
  expect(toasts.some(t => t.includes('Type /autocompact 433000'))).toBe(true)
  expect(await band.find({ type: 'Text', text: '400K' })).toBeTruthy() // it failed: the chat keeps its own point
  isOld = false
  await band.press({ key: 'router-compact-default-set' })
  await clock.advance(1)
  expect(ran).toEqual(['autocompact 433000']) // 33K over: Claude Code compacts that far under its window
  expect(await band.find({ key: 'router-compact-default-set' })).toBeFalsy() // Claude Code compacts there now, so the chat's own point is gone
  await band.unmount()
})

test('auto-compact Settings: a point past Claude Code\'s own window can be picked up to the model\'s limit, and the note says it needs the default', async (engine, on) => {
  const $ = engine as any
  wire(on, { sent: [], read: 150_000, write: 0, window: 1_000_000, engineAt: 400_000 })
  await $.session.start({ cwd: '/proj', surface: 'desktop', isInteractive: true })
  const band = await mountBoth($, { ...BAND, surface: 'terminal' })
  await band.press({ key: 'router-settings' })
  await band.panel.post({ value: 600_000 }, { in: 'router-compact-slider' })
  expect(await band.find({ type: 'Text', text: /│ Claude Code 400K \(your settings\.json\)/ })).toBeTruthy()
  expect(await band.find({ type: 'Text', text: /Claude Code compacts at 400K first: make 600K your default to reach it/ })).toBeTruthy()
  expect(await band.find({ key: 'router-compact-default-set' })).toBeTruthy()
  await band.panel.post({ value: 300_000 }, { in: 'router-compact-slider' })
  expect(await band.find({ type: 'Text', text: /your default to reach it/ })).toBeFalsy() // under the window: the router reaches it itself
  await band.unmount()
})

test("where Claude Code compacts: a saved size as reported, auto on a 1M model at 367K though the API says 967K, any other report as it is", () => {
  expect(engineCompactAt(967_000, false, 1_000_000)).toBe(367_000)
  expect(engineCompactAt(undefined, false, 1_000_000)).toBe(367_000)
  expect(engineCompactAt(967_000, true, 1_000_000)).toBe(967_000) // /autocompact 1M
  expect(engineCompactAt(467_000, false, 1_000_000)).toBe(467_000) // a window the API does know
  expect(engineCompactAt(967_000, false, 1_100_000)).toBe(967_000) // under nine tenths: a real report
  expect(engineCompactAt(187_000, false, 200_000)).toBe(187_000) // a 200K model
})

// The Compact at row's own words (the kit finds a Text by its text, not by its key)
const compactRow = async (p: any): Promise<string> => ((await p.find({ type: 'Text', text: /^(Auto: |Your default: )?\d+K$/ }))?.children ?? []).join('')

test('Compact at, when Claude Code refuses: a size set by the variable is never sent, a refusal in plain text keeps the chat\'s point and is shown, a size under its minimum is not offered', { timeoutMs: 20_000 }, async (engine, on) => {
  const $ = engine as any
  const ran: Array<string> = []
  const toasts: Array<string> = []
  const opts = { sent: [] as Array<unknown>, tokens: 5_000, window: 1_000_000, engineAt: 467_000, engineSource: 'env', ownClock: true }
  wire(on, opts)
  const clock = mock.clock(on, { now: 1_000 })
  on('ui.toast', (_: unknown, e: { text: string }) => { toasts.push(e.text); return { value: undefined } })
  on('command.run', (_: unknown, e: { command: string; args: string }) => { ran.push(e.args); return { text: "Couldn't save your choice" } })
  await $.session.start({ cwd: '/proj', surface: 'desktop', isInteractive: true })
  const panel = await $.ui.mount({ ...PANEL, surface: 'desktop' })
  const press = async (key: string) => { await panel.press({ key }); await clock.advance(1) }
  await press('router-tab-settings')
  await press('router-compact-dot-auto')
  await press('router-compact-dot-300000')
  await press('router-compact-default-set')
  expect(ran).toEqual([])
  expect(toasts.filter(t => t.includes('CLAUDE_CODE_AUTO_COMPACT_WINDOW')).length).toBe(2)
  expect(await compactRow(panel)).toBe('300K')
  opts.engineSource = 'settings'
  await press('router-compact-default-set')
  expect(ran).toEqual(['333000'])
  expect(toasts.at(-1)).toContain("Couldn't save your choice")
  expect(await compactRow(panel)).toBe('300K')
  toasts.length = 0
  await press('router-compact-dot-auto')
  expect(toasts.at(-1)).toContain("Couldn't save your choice") // still a saved size: auto was refused too
  await panel.unmount()
  Object.assign(opts, { window: 200_000, engineAt: 167_000 })
  const small = await $.ui.mount({ ...PANEL, surface: 'terminal' })
  await small.press({ key: 'router-tab-settings' })
  await small.post({ value: 60_000 }, { in: 'router-compact-slider' })
  expect(await compactRow(small)).toBe('60K')
  expect(await small.find({ key: 'router-compact-default-set' })).toBeFalsy()
  await small.unmount()
})

test('Compact at, pressed while Claude answers: the last press wins, a point picked meanwhile stays, and the panel says the change waits', { timeoutMs: 20_000 }, async (engine, on) => {
  const $ = engine as any
  const ran: Array<string> = []
  const waiting: Array<() => void> = []
  const opts = { sent: [] as Array<unknown>, tokens: 5_000, window: 1_000_000, engineAt: 967_000, rawMax: 1_000_000, engineSource: 'model-default', ownClock: true }
  wire(on, opts)
  const clock = mock.clock(on, { now: 1_000 })
  on('ui.toast', () => ({ value: undefined }))
  on('command.run', async (_: unknown, e: { command: string; args: string }, next: any) => {
    if (e.command === 'compact') return next(e) // appCompact's
    ran.push(e.args)
    await new Promise<void>(r => waiting.push(r)) // queued until the turn ends
    Object.assign(opts, e.args === 'auto' ? { engineAt: 967_000, rawMax: 1_000_000, engineSource: 'model-default' } : { engineAt: Number(e.args) - 33_000, rawMax: Number(e.args), engineSource: 'settings' })
    return { text: '' }
  })
  await $.session.start({ cwd: '/proj', surface: 'desktop', isInteractive: true })
  const panel = await $.ui.mount({ ...PANEL, surface: 'desktop' })
  const isQueued = async () => !!(await panel.find({ type: 'Text', text: /takes the change when this turn ends/ }))
  const until = async (ok: () => Promise<boolean>) => { for (let i = 0; i < 300; i++) if (await ok()) return; expect('waited').toBe('done') }
  const press = async (key: string, runs: number) => { await panel.press({ key }); void clock.advance(1); await until(async () => (await isQueued(), ran.length === runs)) }
  const endTurn = async () => { for (const r of waiting.splice(0)) r(); await until(async () => !(await isQueued())) }
  await panel.press({ key: 'router-tab-settings' })
  await press('router-compact-dot-400000', 0)
  await press('router-compact-default-set', 1)
  expect(await isQueued()).toBe(true)
  await press('router-compact-default-set', 1) // the same press again queues nothing
  await press('router-compact-dot-auto', 2)
  await endTurn()
  expect(ran).toEqual(['433000', 'auto'])
  expect(await compactRow(panel)).toBe('Auto: 367K')
  await press('router-compact-dot-400000', 2)
  await press('router-compact-default-set', 3)
  await press('router-compact-dot-300000', 3)
  await endTurn()
  expect(await compactRow(panel)).toBe('300K')
  await panel.unmount()
})

test('Compact at with auto-compact switched off in Claude Code: the panel says so, and promises no point it would compact at', { timeoutMs: 20_000 }, async (engine, on) => {
  const $ = engine as any
  wire(on, { sent: [], tokens: 5_000, window: 1_000_000, engineAt: 967_000, engineSource: 'auto', engineOff: true })
  await $.session.start({ cwd: '/proj', surface: 'desktop', isInteractive: true })
  const panel = await $.ui.mount({ ...PANEL, surface: 'desktop' })
  await panel.press({ key: 'router-tab-settings' })
  expect(await panel.find({ type: 'Text', text: 'Off in Claude Code' })).toBeTruthy()
  expect(await panel.find({ type: 'Text', text: /│ Claude Code/ })).toBeFalsy()
  await panel.press({ key: 'router-compact-dot-400000' })
  expect(await panel.find({ type: 'Text', text: /your default to reach it/ })).toBeFalsy()
  expect(await panel.find({ key: 'router-compact-default-set' })).toBeFalsy()
  await panel.unmount()
})

test('Compact at > Auto hands the window back to Claude Code: a size saved before goes too, through /autocompact auto; Your default only drops the chat\'s own point (owner case 2026-12-22)', { timeoutMs: 20_000 }, async (engine, on) => {
  const $ = engine as any
  const ran: Array<string> = []
  const opts = { sent: [] as Array<unknown>, tokens: 5_000, window: 1_000_000, engineAt: 467_000, engineSource: 'settings', ownClock: true }
  wire(on, opts)
  const clock = mock.clock(on, { now: 1_000 })
  on('command.run', (_: unknown, e: { command: string; args: string }) => {
    ran.push(`${e.command} ${e.args}`)
    Object.assign(opts, { engineAt: 967_000, engineSource: 'model-default' }) // what the API says on auto, though it compacts at 367K
    return { text: '' }
  })
  await $.session.start({ cwd: '/proj', surface: 'desktop', isInteractive: true })
  for (const surface of ['desktop', 'terminal']) {
    Object.assign(opts, { engineAt: 467_000, engineSource: 'settings' })
    ran.length = 0
    const panel = await $.ui.mount({ ...PANEL, surface })
    await panel.press({ key: 'router-tab-settings' })
    const isPicked = async (k: string) => (await panel.find({ key: `router-compact-dot-${k}` }))?.props.variant === 'primary'
    expect(await panel.find({ type: 'Text', text: 'Your default: 467K' })).toBeTruthy()
    expect([await isPicked('mine'), await isPicked('auto')]).toEqual([true, false]) // a saved size is never shown as auto
    if (surface === 'desktop') {
      await panel.press({ key: 'router-compact-dot-300000' })
      expect([await isPicked('300000'), await isPicked('mine')]).toEqual([true, false])
      await panel.press({ key: 'router-compact-dot-mine' })
      expect(await isPicked('mine')).toBe(true)
      await panel.press({ key: 'router-compact-dot-300000' })
    }
    expect(ran).toEqual([]) // nothing of Claude Code's changed yet
    await panel.press({ key: 'router-compact-dot-auto' })
    await clock.advance(1)
    expect(ran).toEqual(['autocompact auto'])
    expect(await panel.find({ type: 'Text', text: 'Auto: 367K' })).toBeTruthy()
    expect([await isPicked('auto'), await panel.find({ key: 'router-compact-dot-mine' })].map(Boolean)).toEqual([true, false])
    await panel.press({ key: 'router-compact-dot-auto' })
    await clock.advance(1)
    expect(ran.length).toBe(1) // already auto: nothing to run
    await panel.unmount()
  }
})

test('Compact at > Auto wins over a window the project sets: it is saved in the project\'s settings.local.json, and Claude Code is asked again once it has read it (owner case 2026-12-24)', { timeoutMs: 20_000 }, async (engine, on) => {
  const $ = engine as any
  const LOCAL = '/proj/.claude/settings.local.json'
  const project = { autoCompactWindow: 350_000 }
  const files: Record<string, string> = { '/home/.claude/routing.json': ROUTING }
  const opts = { sent: [] as Array<unknown>, tokens: 5_000, window: 1_000_000, ownClock: true, files, model: 'claude-opus-5-6' }
  const engineSize = { engineAt: 317_000, rawMax: 350_000, engineSource: 'settings' }
  wire(on, opts)
  const clock = mock.clock(on, { now: 1_000 })
  const toasts: Array<string> = []
  let ran = 0
  let reads = 0 // Claude Code sees a changed file only after a while
  const seen = () => (reads > 4 && files[LOCAL] ? JSON.parse(files[LOCAL]!) : {})
  on('ui.toast', (_: unknown, e: { text: string }) => { toasts.push(e.text); return { value: undefined } })
  on('settings.read', (_: unknown, e: { source?: string }) => { if (e.source === 'local') reads++; return { value: e.source === 'project' ? project : e.source === 'local' ? seen() : {} } })
  on('command.run', () => { // as the live 2.1.355 does: only a per-model value in the local file beats the project's, and only on the command
    ran++
    const own = seen().modelSettings?.['claude-opus-5-6']?.autoCompactWindow
    Object.assign(opts, own === 'auto' ? { engineAt: 967_000, rawMax: 1_000_000, engineSource: 'model-default' } : own ? { engineAt: own - 33_000, rawMax: own } : {})
    return { text: 'set to auto in settings, but a higher-priority override is active (350k tokens)' }
  })
  Object.assign(opts, engineSize)
  await $.session.start({ cwd: '/proj', surface: 'desktop', isInteractive: true })
  const panel = await $.ui.mount({ ...PANEL, surface: 'desktop' })
  await panel.press({ key: 'router-tab-settings' })
  const press = async (key: string) => { ran = 0; reads = 0; toasts.length = 0; await panel.press({ key }); for (let i = 0; i < 30; i++) await clock.advance(500) }
  const open = async () => { await panel.press({ key: 'router-tab-stats' }); await panel.press({ key: 'router-tab-settings' }) }
  expect(await panel.find({ type: 'Text', text: 'Project default: 317K' })).toBeTruthy() // whose size it is, not "your settings.json"
  expect(await panel.find({ type: 'Text', text: /Claude Code 317K \(this project's settings\)/ })).toBeTruthy()

  // a file that is not JSON is left alone, and the toast says what Claude Code said
  files[LOCAL] = '{ broken'
  reads = -1000
  await panel.press({ key: 'router-compact-dot-auto' })
  for (let i = 0; i < 3; i++) await clock.advance(500)
  expect(files[LOCAL]).toBe('{ broken')
  expect(toasts.some(t => t.includes('did not take it') && t.includes('higher-priority override'))).toBe(true)

  files[LOCAL] = JSON.stringify({ permissions: { allow: ['Read'] }, modelSettings: { 'claude-opus-5-6': { effortLevel: 'high' } } })
  await open()
  await press('router-compact-dot-auto')
  expect(JSON.parse(files[LOCAL]!)).toEqual({ permissions: { allow: ['Read'] }, modelSettings: { 'claude-opus-5-6': { effortLevel: 'high', autoCompactWindow: 'auto' } } })
  expect(ran).toBe(2)
  expect(toasts.filter(t => t.startsWith('router: '))).toEqual(['router: this project sets its own window, so your pick is saved for you alone in its .claude/settings.local.json'])
  await open()
  expect(await panel.find({ type: 'Text', text: 'Auto: 367K' })).toBeTruthy()
  expect((await panel.find({ key: 'router-compact-dot-auto' }))?.props.variant).toBe('primary')

  // a size made the default there goes the same way
  await panel.press({ key: 'router-compact-dot-500000' })
  await press('router-compact-default-set')
  expect(JSON.parse(files[LOCAL]!).modelSettings['claude-opus-5-6'].autoCompactWindow).toBe(533_000)
  expect(opts).toMatchObject({ engineAt: 500_000 })

  // another press while the router waits for the file: the last one wins, and the first says nothing
  await open()
  Object.assign(opts, engineSize)
  await panel.press({ key: 'router-compact-dot-500000' })
  reads = -1000
  toasts.length = 0
  await panel.press({ key: 'router-compact-dot-auto' })
  for (let i = 0; i < 3; i++) await clock.advance(500)
  await panel.press({ key: 'router-compact-dot-600000' })
  await panel.press({ key: 'router-compact-default-set' })
  for (let i = 0; i < 3; i++) await clock.advance(500)
  reads = 5
  for (let i = 0; i < 40; i++) await clock.advance(500)
  expect(JSON.parse(files[LOCAL]!).modelSettings['claude-opus-5-6'].autoCompactWindow).toBe(633_000)
  expect(opts).toMatchObject({ engineAt: 600_000 })
  expect(toasts.filter(t => t.includes('did not take it'))).toEqual([])
  await panel.unmount()
})

test('withWindow and windowIn: per model wins over the file\'s own window, a missing file starts empty', async () => {
  expect(JSON.parse(withWindow(undefined, 'm', 'auto'))).toEqual({ modelSettings: { m: { autoCompactWindow: 'auto' } } })
  expect(() => withWindow('{ broken', 'm', 'auto')).toThrow()
  expect(windowIn({ autoCompactWindow: 350_000, modelSettings: { m: { autoCompactWindow: 'auto' } } }, 'm')).toBe('auto')
  expect(windowIn({ autoCompactWindow: 350_000, modelSettings: { other: { autoCompactWindow: 'auto' } } }, 'm')).toBe(350_000)
  expect(windowIn({}, 'm')).toBe(undefined)
})

test('the Compact at slider has a scale every 100K: every tick labelled when there is room, fewer when narrow, none cut or touching (owner ask 2026-11-26)', { timeoutMs: 20_000 }, async () => {
  const words = (cols: number) => scale(200_000, 1_000_000, cols).labels.trim().split(/\s+/)
  expect(scale(200_000, 1_000_000, 60).ticks).toEqual([200_000, 300_000, 400_000, 500_000, 600_000, 700_000, 800_000, 900_000, 1_000_000])
  expect(words(100)).toEqual(['200K', '300K', '400K', '500K', '600K', '700K', '800K', '900K', '1000K'])
  expect(words(60)).toEqual(['200K', '400K', '600K', '800K', '1000K'])
  for (const cols of [12, 20, 26, 40, 72]) {
    const { labels } = scale(200_000, 1_000_000, cols)
    expect(labels.length <= cols).toBe(true)
    expect(/\S {0,1}\S/.test(labels.replace(/\d+K/g, 'x'))).toBe(false) // two labels never closer than 2 cells
    expect(words(cols).every(w => /^\d+00K$/.test(w))).toBe(true) // whole labels only
  }
})

test('Compact at on the desktop: a picture with a tick every 100K, the knob at the pick and the marks, over coloured points to press (owner case 2026-11-26)', { timeoutMs: 20_000 }, async (engine, on) => {
  const p: SliderProps = { min: 200_000, max: 1_000_000, step: 25_000, value: 400_000, zones: [[300_000, '#c8553d'], [1_000_000, '#4f9a5c']], marks: [[367_000, '│', '#8a8f98'], [300_000, '★', '#4f9a5c'], [171_000, '▲', '#5b8def']] }
  const svg = sliderSvg(p, 410) // 10 px each side, 390 px for 800K
  expect(svg.match(/<line [^>]*y1="33"/g)?.length).toBe(9) // 200K to 1000K
  expect(svg).toContain('<circle cx="107.5"') // the knob at 400K
  expect(svg).toContain('<stop offset="0.125" stop-color="#c8553d"/><stop offset="1.000" stop-color="#4f9a5c"/>') // one gradient through the zones
  expect(svg).toContain('>★</text>')
  expect(svg).toContain('fill="#5b8def">◀</text>') // now (171K) is under the track's start: an arrow at the left end
  const labels = [...svg.matchAll(/>(\d+K)</g)].map(m => m[1])
  expect(labels).toEqual(['200K', '300K', '400K', '500K', '600K', '700K', '800K', '900K', '1000K']) // 50 px apart: all fit
  expect([...sliderSvg(p, 200).matchAll(/>(\d+K)</g)].map(m => m[1])).toEqual(['200K', '400K', '600K', '800K', '1000K']) // narrow: every 2nd

  const $ = engine as any
  const opts = { sent: [] as Array<unknown>, read: 150_000, write: 0, window: 1_000_000 }
  wire(on, opts)
  await $.session.start({ cwd: '/proj', surface: 'desktop', isInteractive: true })
  for (const r of [150_000, 155_000, 160_000, 165_000]) { opts.read = r; await step($, 'medium') }
  const panel = await $.ui.mount({ ...PANEL, surface: 'desktop' })
  await panel.press({ key: 'router-tab-settings' })
  expect(await panel.find({ type: 'Client' })).toBeFalsy() // the desktop's font is proportional: no text slider
  expect((await panel.find({ type: 'Svg' }))?.props.alt).toBe('Compact at 367K, from 200K to 1000K')
  const dot = async (k: string) => (await panel.find({ key: `router-compact-dot-${k}` }))
  expect(JSON.stringify((await dot('300000'))?.children)).toContain('300K ★') // the cheapest point says so
  expect((await dot('300000'))?.children?.[0]?.props?.color).toBe('#4f9a5c') // green near the cheapest
  expect((await dot('200000'))?.children?.[0]?.props?.color).toBe('#9061c2') // purple: compacts too often
  await panel.press({ key: 'router-compact-dot-400000' })
  expect(await panel.find({ type: 'Text', text: '400K' })).toBeTruthy()
  expect((await panel.find({ type: 'Svg' }))?.props.alt).toBe('Compact at 400K, from 200K to 1000K')
  await panel.unmount()
})

test('the Compact at slider: a press at the left end picks the smallest point, and only letting go saves it', { timeoutMs: 20_000 }, async (engine, on) => {
  const $ = engine as any
  wire(on, { sent: [], read: 150_000, write: 0, window: 1_000_000 })
  await $.session.start({ cwd: '/proj', surface: 'desktop', isInteractive: true })
  const panel = await $.ui.mount({ ...PANEL, surface: 'terminal' })
  await panel.press({ key: 'router-tab-settings' })
  const slider = (await panel.find({ type: 'Client' }))?.props.props as SliderProps
  expect(slider.value).toBe(367_000) // nothing picked: where Claude Code's auto compacts
  await panel.pointer({ type: 'down', x: 0, y: 0, button: 'left', in: 'router-compact-slider' })
  expect(await panel.find({ type: 'Text', text: 'Auto: 367K' })).toBeTruthy() // a drag alone saves nothing
  await panel.pointer({ type: 'up', x: 0, y: 0, button: 'left', in: 'router-compact-slider' })
  expect(await panel.find({ type: 'Text', text: `${Math.round(slider.min / 1000)}K` })).toBeTruthy() // the left end: the smallest point
  await panel.press({ key: 'router-compact-dot-auto' })
  expect(await panel.find({ type: 'Text', text: 'Auto: 367K' })).toBeTruthy()
  await panel.key({ key: 'return', in: 'router-compact-slider' })
  expect(await compactRow(panel)).toBe('367K') // Enter sends where the knob is now, not the old drag
  await panel.unmount()
})

test('with keep-awake off, once the cache lapses the band offers to compact first, with the costs; a prompt or Keep clears it', { timeoutMs: 20_000 }, async (engine, on) => {
  const $ = engine as any
  const compacted: Array<unknown> = []
  const nudges: Array<{ text: string }> = []
  wire(on, { sent: [], nudges, read: 200_000, write: 0, ownClock: true, store: new Map() }) // the switch is kept in the store every session reads
  const clock = mock.clock(on, { now: 1_000 })
  appCompact(on, $, e => compacted.push(e))
  await $.session.start({ cwd: '/proj', surface: 'desktop', isInteractive: true })
  const band = await mountBoth($, { ...BAND, surface: 'desktop' })
  await band.press({ key: 'router-settings' })
  await band.press({ key: 'router-f-awake-off' })
  await band.press({ key: 'router-settings' })
  await step($, 'medium')
  await clock.advance(1_800_000)
  await step($, 'medium') // back within the hour: the cache lives on, the hour starts again
  await clock.advance(2_000_000)
  expect(await band.find({ key: 'router-cold-compact' })).toBeFalsy()
  await clock.advance(1_700_000)
  expect(nudges.length).toBe(0)
  const offerText = (await band.find({ type: 'Text', text: /re-reads 200K tokens \(\$1\.60\).*adds \$0\.58.*22 steps/ }))?.text as string
  expect(offerText.startsWith('Cache expired: ')).toBe(true)
  expect(offerText.length <= 200).toBe(true) // two lines on a normal window, not five (owner case 2026-11-27)
  await band.press({ key: 'router-cold-keep' })
  expect(await band.find({ key: 'router-cold-compact' })).toBeFalsy()
  expect(compacted.length).toBe(0)
  await step($, 'medium')
  await clock.advance(3_700_000)
  await band.press({ key: 'router-cold-compact' })
  expect(compacted.length).toBe(1)
  expect(await band.find({ key: 'router-cold-compact' })).toBeFalsy()
  await step($, 'medium')
  await clock.advance(3_700_000)
  expect(await band.find({ key: 'router-cold-compact' })).toBeTruthy()
  await $.prompt.submit({ text: 'ok, where were we', origin: { kind: 'composer' }, wait: false })
  expect(await band.find({ key: 'router-cold-compact' })).toBeFalsy()
  await band.unmount()
})

test('no compact offer and no nudge for a small chat or a subagent', { timeoutMs: 20_000 }, async (engine, on) => {
  const $ = engine as any
  const nudges: Array<{ text: string }> = []
  const opts = { sent: [] as Array<unknown>, nudges, read: 15_000, write: 0, ownClock: true }
  wire(on, opts)
  const clock = mock.clock(on, { now: 1_000 })
  await $.session.start({ cwd: '/proj', surface: 'desktop', isInteractive: true })
  const band = await mountBoth($, { ...BAND, surface: 'desktop' })
  await step($, 'medium') // 15K: a rebuild costs cents
  await clock.advance(3_700_000)
  opts.read = 300_000
  await step($, 'medium', 'sub1') // a subagent's step never starts the main chat's timer
  await clock.advance(3_700_000)
  expect(nudges.length).toBe(0)
  expect(await band.find({ key: 'router-cold-compact' })).toBeFalsy()
  await band.unmount()
})


test('a switched-off feature stays off in the next session', { timeoutMs: 20_000 }, async (engine, on) => {
  const $ = engine as any
  const store = new Map<string, unknown>([['features', { autoSwitch: false, sizing: true, pastes: true }]])
  const models: Array<string> = []
  wire(on, { sent: [], models, store, haiku: (e: { system?: string }) => (e.system === sessionCheckSystem ? 'haiku 0.95 same' : 'engineering 0.95'), tokens: 40_000, write: 40_000, ownClock: true })
  const clock = mock.clock(on, { now: 1_000 })
  on('ui.toast', () => ({ value: undefined }))
  on('session.compact', () => ({ messages: [{ role: 'user', text: 'summary', toolUses: [] }] }))
  on('session.messages', () => ({ value: [{ role: 'user', text: 'set up the release pipeline for the app', toolUses: [] }, { role: 'user', text: 'now just fix the typo in the README title', toolUses: [] }] }))
  await $.session.start({ cwd: '/proj', surface: 'desktop', isInteractive: true })
  const band = await mountBoth($, { ...BAND, surface: 'desktop' })
  await step($, 'medium')
  await $.session.compact({ trigger: 'manual', messages: [{ role: 'user', text: 'summary', toolUses: [] }] })
  await clock.advance(600)
  expect(await band.find({ key: 'router-chat-undo' })).toBeFalsy() // Move down is off: no automatic move
  expect(await band.find({ key: 'router-switch' })).toBeTruthy() // the offer is still made
  await band.unmount()
})

test('Edit rules never opens an empty file: an empty routing.json gets a note, the built-in rules are written beside it, your own rules are kept (owner case 2026-11-25)', { timeoutMs: 20_000 }, async (engine, on) => {
  const $ = engine as any
  const files: Record<string, string> = { '/home/.claude/routing.json': '{}\n' }
  const argv: Array<Array<string>> = []
  wire(on, { sent: [], files, argv, tokens: 5_000 })
  await $.session.start({ cwd: '/proj', surface: 'desktop', isInteractive: true })
  const band = await mountBoth($, { ...BAND, surface: 'desktop' })
  await band.press({ key: 'router-settings' })
  await band.press({ key: 'router-rules' })
  const note = JSON.parse(files['/home/.claude/routing.json']!)
  expect(Object.keys(note)).toEqual(['$help'])
  expect(note.$help).toContain('/home/.claude/router/builtin-rules.json')
  expect(JSON.parse(files['/home/.claude/router/builtin-rules.json']!).classes.debugging.model).toBe('opus')
  expect(argv.some(a => a.join(' ').includes('routing.json'))).toBe(true) // and it opens
  files['/home/.claude/routing.json'] = '{ "mode": "on", "main": { "effort": "high" } }'
  await band.press({ key: 'router-rules' })
  expect(files['/home/.claude/routing.json']).toBe('{ "mode": "on", "main": { "effort": "high" } }')
  await band.unmount()
})

test('money integrity: over every spend path, ledger rows, the chat tally, the reasons and the published prices all agree', { timeoutMs: 20_000 }, async (engine, on) => {
  const $ = engine as any
  const store = new Map<string, unknown>()
  const batches: Array<Array<Step>> = []
  const files: Record<string, string> = { '/home/.claude/routing.json': ROUTING }
  wire(on, {
    sent: [], store, batches, files, tokens: 5_000, read: 20_000, write: 3_000, ownClock: true,
    haiku: (e: any) => (e.system === pasteSystem ? 'Request: x\nAnalysis: y' : /Swap every variable/.test(String(e.prompt)) ? 'mechanical 0.95' : 'engineering 0.95'),
  })
  const clock = mock.clock(on, { now: 1_000 })
  let n = 0
  on('agent.spawn', (_: unknown, e: { model?: string }) => ({ model: e.model ?? 'inherit', agentId: `sub${++n}` }))
  on('tool.call', () => ({ result: { content: 'ok' } }))
  on('ui.toast', () => ({ value: undefined }))
  const stepAs = async (model: string, effort: string, agentId?: string) => { for await (const _ of $.turn.step({ turnId: `t${n}`, index: 0, model, effort, messageCount: 1, ...(agentId ? { agentId } : {}) })) { /* drain */ } }
  await $.session.start({ cwd: '/proj', surface: 'desktop', isInteractive: true })

  await $.prompt.submit({ text: 'set up the release pipeline for the app', origin: { kind: 'composer' }, wait: false })
  await stepAs('claude-opus-5-5', 'medium') // engineering: Opus raised to high, extra on effort
  const brief = 'Swap every variable called foo for bar across the utils folder'
  await $.agent.spawn({ prompt: brief, subagentType: 'general-purpose', parentModel: 'claude-opus-5-5' })
  await stepAs('haiku', 'medium', 'sub1') // moved to Haiku: saved on subagents
  await $.agent.spawn({ prompt: brief, subagentType: 'general-purpose', parentModel: 'claude-opus-5-5' }) // a repeat: sub1's saving goes back
  await stepAs('sonnet', 'medium', 'sub2')
  await $.prompt.submit({ text: `Find the error\n${'step ok\n'.repeat(6_000)}`, origin: { kind: 'composer' }, wait: false }) // a paste, read by Haiku
  await $.tool.call({ tool: 'Read', file_path: '/home/.claude/router/pastes/sess-1-1000.txt' }) // then read whole: a miss
  await stepAs('claude-opus-5-5', 'medium')
  await clock.advance(2_100)
  await end($)

  const t = (store.get('agents:sess-1') as { stats: { tally: { actualUsd: number; baselineUsd: number; extraUsd: number; by: Record<string, { saved: number; extra: number }> } } }).stats.tally
  const usage = rows(batches, 'usage')
  const sum = (i: number) => usage.reduce((a, r) => a + Number(r[i]), 0)
  const near = (a: number, b: number) => Math.abs(a - b) < 1e-9
  // (a) the ledger and the tally are the same money
  expect([near(sum(5), t.actualUsd), near(sum(6), t.baselineUsd), near(sum(7), t.extraUsd)]).toEqual([true, true, true])
  // (b) the reasons add up to the totals, and saved minus extra is the net
  const by = Object.values(t.by)
  const saved = by.reduce((a, x) => a + x.saved, 0)
  expect(near(by.reduce((a, x) => a + x.extra, 0), t.extraUsd)).toBe(true)
  expect(near(saved - t.extraUsd, t.baselineUsd - t.actualUsd)).toBe(true)
  expect(Object.keys(t.by).sort()).toEqual(['agents', 'effort', 'paste', 'router'])
  expect(t.by.effort!.extra > 0 && t.by.router!.extra > 0).toBe(true)
  // the repeat took the first run's saving back (only the Sonnet rerun saves against Opus); the paste miss saved nothing
  const rerun = usage.find(r => r[2] === 'general-purpose' && r[3] === 'sonnet')!
  expect(near(t.by.agents!.saved, Number(rerun[6]) - Number(rerun[5]))).toBe(true)
  expect(Math.abs(t.by.paste!.saved) < 1e-9).toBe(true)
  // (c) every step row's extra is what it cost over its baseline, never negative
  for (const r of usage.filter(r => Number(r[4]) > 0)) expect(near(Number(r[7]), Math.max(0, Number(r[5]) - Number(r[6])))).toBe(true)
  // (d) one step priced by hand from the pricing page: Opus main step, 10 in at $4, 5 out at $20, 20K read at $0.2,
  // 3K written as 1-hour entries at $8 (per million); no router it is Opus medium, 1/1.4 of the high step
  const opus = (10 * 4 + 5 * 20 + 20_000 * 0.2 + 3_000 * 8) / 1e6
  const first = usage.find(r => r[2] === 'main' && r[3] === 'opus')!
  expect([near(Number(first[5]), opus), near(Number(first[6]), opus / 1.4)]).toEqual([true, true])
})

test('ledger writes never hold a step: rows wait in memory and go out as one batch about every 2 s', { timeoutMs: 20_000 }, async (engine, on) => {
  const $ = engine as any
  const batches: Array<Array<Step>> = []
  wire(on, { sent: [], batches, files: { '/home/.claude/routing.json': ROUTING }, tokens: 5_000, ownClock: true })
  const clock = mock.clock(on, { now: 1_000 })
  await $.session.start({ cwd: '/proj', surface: 'desktop', isInteractive: true })
  const before = batches.length
  for (let i = 0; i < 5; i++) await step($, 'medium')
  expect(batches.length).toBe(before) // five steps, nothing written yet
  await clock.advance(2_100)
  const wrote = batches.slice(before).filter(b => b.some(x => x.sql.startsWith('INSERT INTO usage ')))
  expect(wrote.length).toBe(1) // one batch for all five
  expect(batches.length - before).toBe(1) // and no empty runs after it: one timer at a time
  expect(wrote[0]!.filter(x => x.sql.startsWith('INSERT INTO usage ')).length).toBe(5) // a row per step; the runner sums them per key
})

// Regressions from the code audit of 2026-11-18.
test('a prompt typed over a running turn may raise that turn, never lower it', { timeoutMs: 20_000 }, async (engine, on) => {
  const $ = engine as any // the test engine fills origin, wait and the other session-set fields
  const sent: Array<unknown> = []
  const models: Array<string> = []
  wire(on, { sent, models, haiku: 'mechanical 0.95', tokens: 5_000 })
  await $.session.start({ cwd: '/proj', surface: 'desktop', isInteractive: true })
  await $.prompt.submit({ text: 'please review this PR for bugs and missing edge cases' })
  await step($, 'medium') // critique: high
  await $.prompt.submit({ text: 'Swap every variable called foo for bar in the utils module', turnId: 't' })
  await step($, 'medium') // still the critique turn
  await $.prompt.submit({ text: 'Swap every variable called foo for bar in the utils module' })
  await step($, 'medium') // its own turn: Haiku, low
  expect(sent).toEqual(['high', 'high', 'low'])
  expect(models).toEqual(['claude-opus-5-5', 'claude-opus-5-5', 'haiku'])
})

test('a compaction never reads as an effort change breaking the cache', { timeoutMs: 20_000 }, async (engine, on) => {
  const $ = engine as any // the test engine fills origin, wait and the other session-set fields
  const opts = { sent: [] as Array<unknown>, read: 100_000, tokens: 50_000, haiku: 'default 0.9' }
  const toasts: Array<string> = []
  wire(on, opts)
  on('ui.toast', (_: unknown, e: { text: string }) => { toasts.push(e.text); return { value: undefined } })
  on('session.compact', () => ({ messages: [{ role: 'user', text: 'summary', toolUses: [] }] }))
  await $.session.start({ cwd: '/proj', surface: 'desktop', isInteractive: true })
  await $.prompt.submit({ text: 'please review this PR for bugs and missing edge cases' })
  await step($, 'medium') // high, 100K read from cache
  await $.session.compact({ trigger: 'manual', messages: [{ role: 'user', text: 'summary', toolUses: [] }] })
  opts.read = 20_000 // the short summary
  await $.prompt.submit({ text: 'Tell me a little about how the payments module talks to the ledger service' })
  await step($, 'medium')
  expect(opts.sent).toEqual(['high', 'medium'])
  expect(toasts.filter(t => /broke the prompt cache/.test(t))).toEqual([])
})

test('/clear starts the chat over: a "from now on" ask from before no longer applies', { timeoutMs: 20_000 }, async (engine, on) => {
  const $ = engine as any // the test engine fills origin, wait and the other session-set fields
  const models: Array<string> = []
  wire(on, { sent: [], models, haiku: 'mechanical 0.95', tokens: 5_000 })
  await $.session.start({ cwd: '/proj', surface: 'desktop', isInteractive: true })
  await $.prompt.submit({ text: 'use haiku from now on, and swap foo for bar in the utils module' })
  await step($, 'medium')
  await $.session.end({ reason: 'clear', sessionId: 'sess-1', resume: { sessionId: 'sess-1' } })
  await $.prompt.submit({ text: 'please review this PR for bugs and missing edge cases' })
  await step($, 'medium') // the old ask would beat the critique floor
  expect(models).toEqual(['haiku', 'claude-opus-5-5'])
})

test('a chat on the router\'s own cheap pick goes back to the default for a long follow-up it cannot place', async (engine, on) => {
  const $ = engine as any // the test engine fills origin, wait and the other session-set fields
  const models: Array<string> = []
  let reply = 'mechanical 0.95'
  wire(on, { sent: [], models, haiku: () => reply }) // no tokens: a new chat
  await $.session.start({ cwd: '/proj', surface: 'desktop', isInteractive: true })
  const ask = async (text: string) => { await $.prompt.submit({ text }); await step($, 'medium') }
  await ask('Swap every variable called foo for bar in the utils module and the tests too') // the chat moves to Haiku
  reply = 'default 0.9'
  await ask('now rebuild the billing reconciliation engine from scratch, with tests') // opens like a follow-up
  expect(models).toEqual(['haiku', 'claude-opus-5-5'])
})

test('a keyword rule never sends a subagent below its parent', { timeoutMs: 20_000 }, async (engine, on) => {
  const $ = engine as any // the test engine fills origin, wait and the other session-set fields
  const spawned: Array<string | undefined> = []
  wire(on, { sent: [], tokens: 5_000 })
  on('agent.spawn', (_: unknown, e: { model?: string }) => { spawned.push(e.model); return { model: e.model ?? 'inherit', agentId: 'sub1' } })
  await $.session.start({ cwd: '/proj', surface: 'desktop', isInteractive: true })
  await $.agent.spawn({ prompt: 'please review this PR for bugs and missing edge cases', subagentType: 'general-purpose', parentModel: 'claude-fable-5-2' })
  expect(spawned).toEqual([undefined]) // critique is Opus by rule: the Fable parent's model stays
})

test('Settings: a model and an effort picked for the chat win over the router; Auto gives them back', { timeoutMs: 20_000 }, async (engine, on) => {
  const $ = engine as any // the test engine fills origin, wait and the other session-set fields
  const models: Array<string> = []
  const sent: Array<unknown> = []
  wire(on, { sent, models, haiku: 'mechanical 0.95', tokens: 5_000 })
  on('ui.toast', () => ({ value: undefined }))
  await $.session.start({ cwd: '/proj', surface: 'desktop', isInteractive: true })
  const band = await mountBoth($, { ...BAND, surface: 'desktop' })
  await band.press({ key: 'router-settings' })
  await band.press({ key: 'router-model-sonnet' })
  await band.press({ key: 'router-effort-high' })
  const ask = async (text: string) => { await $.prompt.submit({ text }); await step($, 'medium') }
  await ask('Swap every variable called foo for bar in the utils module and the tests too') // a sure quick task: no move, the pick holds
  expect(await band.find({ key: 'router-model-sonnet', variant: 'primary' })).toBeTruthy()
  await band.press({ key: 'router-model-auto' })
  await band.press({ key: 'router-effort-auto' })
  await ask('Swap every variable called baz for qux in the utils module and the tests too') // the router again: Haiku, low
  expect(models).toEqual(['sonnet', 'haiku'])
  expect(sent).toEqual(['high', 'low'])
  await band.unmount()
})

test('first-prompt pick: 3 agreeing samples of a cheaper, non-floor class only', { timeoutMs: 20_000 }, async () => {
  const cfg = merge(CFG, { classes: { 'scoped-code': { model: 'sonnet', effort: 'high' } } })
  expect(firstModel(['scoped-code', 'scoped-code', 'scoped-code'], 'claude-opus-5-5', cfg)).toBe('sonnet')
  expect(firstModel(['scoped-code', 'scoped-code', 'explore'], 'claude-opus-5-5', cfg)).toBe(undefined)
  expect(firstModel(['scoped-code'], 'claude-opus-5-5', cfg)).toBe(undefined) // a single sample never moves the chat
  expect(firstModel(['critique', 'critique', 'critique'], 'claude-opus-5-5', cfg)).toBe(undefined) // a floor
  expect(firstModel([null, null, null], 'claude-opus-5-5', cfg)).toBe(undefined)
})

test('a note to one person is a message on Sonnet, never final copy with a Fable tip (owner case 2026-11-19)', { timeoutMs: 20_000 }, async () => {
  expect(firstModel(['message', 'message', 'message'], 'claude-opus-5-5', BUILTIN)).toBe('sonnet')
  expect(BUILTIN.classes.message!.floor).toBe(undefined)
  expect(CLASS_LABELS).toContain('message') // no keyword rule: the classifier must be offered it
  expect(classifyByRules('write a short email to Maria with the policy links, polite and to the point', BUILTIN)).toBe(undefined)
  expect(firstModel(['mechanical', 'mechanical', 'mechanical'], 'claude-opus-5-5', BUILTIN)).toBe('sonnet')
  // a production project (default raised to high) keeps a log read on its default
  expect(firstModel(['long-read', 'long-read', 'long-read'], 'claude-opus-5-5', merge(BUILTIN, { main: { model: 'opus', effort: 'high' } }))).toBe(undefined)
})

test('session check: up on 2 of 3, down only on 3 sure of 3 and no floor at hand; compact or fresh by topic', { timeoutMs: 20_000 }, async () => {
  const v = (t: string) => parseSessionCheck(t)
  expect(v('sonnet 0.9 same')).toEqual({ tier: 'sonnet', p: 0.9, topic: 'same' })
  expect(v('I think opus')).toBe(undefined)
  const opus = 'claude-opus-5-5'
  expect(adviseSwitch([v('fable 0.8 same'), v('fable 0.9 same'), v('opus 0.9 same')], opus, 'plan', CFG)).toEqual({ action: 'up', model: 'fable', kind: 'compact', trigger: 'plan' })
  expect(adviseSwitch([v('sonnet 0.9 new'), v('haiku 0.95 new'), v('sonnet 0.9 same')], opus, 'compact', CFG)).toEqual({ action: 'down', model: 'sonnet', kind: 'fresh', trigger: 'compact' })
  expect(adviseSwitch([v('sonnet 0.9 same'), v('sonnet 0.8 same'), v('sonnet 0.9 same')], opus, 'compact', CFG)).toBe(undefined) // one unsure sample
  expect(adviseSwitch([v('sonnet 0.9 same'), v('opus 0.9 same'), v('sonnet 0.9 same')], opus, 'compact', CFG)).toBe(undefined) // not all below
  expect(adviseSwitch([v('sonnet 0.9 same'), v('sonnet 0.9 same'), v('sonnet 0.9 same')], opus, 'compact', CFG, 'critique')).toBe(undefined) // a floor task at hand
  expect(adviseSwitch([v('sonnet 0.9 same'), undefined, v('sonnet 0.9 same')], opus, 'compact', CFG)).toBe(undefined) // a failed sample
  const haiku = 'claude-haiku-5-5'
  expect(adviseSwitch([v('sonnet 0.6 same'), v('sonnet 0.65 same'), v('haiku 0.9 same')], haiku, 'todos', CFG)?.model).toBe('sonnet') // 0.6 is enough to offer up
  expect(adviseSwitch([v('sonnet 0.55 same'), v('sonnet 0.9 same'), v('haiku 0.9 same')], haiku, 'todos', CFG)).toBe(undefined) // only one sample at 0.6+
  // a strong class at hand: the offer is at least its model, never the lowest sample
  expect(adviseSwitch([v('sonnet 0.8 same'), v('opus 0.8 same'), v('haiku 0.9 same')], haiku, 'todos', CFG, 'security-review')?.model).toBe('opus')
  expect(adviseSwitch([v('sonnet 0.8 same'), v('sonnet 0.8 same'), v('haiku 0.9 same')], haiku, 'todos', CFG, 'debugging')?.model).toBe('opus') // investigation, not a floor
  expect(adviseSwitch([v('sonnet 0.8 same'), v('sonnet 0.8 same'), v('haiku 0.9 same')], haiku, 'todos', CFG, 'docs')?.model).toBe('sonnet') // an ordinary class does not raise it
  expect(adviseSwitch([v('sonnet 0.9 same'), v('sonnet 0.9 same'), v('sonnet 0.9 same')], opus, 'compact', CFG, 'debugging')).toBe(undefined) // never down with investigation at hand
  // a strong class above the chat's model offers its model even when Haiku answers the current one
  const sonnet = 'claude-sonnet-5-5'
  expect(adviseSwitch([v('sonnet 0.6 same'), v('sonnet 0.6 same'), v('sonnet 0.7 same')], sonnet, 'todos', CFG, 'debugging')).toEqual({ action: 'up', model: 'opus', kind: 'compact', trigger: 'todos' })
  expect(adviseSwitch([v('haiku 0.9 same'), v('haiku 0.9 same'), v('haiku 0.9 same')], sonnet, 'todos', CFG, 'debugging')).toBe(undefined) // all see lighter work: no raise (and no down)
  expect(adviseSwitch([v('sonnet 0.9 same'), v('sonnet 0.9 same'), v('sonnet 0.9 same')], sonnet, 'todos', CFG, 'docs')).toBe(undefined) // an ordinary class never raises by itself
  // down moves one family at a time
  expect(adviseSwitch([v('haiku 0.9 same'), v('haiku 0.95 same'), v('haiku 0.9 same')], opus, 'compact', CFG)?.model).toBe('sonnet')
  expect(adviseSwitch([v('haiku 0.9 same'), v('haiku 0.95 same'), v('haiku 0.9 same')], 'claude-fable-5-2', 'compact', CFG)?.model).toBe('opus')
  expect(adviseSwitch([v('haiku 0.9 same'), v('haiku 0.95 same'), v('haiku 0.9 same')], sonnet, 'compact', CFG)?.model).toBe('haiku')
})

test('cache math: rebuild cost, break-even and the survival curve decide a switch down (docs/PLAN-v3.md)', { timeoutMs: 20_000 }, async () => {
  const opus = 'claude-opus-5-5', sonnet = 'claude-sonnet-5-5', haiku = 'claude-haiku-5-5'
  const c = (x: number) => Math.round(x * 1000) // tenths of a cent
  expect(c(rebuildUsd(sonnet, 100_000))).toBe(400) // 100K at Sonnet's 1-hour write, $4/M
  expect(c(stepUsd(opus, 100_000, 1_000))).toBe(40) // read $0.02 + answer $0.02
  // Opus to Sonnet at 100K: $0.40 once, $0.02 saved a step -> 20 steps to break even
  const base = { from: opus, to: sonnet, cache: 100_000, out: 1_000 }
  const m = switchMath({ ...base, age: 19 })
  expect(Math.round(m.breakEven)).toBe(20)
  expect(m.pays).toBe(false) // no history: only once the chat has run break-even steps
  expect(switchMath({ ...base, age: 20 }).pays).toBe(true)
  expect(switchMath({ ...base, age: 1, free: true }).pays).toBe(true) // cold or just-compacted cache: staying would write it too
  expect(switchMath({ ...base, age: 1, free: true }).rebuild).toBe(0)
  expect(switchMath({ ...base, from: sonnet, to: opus, age: 99 }).pays).toBe(false) // never "down" to a dearer model
  // past chats: 40 ended after 1..40 steps. At age 5, 75% of chats like it run at least 9 more steps
  const lives: Array<Life> = Array.from({ length: 40 }, (_, i) => ({ steps: i + 1, open: false }))
  expect(remainingSteps(lives, 5)).toBe(9)
  expect(remainingSteps(lives, 25)).toBe(undefined) // only 16 past chats reached 25 steps: too little history
  expect(remainingSteps([...lives, ...Array.from({ length: 20 }, () => ({ steps: 40, open: true }))], 39)).toBe(1) // most outlived every ended chat: at least to the longest
  expect(remainingSteps(Array.from({ length: 30 }, () => ({ steps: 50, open: true })), 50)).toBe(undefined) // none ahead to judge by
  const long: Array<Life> = Array.from({ length: 40 }, (_, i) => ({ steps: i < 20 ? 2 : 200, open: i >= 30 }))
  expect(remainingSteps(long, 10)).toBe(190) // past the short ones, chats this old run on to 200
  expect(switchMath({ ...base, age: 10, lives: long }).pays).toBe(true) // 190 ahead beats 20
  expect(switchMath({ ...base, age: 3, lives }).pays).toBe(false) // short chats: 10 ahead, under 20
  // the ledger's chats: one used within the hour may go on
  expect(livesOf([[{ steps: 12, last: 0 }, { steps: 7, last: 9_000_000 }, { steps: 0, last: 0 }]], 10_000_000)).toEqual([{ steps: 12, open: false }, { steps: 7, open: true }])
  // quick turns on Haiku: pay on a mid-size Opus chat, lose past Haiku's 100K price step
  expect(quickPays(haiku, opus, 80_000, 1_000)).toBe(true)
  expect(quickPays(haiku, opus, 130_000, 1_000)).toBe(false)
  expect(autoModel('mechanical', 130_000, opus, CFG)).toBe(undefined)
  expect(switchCost(1.6, false, true)).toMatch(/about \$1\.60, less after/)
  expect(switchCost(1.6, true)).toBe('') // a new chat has no cache to re-read
})

test('after a compaction the same work moves to a lighter model by itself: the cache was just rewritten, so the move costs almost nothing; Undo goes back', { timeoutMs: 20_000 }, async (engine, on) => {
  const $ = engine as any // the test engine fills origin, wait and the other session-set fields
  const models: Array<string> = []
  const toasts: Array<string> = []
  wire(on, { sent: [], models, haiku: 'haiku 0.95 same', tokens: 40_000, write: 40_000, ownClock: true })
  const clock = mock.clock(on, { now: 1_000 })
  on('ui.toast', (_: unknown, e: { text: string }) => { toasts.push(e.text); return { value: undefined } })
  on('session.compact', () => ({ messages: [{ role: 'user', text: 'summary', toolUses: [] }] }))
  on('session.messages', () => ({ value: [{ role: 'user', text: 'set up the release pipeline for the app', toolUses: [] }, { role: 'user', text: 'now just fix the typo in the README title', toolUses: [] }] }))
  await $.session.start({ cwd: '/proj', surface: 'desktop', isInteractive: true })
  const band = await mountBoth($, { ...BAND, surface: 'desktop' })
  await step($, 'medium') // 40K tokens cached on Opus
  await $.session.compact({ trigger: 'manual', messages: [{ role: 'user', text: 'summary', toolUses: [] }] })
  await clock.advance(600)
  expect(await band.find({ key: 'router-switch' })).toBeFalsy() // no offer to press: the router moved
  expect(await band.find({ key: 'router-chat-undo' })).toBeTruthy()
  expect(toasts.some(t => /Sonnet for the same work/.test(t))).toBe(true) // one family down at a time
  models.length = 0
  await step($, 'medium')
  expect(models).toEqual(['sonnet'])
  await band.press({ key: 'router-chat-undo' })
  await step($, 'medium')
  expect(models).toEqual(['sonnet', 'claude-opus-5-5'])
  await band.unmount()
})

test('lighter work in mid-chat stays put when the cache rebuild would not pay back, with no history of past chats', { timeoutMs: 20_000 }, async (engine, on) => {
  const $ = engine as any
  const models: Array<string> = []
  wire(on, { sent: [], models, haiku: 'haiku 0.95 same', tokens: 40_000, write: 40_000, ownClock: true })
  const clock = mock.clock(on, { now: 1_000 })
  on('tool.call', () => ({ result: { content: 'ok' } }))
  on('session.messages', () => ({ value: [{ role: 'user', text: 'set up the release pipeline for the app', toolUses: [] }, { role: 'user', text: 'now just fix the typo in the README title', toolUses: [] }] }))
  await $.session.start({ cwd: '/proj', surface: 'desktop', isInteractive: true })
  const band = await mountBoth($, { ...BAND, surface: 'desktop' })
  await step($, 'medium') // one step: far fewer than break-even
  await $.tool.call({ tool: 'ExitPlanMode', plan: 'ship it' })
  await clock.advance(600)
  expect(await band.find({ key: 'router-chat-undo' })).toBeFalsy()
  expect(await band.find({ key: 'router-switch' })).toBeFalsy() // and no offer either
  await band.unmount()
})

test('a move at a free switch point books no extra spend: the old model would have written the chat too (review 2026-11-25)', { timeoutMs: 20_000 }, async (engine, on) => {
  const $ = engine as any
  const models: Array<string> = []
  const batches: Array<Array<Step>> = []
  wire(on, { sent: [], models, batches, files: { '/home/.claude/routing.json': ROUTING }, haiku: (e: { system?: string }) => (e.system === sessionCheckSystem ? 'haiku 0.95 same' : 'engineering 0.95'), tokens: 40_000, write: 40_000, ownClock: true })
  const clock = mock.clock(on, { now: 1_000 })
  on('ui.toast', () => ({ value: undefined }))
  on('session.compact', () => ({ messages: [{ role: 'user', text: 'summary', toolUses: [] }] }))
  on('session.messages', () => ({ value: [{ role: 'user', text: 'set up the release pipeline for the app', toolUses: [] }, { role: 'user', text: 'now just fix the typo in the README title', toolUses: [] }] }))
  await $.session.start({ cwd: '/proj', surface: 'desktop', isInteractive: true })
  const band = await mountBoth($, { ...BAND, surface: 'desktop' })
  await step($, 'medium')
  await $.session.compact({ trigger: 'manual', messages: [{ role: 'user', text: 'summary', toolUses: [] }] })
  await clock.advance(600)
  models.length = 0
  await step($, 'medium') // the first step on Sonnet, right after compaction
  expect(models).toEqual(['sonnet'])
  await band.unmount()
  await end($)
  // the move happened where Opus's cache was rebuilt anyway: no warm-cache credit, so no extra spend booked
  const moved = rows(batches, 'usage').filter(r => r[2] === 'main' && String(r[3]).includes('sonnet'))
  expect(moved.length).toBe(1)
  expect(Number(moved[0]![7])).toBe(0)
})

test('after a move down in mid-chat, a harder prompt keeps the cheaper model and shows the tip: never an automatic move back up (review 2026-11-25)', { timeoutMs: 20_000 }, async (engine, on) => {
  const $ = engine as any
  const models: Array<string> = []
  wire(on, { sent: [], models, haiku: (e: { system?: string }) => (e.system === sessionCheckSystem ? 'haiku 0.95 same' : 'engineering 0.95'), tokens: 40_000, write: 40_000, ownClock: true })
  const clock = mock.clock(on, { now: 1_000 })
  on('ui.toast', () => ({ value: undefined }))
  on('session.compact', () => ({ messages: [{ role: 'user', text: 'summary', toolUses: [] }] }))
  on('session.messages', () => ({ value: [{ role: 'user', text: 'set up the release pipeline for the app', toolUses: [] }, { role: 'user', text: 'now just fix the typo in the README title', toolUses: [] }] }))
  await $.session.start({ cwd: '/proj', surface: 'desktop', isInteractive: true })
  const band = await mountBoth($, { ...BAND, surface: 'desktop' })
  await step($, 'medium')
  await $.session.compact({ trigger: 'manual', messages: [{ role: 'user', text: 'summary', toolUses: [] }] })
  await clock.advance(600)
  models.length = 0
  await $.prompt.submit({ text: 'now design the next part of the system in detail for me' })
  await step($, 'medium')
  expect(models).toEqual(['sonnet'])
  expect(await band.find({ key: 'router-switch' })).toBeTruthy() // Opus is offered, with its cost
  await band.unmount()
})

test("an hour's pause is a free switch point: lighter same work moves on the next check", { timeoutMs: 20_000 }, async (engine, on) => {
  const $ = engine as any
  const batches: Array<Array<Step>> = []
  // keep-awake off: with it on, the cache never lapses and the pause is no free switch point
  wire(on, { sent: [], batches, store: new Map<string, unknown>([['features', { autoSwitch: true, sizing: true, pastes: true, awake: false }]]), files: { '/home/.claude/routing.json': ROUTING }, haiku: 'haiku 0.95 same', tokens: 40_000, write: 40_000, ownClock: true })
  const clock = mock.clock(on, { now: 1_000 })
  on('ui.toast', () => ({ value: undefined }))
  on('tool.call', () => ({ result: { content: 'ok' } }))
  on('session.messages', () => ({ value: [{ role: 'user', text: 'set up the release pipeline for the app', toolUses: [] }, { role: 'user', text: 'now just fix the typo in the README title', toolUses: [] }] }))
  await $.session.start({ cwd: '/proj', surface: 'desktop', isInteractive: true })
  const band = await mountBoth($, { ...BAND, surface: 'desktop' })
  await step($, 'medium')
  await clock.advance(3_700_000)
  await $.tool.call({ tool: 'ExitPlanMode', plan: 'ship it' })
  await clock.advance(600)
  expect(await band.find({ key: 'router-chat-undo' })).toBeTruthy()
  await step($, 'medium') // the first step on the lighter model writes the whole chat again
  await band.unmount()
  await end($)
  // Opus's cache lapsed during the pause, so without the router it would have written the chat too: no extra spend
  const moved = rows(batches, 'usage').filter(r => r[2] === 'main' && String(r[3]).includes('sonnet'))
  expect(moved.length).toBe(1)
  expect(Number(moved[0]![7])).toBe(0)
})

test('with enough past chats that ran long, lighter same work moves early in a chat: the curve says it will pay back', { timeoutMs: 20_000 }, async (engine, on) => {
  const $ = engine as any
  const past = Array.from({ length: 25 }, () => ({ steps: 500, last: 0 }))
  wire(on, { sent: [], haiku: 'haiku 0.95 same', tokens: 40_000, write: 40_000, ownClock: true, files: { '/home/.claude/routing.json': ROUTING }, select: sql => (sql.includes("u.who = 'main'") ? past : []) })
  const clock = mock.clock(on, { now: 1_000 })
  on('ui.toast', () => ({ value: undefined }))
  on('tool.call', () => ({ result: { content: 'ok' } }))
  on('session.messages', () => ({ value: [{ role: 'user', text: 'set up the release pipeline for the app', toolUses: [] }, { role: 'user', text: 'now just fix the typo in the README title', toolUses: [] }] }))
  await $.session.start({ cwd: '/proj', surface: 'desktop', isInteractive: true })
  const band = await mountBoth($, { ...BAND, surface: 'desktop' })
  await step($, 'medium') // age 1: the classic rule alone would wait ~40 steps
  await $.tool.call({ tool: 'ExitPlanMode', plan: 'ship it' })
  await clock.advance(600)
  expect(await band.find({ key: 'router-chat-undo' })).toBeTruthy()
  await band.unmount()
})

test('lighter work on a new topic keeps the offer (starting fresh is your call); Not now keeps that trigger quiet', { timeoutMs: 20_000 }, async (engine, on) => {
  const $ = engine as any
  wire(on, { sent: [], haiku: 'haiku 0.95 new', tokens: 40_000, write: 40_000, ownClock: true })
  const clock = mock.clock(on, { now: 1_000 })
  on('session.compact', () => ({ messages: [{ role: 'user', text: 'summary', toolUses: [] }] }))
  on('session.messages', () => ({ value: [{ role: 'user', text: 'set up the release pipeline for the app', toolUses: [] }, { role: 'user', text: 'unrelated: what is a good name for a cat', toolUses: [] }] }))
  await $.session.start({ cwd: '/proj', surface: 'desktop', isInteractive: true })
  const band = await mountBoth($, { ...BAND, surface: 'desktop' })
  await step($, 'medium')
  await $.session.compact({ trigger: 'manual', messages: [{ role: 'user', text: 'summary', toolUses: [] }] })
  await clock.advance(600)
  expect(await band.find({ type: 'Text', text: /looks lighter: Sonnet does it as well/ })).toBeTruthy()
  expect(await band.find({ key: 'router-chat-undo' })).toBeFalsy()
  await band.press({ key: 'router-offer-no' })
  expect(await band.find({ key: 'router-offer-fresh' })).toBeFalsy()
  await $.session.compact({ trigger: 'manual', messages: [{ role: 'user', text: 'summary', toolUses: [] }] })
  await clock.advance(600)
  expect(await band.find({ key: 'router-offer-fresh' })).toBeFalsy()
  await band.unmount()
})

test('on a long chat (100K+ tokens, 5+ answered turns) the offer button compacts, then the chat runs on the offered model; the offer says what the switch costs (owner 2026-11-28)', { timeoutMs: 20_000 }, async (engine, on) => {
  const $ = engine as any // the test engine fills origin, wait and the other session-set fields
  const models: Array<string> = []
  wire(on, { sent: [], models, haiku: 'fable 0.9 same', tokens: 40_000, write: 150_000, ownClock: true })
  const clock = mock.clock(on, { now: 1_000 })
  let compactions = 0
  appCompact(on, $, () => { compactions++ })
  on('tool.call', () => ({ result: { content: 'ok' } }))
  // a resumed chat: its 5 answered turns count from the transcript
  on('session.messages', () => ({ value: ['set up the release pipeline for the app', 'add the staging job', 'add the deploy job', 'now the smoke tests', 'now write the changelog entries'].map(text => ({ role: 'user', text, toolUses: [] })) }))
  await $.session.start({ cwd: '/proj', surface: 'desktop', isInteractive: true })
  const band = await mountBoth($, { ...BAND, surface: 'desktop' })
  await step($, 'medium') // 150K tokens cached on Opus: Fable writes them at $16/M, about $2.40
  const said = await $.command.run({ command: 'route', args: '' })
  expect(said.text).toMatch(/Cache: 150K tokens\. Switching model re-reads it once: .*Sonnet \$0\.60.*Fable \$2\.40/)
  await $.tool.call({ tool: 'ExitPlanMode', plan: 'ship it' })
  await clock.advance(600)
  expect(await band.find({ type: 'Text', text: /about \$2\.40, less after compacting/ })).toBeTruthy()
  expect((await band.find({ key: 'router-switch' }))?.props.label).toBe('Compact and switch to Fable')
  expect(await band.find({ key: 'router-offer-fresh' })).toBeFalsy() // never a fresh start: the router never clears a chat
  models.length = 0
  await band.press({ key: 'router-switch' })
  expect(compactions).toBe(1) // the button's
  expect(await band.find({ key: 'router-switch' })).toBeFalsy()
  await step($, 'medium')
  expect(models).toEqual(['fable'])
  await band.unmount()
})

// The app's model picker as the engine runs it: /model sets the session's model and reports the switch.
function appModel(on: any, $: any, opts: { model?: string }, ran: Array<string>) {
  on('classic.PostModelSwitch', () => ({}))
  on('turn.start', (_: unknown, e: { turnId: string }) => ({ turnId: e.turnId }))
  on('turn.complete', () => ({ text: '' }))
  on('command.run', async (_: unknown, e: { command: string; args: string }, next: any) => {
    if (e.command === 'compact') return next(e) // appCompact's
    ran.push(`${e.command} ${e.args}`.trim())
    if (e.command === 'model') {
      const from = opts.model ?? 'claude-opus-5-5'
      opts.model = `claude-${e.args}-5-5`
      await $.classic.PostModelSwitch({ from_model: from, to_model: opts.model, requested_model: e.args, source: 'command' })
    }
    return { text: '' }
  })
}
// One main turn on the session's model as it stands; the turn ends after `ends` (false: it keeps running).
async function turnOn($: any, opts: { model?: string }, clock: any, effort = 'medium', ends = true) {
  await $.turn.start({ turnId: 'u', text: '' })
  for await (const _ of $.turn.step({ turnId: 'u', index: 0, model: opts.model ?? 'claude-opus-5-5', effort, messageCount: 1 })) { /* drain */ }
  if (!ends) return
  await $.turn.complete({ turnId: 'u', answer: '', durationMs: 1, isAborted: false, reason: 'answer' })
  await clock.advance(600)
}
const FABLE_TIP = JSON.stringify({ main: { model: 'opus', effort: 'medium' }, classes: { 'rare-hard': { model: 'fable', effort: 'xhigh', floor: true } } })

test('a short chat just swaps the model: no compaction, never a /clear, and the app picker shows the new model (owner 2026-11-28)', { timeoutMs: 20_000 }, async (engine, on) => {
  const $ = engine as any
  const opts = { sent: [] as Array<unknown>, models: [] as Array<string>, tokens: 40_000, read: 40_000, ownClock: true, files: { '/home/.claude/routing.json': FABLE_TIP } } as any
  const ran: Array<string> = []
  wire(on, opts)
  appModel(on, $, opts, ran)
  const clock = mock.clock(on, { now: 1_000 })
  let compactions = 0
  appCompact(on, $, () => { compactions++ })
  on('ui.toast', () => ({ value: undefined }))
  await $.session.start({ cwd: '/proj', surface: 'desktop', isInteractive: true })
  const band = await mountBoth($, { ...BAND, surface: 'desktop' })
  await turnOn($, opts, clock)
  await $.prompt.submit({ text: 'Do a deep research of side jobs I could run online' }) // rare-hard: a Fable tip
  expect((await band.find({ key: 'router-switch' }))?.props.label).toBe('Switch to Fable')
  expect(await band.find({ type: 'Text', text: /less after compacting/ })).toBeFalsy()
  await band.press({ key: 'router-switch' })
  expect(compactions).toBe(0)
  expect(ran).toEqual(['model fable']) // the session's own model: the picker shows Fable
  expect(opts.models.at(-1)).toBe('claude-opus-5-5')
  await turnOn($, opts, clock)
  expect(opts.models.at(-1)).toBe('claude-fable-5-5') // runs on the session's model, nothing swapped inside the request
  expect(ran.some(r => r.startsWith('clear'))).toBe(false)
  await band.unmount()
})

test('a long chat compacts before the swap; after a /clear the count starts over and it just swaps (owner 2026-11-28)', { timeoutMs: 20_000 }, async (engine, on) => {
  const $ = engine as any
  const opts = { sent: [] as Array<unknown>, models: [] as Array<string>, tokens: 150_000, read: 150_000, ownClock: true, files: { '/home/.claude/routing.json': FABLE_TIP } } as any
  const ran: Array<string> = []
  wire(on, opts)
  appModel(on, $, opts, ran)
  const clock = mock.clock(on, { now: 1_000 })
  let compactions = 0
  appCompact(on, $, () => { compactions++ })
  on('ui.toast', () => ({ value: undefined }))
  await $.session.start({ cwd: '/proj', surface: 'desktop', isInteractive: true })
  const band = await mountBoth($, { ...BAND, surface: 'desktop' })
  for (let i = 0; i < 4; i++) await turnOn($, opts, clock)
  await $.prompt.submit({ text: 'Do a deep research of side jobs I could run online' })
  expect((await band.find({ key: 'router-switch' }))?.props.label).toBe('Switch to Fable') // 150K but 4 answered turns
  await turnOn($, opts, clock)
  expect((await band.find({ key: 'router-switch' }))?.props.label).toBe('Compact and switch to Fable')
  await band.press({ key: 'router-switch' })
  expect(compactions).toBe(1)
  expect(ran).toEqual(['model fable'])
  await $.session.end({ reason: 'clear', sessionId: 'sess-1', resume: { sessionId: 'sess-1' } }) // your own /clear: a new chat
  opts.model = undefined
  await turnOn($, opts, clock)
  await $.prompt.submit({ text: 'Now a deep research of bigger business ideas' })
  expect((await band.find({ key: 'router-switch' }))?.props.label).toBe('Switch to Fable')
  await band.unmount()
})

test('a switch pressed during a turn is queued with a Cancel, runs once when the turn ends, and says why when it cannot (owner case 2026-11-28)', { timeoutMs: 20_000 }, async (engine, on) => {
  const $ = engine as any
  const opts = { sent: [] as Array<unknown>, models: [] as Array<string>, tokens: 40_000, read: 40_000, ownClock: true, files: { '/home/.claude/routing.json': FABLE_TIP } } as any
  const ran: Array<string> = []
  const toasts: Array<string> = []
  wire(on, opts)
  appModel(on, $, opts, ran)
  const clock = mock.clock(on, { now: 1_000 })
  on('ui.toast', (_: unknown, e: { text: string }) => { toasts.push(e.text); return { value: undefined } })
  await $.session.start({ cwd: '/proj', surface: 'desktop', isInteractive: true })
  const band = await mountBoth($, { ...BAND, surface: 'desktop' })
  await turnOn($, opts, clock)
  await $.prompt.submit({ text: 'Do a deep research of side jobs I could run online' })
  await turnOn($, opts, clock, 'medium', false) // the turn runs
  await band.press({ key: 'router-switch' })
  expect(ran).toEqual([]) // nothing during the turn
  expect(toasts.at(-1)).toBe("Switch to Fable is queued: it runs when Claude's reply finishes")
  expect(await band.find({ type: 'Text', text: /Switch to Fable: queued, it runs when Claude's reply finishes/ })).toBeTruthy()
  for await (const _ of $.turn.step({ turnId: 'u', index: 1, model: opts.model ?? 'claude-opus-5-5', effort: 'medium', messageCount: 2 })) { /* drain */ }
  expect(opts.models.at(-1)).toBe('claude-opus-5-5') // the running turn keeps its model
  await $.turn.complete({ turnId: 'u', answer: '', durationMs: 1, isAborted: false, reason: 'answer' })
  await clock.advance(600)
  expect(ran).toEqual(['model fable']) // once, at the turn's end
  expect(await band.find({ key: 'router-wait-cancel' })).toBeFalsy()
  await turnOn($, opts, clock)
  expect(ran).toEqual(['model fable'])
  expect(toasts.every(t => !t.startsWith('router:'))).toBe(true) // the app puts the plugin's name before every toast
  await band.unmount()
})

test('a queued switch still runs when the main turn ends under another id than it started with (owner case 2026-12-09: Compact first stayed queued)', { timeoutMs: 20_000 }, async (engine, on) => {
  const $ = engine as any
  const opts = { sent: [] as Array<unknown>, models: [] as Array<string>, tokens: 40_000, read: 40_000, ownClock: true, files: { '/home/.claude/routing.json': FABLE_TIP } } as any
  const ran: Array<string> = []
  wire(on, opts)
  appModel(on, $, opts, ran)
  const clock = mock.clock(on, { now: 1_000 })
  on('ui.toast', () => ({ value: undefined }))
  await $.session.start({ cwd: '/proj', surface: 'desktop', isInteractive: true })
  const band = await mountBoth($, { ...BAND, surface: 'desktop' })
  await turnOn($, opts, clock)
  await $.prompt.submit({ text: 'Do a deep research of side jobs I could run online' })
  await turnOn($, opts, clock, 'medium', false) // the turn starts as 'u'
  await band.press({ key: 'router-switch' })
  // Claude Code compacted inside the turn: the turn that ends is not the one that started
  await $.turn.complete({ turnId: 'u-after-compact', answer: '', durationMs: 1, isAborted: false, reason: 'answer' })
  await clock.advance(600)
  expect(ran).toEqual(['model fable'])
  expect(await band.find({ key: 'router-wait-cancel' })).toBeFalsy()
  await band.unmount()
})

test('Settings Move: one model step now or after a compaction, with its cost; auto stays; the ends dim (owner ask 2026-11-28)', { timeoutMs: 20_000 }, async (engine, on) => {
  const $ = engine as any
  const opts = { sent: [] as Array<unknown>, models: [] as Array<string>, tokens: 40_000, read: 40_000, ownClock: true, files: { '/home/.claude/routing.json': ROUTING } } as any
  const ran: Array<string> = []
  const toasts: Array<string> = []
  wire(on, opts)
  appModel(on, $, opts, ran)
  const clock = mock.clock(on, { now: 1_000 })
  let compactions = 0
  appCompact(on, $, () => { compactions++ })
  on('ui.toast', (_: unknown, e: { text: string }) => { toasts.push(e.text); return { value: undefined } })
  await $.session.start({ cwd: '/proj', surface: 'desktop', isInteractive: true })
  const band = await mountBoth($, { ...BAND, surface: 'desktop' })
  await turnOn($, opts, clock)
  await band.press({ key: 'router-settings' })
  const label = async (k: string) => (await band.find({ key: `router-move-${k}` }))?.props.label
  expect(await band.find({ type: 'Text', text: 'After compact' })).toBeTruthy()
  expect(await label('down-compact')).toMatch(/^Sonnet · \$\d/)
  expect(await label('down')).toMatch(/^Sonnet · \$\d/)
  expect(await label('up')).toMatch(/^Fable · \$\d/)
  expect(await label('up-compact')).toMatch(/^Fable · \$\d/)
  expect(await label('down-compact')).not.toBe(await label('down')) // compacting first writes less on the new model
  await band.press({ key: 'router-move-down' }) // a short chat: just the swap
  expect(compactions).toBe(0)
  expect(ran).toEqual(['model sonnet'])
  expect(await band.find({ key: 'router-model-auto', variant: 'primary' })).toBeTruthy() // the model stays on auto
  await band.press({ key: 'router-move-down-compact' }) // after compact: compacts whatever the length
  expect(compactions).toBe(1)
  expect(ran).toEqual(['model sonnet', 'model haiku'])
  expect(await label('down')).toBe('Lower')
  expect((await band.find({ key: 'router-move-down' }))?.props.dimColor).toBe(true) // stays, dimmed: the row never shifts
  await band.press({ key: 'router-move-down' })
  expect(ran.length).toBe(2)
  expect(toasts.at(-1)).toBe('Haiku is already the lowest model')
  for (let i = 0; i < 3; i++) await band.press({ key: 'router-move-up' }) // up to Fable, never past it
  expect(ran.slice(2)).toEqual(['model sonnet', 'model opus', 'model fable'])
  expect(await label('up-compact')).toBe('Higher')
  await turnOn($, opts, clock, 'medium', false) // a press while Claude answers is queued
  await band.press({ key: 'router-move-down' })
  expect(ran.length).toBe(5)
  expect(toasts.at(-1)).toBe("Switch to Opus is queued: it runs when Claude's reply finishes")
  await $.turn.complete({ turnId: 'u', answer: '', durationMs: 1, isAborted: false, reason: 'answer' })
  await clock.advance(600)
  expect(ran.at(-1)).toBe('model opus')
  await band.unmount()
})

test('with Training on, the Move buttons label the prompt: the model the router chose, the one you wanted, which way (owner ask 2026-11-28)', { timeoutMs: 20_000 }, async (engine, on) => {
  const $ = engine as any
  const batches: Array<Array<Step>> = []
  const store = new Map<string, unknown>([['features', { labels: true }]])
  const opts = { sent: [] as Array<unknown>, batches, store, tokens: 5_000, haiku: 'critique 0.95', files: { '/home/.claude/routing.json': ROUTING } } as any
  const ran: Array<string> = []
  wire(on, opts)
  appModel(on, $, opts, ran)
  on('ui.toast', () => ({ value: undefined }))
  await $.session.start({ cwd: '/proj', surface: 'desktop', isInteractive: true })
  const band = await mountBoth($, { ...BAND, surface: 'desktop' })
  await $.prompt.submit({ text: 'please review this PR for bugs and missing edge cases' })
  await step($, 'medium')
  await band.press({ key: 'router-settings' })
  await band.press({ key: 'router-move-up' })
  await end($)
  const all = batches.flat()
  const added = all.filter(x => x.sql.includes('INTO switches') && x.params?.[5] === 'adjust')
  expect(added.length).toBe(1)
  expect([added[0]!.params![6], added[0]!.params![8]]).toEqual(['opus', 'fable'])
  expect(added[0]!.params!.at(-1)).toBe('please review this PR for bugs and missing edge cases')
  expect(all.filter(x => x.sql.startsWith('UPDATE switches SET to_model')).at(-1)!.params!.slice(0, 4)).toEqual(['fable', 'higher', 'bad', 'adjust'])
  await band.press({ key: 'router-move-down' }) // back to the router's own model, the same prompt: one row, no label
  await end($)
  const after = batches.flat()
  expect(after.filter(x => x.sql.includes('INTO switches') && x.params?.[5] === 'adjust').length).toBe(1)
  expect(after.filter(x => x.sql.startsWith('UPDATE switches SET to_model')).at(-1)!.params!.slice(0, 4)).toEqual(['opus', 'right', null, null])
  await band.unmount()
})

test('a queued switch is dropped by Cancel or by turning the router off; nothing runs after (owner case 2026-11-28)', { timeoutMs: 20_000 }, async (engine, on) => {
  const $ = engine as any
  const opts = { sent: [] as Array<unknown>, models: [] as Array<string>, tokens: 40_000, read: 40_000, ownClock: true, files: { '/home/.claude/routing.json': FABLE_TIP } } as any
  const ran: Array<string> = []
  wire(on, opts)
  appModel(on, $, opts, ran)
  const clock = mock.clock(on, { now: 1_000 })
  on('ui.toast', () => ({ value: undefined }))
  await $.session.start({ cwd: '/proj', surface: 'desktop', isInteractive: true })
  const band = await mountBoth($, { ...BAND, surface: 'desktop', props: { ...BAND.props, bodyColumns: 160 } }) // wide: Stop router gives way to Stop nudges on a 40K chat
  await turnOn($, opts, clock)
  await $.prompt.submit({ text: 'Do a deep research of side jobs I could run online' })
  await turnOn($, opts, clock, 'medium', false)
  await band.press({ key: 'router-switch' })
  await band.press({ key: 'router-wait-cancel' })
  expect(await band.find({ key: 'router-switch' })).toBeTruthy() // the tip is back
  await $.turn.complete({ turnId: 'u', answer: '', durationMs: 1, isAborted: false, reason: 'answer' })
  await clock.advance(600)
  expect(ran).toEqual([])
  await turnOn($, opts, clock, 'medium', false)
  await band.press({ key: 'router-switch' })
  await band.press({ key: 'router-power' }) // Stop router
  await band.press({ key: 'router-power' }) // and Start again before the turn ends: the dropped switch stays dropped
  await $.turn.complete({ turnId: 'u', answer: '', durationMs: 1, isAborted: false, reason: 'answer' })
  await clock.advance(600)
  expect(ran).toEqual([])
  await band.unmount()
})

test('a switch the engine refuses with no turn running waits for the next turn end with the reason, then says it did not run (owner case 2026-11-28)', { timeoutMs: 20_000 }, async (engine, on) => {
  const $ = engine as any
  const opts = { sent: [] as Array<unknown>, models: [] as Array<string>, tokens: 150_000, read: 150_000, ownClock: true, files: { '/home/.claude/routing.json': FABLE_TIP } } as any
  const ran: Array<string> = []
  const toasts: Array<string> = []
  wire(on, opts)
  appModel(on, $, opts, ran)
  const clock = mock.clock(on, { now: 1_000 })
  on('command.run', { command: 'compact' }, () => ({ text: 'Error during compaction: the summary request failed' }))
  on('ui.toast', (_: unknown, e: { text: string }) => { toasts.push(e.text); return { value: undefined } })
  await $.session.start({ cwd: '/proj', surface: 'desktop', isInteractive: true })
  const band = await mountBoth($, { ...BAND, surface: 'desktop' })
  for (let i = 0; i < 5; i++) await turnOn($, opts, clock)
  await $.prompt.submit({ text: 'Do a deep research of side jobs I could run online' })
  await band.press({ key: 'router-switch' })
  expect(toasts.at(-1)).toMatch(/^Compact and switch to Fable is queued: it runs when Claude's next reply finishes \(now: Error during compaction: the summary request failed\)$/)
  await turnOn($, opts, clock)
  expect(toasts.at(-1)).toMatch(/^Compact and switch to Fable did not run: .+/)
  expect(ran).toEqual([]) // no model switch without its compaction
  await turnOn($, opts, clock)
  expect(toasts.filter(t => /did not run/.test(t)).length).toBe(1) // once, not at every turn
  await band.unmount()
})

test("a pick in the app's model picker is yours, the model it already shows included; the router's own /model is not (owner case 2026-11-28)", { timeoutMs: 20_000 }, async (engine, on) => {
  const $ = engine as any
  const batches: Array<Array<Step>> = []
  const opts = { sent: [] as Array<unknown>, models: [] as Array<string>, batches, tokens: 40_000, read: 40_000, ownClock: true, files: { '/home/.claude/routing.json': FABLE_TIP } } as any
  const ran: Array<string> = []
  wire(on, opts)
  appModel(on, $, opts, ran)
  const clock = mock.clock(on, { now: 1_000 })
  on('ui.toast', () => ({ value: undefined }))
  await $.session.start({ cwd: '/proj', surface: 'desktop', isInteractive: true })
  const band = await mountBoth($, { ...BAND, surface: 'desktop' })
  await turnOn($, opts, clock)
  await $.prompt.submit({ text: 'Do a deep research of side jobs I could run online' })
  await band.press({ key: 'router-switch' }) // the session moves to Fable through the router's own /model
  await turnOn($, opts, clock)
  await $.classic.PostModelSwitch({ from_model: 'claude-fable-5-5', to_model: 'claude-fable-5-5', requested_model: 'fable', source: 'picker' }) // you pick Fable, as shown
  await turnOn($, opts, clock)
  await end($)
  const main = rows(batches, 'usage').filter(r => r[2] === 'main')
  expect(main.map(r => r[3])).toEqual(['opus', 'fable', 'fable'])
  expect(Number(main[1]![7])).toBeGreaterThan(0) // the router's move: measured against Opus, the model before it (Fable costs more)
  expect(Number(main[2]![6])).toBeGreaterThan(Number(main[1]![6])) // your own pick is its own baseline: priced on Fable now, not Opus
})

test('an effort set in the app picker stays yours for the chat, also when set back to where it started (owner case 2026-11-28)', { timeoutMs: 20_000 }, async (engine, on) => {
  const $ = engine as any
  const sent: Array<unknown> = []
  wire(on, { sent, tokens: 5_000, haiku: 'critique 0.95' })
  await $.session.start({ cwd: '/proj', surface: 'desktop', isInteractive: true })
  await $.prompt.submit({ text: 'please review this PR for bugs and missing edge cases' })
  await step($, 'medium') // critique: routed to high
  await step($, 'low') // you set low in the picker
  await step($, 'medium') // and back to medium: still yours
  expect(sent).toEqual(['high', 'low', 'medium'])
})

test('Stop router in the band turns the whole router off for this chat in one press, clears its status line, and keeps it after a restart; Start router brings it back (owner ask 2026-11-28)', { timeoutMs: 20_000 }, async (engine, on) => {
  const $ = engine as any
  const sent: Array<unknown> = []
  const lines: Array<string | undefined> = []
  const store = new Map<string, unknown>()
  const toasts: Array<string> = []
  wire(on, { sent, lines, store, tokens: 5_000, haiku: 'critique 0.95' })
  on('ui.toast', (_: unknown, e: { text: string }) => { toasts.push(e.text); return { value: undefined } })
  await $.session.start({ cwd: '/proj', surface: 'desktop', isInteractive: true })
  const band = await mountBoth($, { ...BAND, surface: 'desktop' })
  await $.prompt.submit({ text: 'please review this PR for bugs and missing edge cases' })
  await step($, 'medium')
  expect(lines.at(-1)).toMatch(/task · effort high/)
  expect((await band.find({ key: 'router-power' }))?.props.label).toBe('Stop router')
  await band.press({ key: 'router-power' })
  expect(lines.at(-1)).toBeUndefined() // no stale "effort high (picker medium)"
  expect(toasts.at(-1)).toBe('Router off for this chat')
  await step($, 'medium') // off: the step runs as the app sent it, mid-turn too
  expect(sent.at(-1)).toBe('medium')
  expect(lines.at(-1)).toBeUndefined()
  expect(store.get('chat:sess-1')).toMatchObject({ mode: 'off' })
  expect((await band.find({ key: 'router-power' }))?.props.label).toBe('Start router')
  await band.press({ key: 'router-power' })
  expect(store.get('chat:sess-1')).toMatchObject({ mode: 'both' })
  await step($, 'medium')
  expect(sent.at(-1)).toBe('high')
  await band.unmount()
})

test('the band effort arrows move this task one step at a time from the next request; auto stays on; a new task starts on auto again (owner ask 2026-11-28)', { timeoutMs: 20_000 }, async (engine, on) => {
  const $ = engine as any
  const sent: Array<unknown> = []
  const toasts: Array<string> = []
  let said = 'critique 0.95'
  wire(on, { sent, tokens: 5_000, haiku: () => said })
  on('ui.toast', (_: unknown, e: { text: string }) => { toasts.push(e.text); return { value: undefined } })
  await $.session.start({ cwd: '/proj', surface: 'desktop', isInteractive: true })
  const band = await mountBoth($, { ...BAND, surface: 'desktop' })
  // nothing routed yet: the arrows are there, grey, and say why on hover
  expect((await band.find({ key: 'router-arrow-up' }))?.type).toBe('Box')
  expect(JSON.stringify(await band.find({ key: 'router-arrow-up-why' }))).toContain('No effort yet')
  await $.prompt.submit({ text: 'please review this PR for bugs and missing edge cases' })
  await step($, 'medium') // critique: high
  await band.press({ key: 'router-arrow-up' })
  expect(toasts.at(-1)).toBe('Effort xhigh for this task')
  expect(await band.find({ type: 'Text', text: 'xhigh' })).toBeTruthy()
  await step($, 'medium') // the next step of the same turn runs higher already
  for (let i = 0; i < 3; i++) await band.press({ key: 'router-arrow-down' })
  await step($, 'medium')
  expect(sent).toEqual(['high', 'xhigh', 'low'])
  // at the end the arrow stays, grey, takes no press, and says why on hover: the row never shifts
  expect((await band.find({ key: 'router-arrow-down' }))?.type).toBe('Box')
  expect(JSON.stringify(await band.find({ key: 'router-arrow-down-why' }))).toContain('Already the lowest allowed effort')
  said = 'same 0.95 critique 0.95'
  await $.prompt.submit({ text: 'and check the error handling there too' }) // the same task: the arrows hold
  await step($, 'medium')
  said = 'new 0.95 critique 0.95'
  await $.prompt.submit({ text: 'now review the payments PR' }) // a new task: auto again
  await step($, 'medium')
  expect(sent.slice(3)).toEqual(['low', 'high'])
  expect(await band.find({ key: 'router-power' })).toBeTruthy()
  await band.unmount()
})

test('the effort arrows show whenever the router is on: after an effort set in Settings they move that effort for the chat; off hides them (owner ask 2026-12-10)', { timeoutMs: 20_000 }, async (engine, on) => {
  const $ = engine as any
  const sent: Array<unknown> = []
  const toasts: Array<string> = []
  wire(on, { sent, tokens: 5_000, haiku: 'critique 0.95' })
  on('ui.toast', (_: unknown, e: { text: string }) => { toasts.push(e.text); return { value: undefined } })
  await $.session.start({ cwd: '/proj', surface: 'desktop', isInteractive: true })
  const band = await mountBoth($, { ...BAND, surface: 'desktop' })
  await $.prompt.submit({ text: 'please review this PR for bugs and missing edge cases' })
  await step($, 'medium')
  expect(await band.find({ key: 'router-arrow-up' })).toBeTruthy()
  await band.press({ key: 'router-power' })
  expect(await band.find({ key: 'router-arrow-up' })).toBeFalsy()
  await band.press({ key: 'router-power' })
  await band.press({ key: 'router-settings' })
  await band.press({ key: 'router-effort-high' }) // a fixed effort for the chat: yours, not auto
  await step($, 'medium')
  expect(await band.find({ type: 'Text', text: 'high' })).toBeTruthy()
  await band.press({ key: 'router-arrow-up' })
  expect(toasts.at(-1)).toBe('Effort xhigh for this chat')
  await step($, 'medium')
  expect(sent.at(-1)).toBe('xhigh')
  await band.unmount()
})

test('one cache break after an effort change is noise and keeps auto effort; two of the last three hold the effort that last ran for 20 steps, the arrows off with the reason (owner case 2026-12-10)', { timeoutMs: 20_000 }, async (engine, on) => {
  const $ = engine as any
  const sent: Array<unknown> = []
  const toasts: Array<string> = []
  const o = { sent, tokens: 5_000, haiku: 'critique 0.95', read: 100_000, write: 0, store: new Map<string, unknown>([['gaps', []]]), ownClock: true }
  wire(on, o)
  mock.clock(on, { now: 1_000 }) // time stands still: no keep-awake nudge runs between these steps
  on('ui.toast', (_: unknown, e: { text: string }) => { toasts.push(e.text); return { value: undefined } })
  await $.session.start({ cwd: '/proj', surface: 'desktop', isInteractive: true })
  const band = await mountBoth($, { ...BAND, surface: 'desktop' })
  await $.prompt.submit({ text: 'please review this PR for bugs and missing edge cases' })
  await step($, 'medium') // high
  await band.press({ key: 'router-arrow-up' })
  o.read = 0; o.write = 100_000 // the change to xhigh: this request found no cache and wrote it all again
  await step($, 'medium')
  expect(toasts.filter(t => /broke the prompt cache/.test(t))).toEqual([])
  o.read = 100_000; o.write = 0
  await band.press({ key: 'router-arrow-down' })
  await step($, 'medium') // back to high, cache read: clean
  await band.press({ key: 'router-arrow-up' })
  o.read = 0; o.write = 100_000
  await step($, 'medium') // the second break of the last three changes
  expect(toasts.filter(t => /broke the prompt cache twice; the effort holds in this chat for 20 steps/.test(t)).length).toBe(1)
  expect(o.store.get('perMessage')).toBe(undefined) // nothing global: other chats keep auto effort
  expect(sent).toEqual(['high', 'xhigh', 'high', 'xhigh'])
  // paused: the effort that last ran holds (no change, no second rewrite); the arrows stay, grey, the reason on hover
  await step($, 'medium')
  expect(sent.at(-1)).toBe('xhigh')
  expect(await band.find({ type: 'Text', text: 'xhigh' })).toBeTruthy()
  expect(JSON.stringify(await band.find({ key: 'router-arrow-down-why' }))).toMatch(/Held 19 more steps: a change now rewrites the cache \(\$0\.[0-9]+\)/)
  expect((await band.find({ key: 'router-arrow-up' }))?.type).toBe('Box')
  await band.unmount()
})

test('the old global per-message state is dropped at start, and its "unsupported" no longer blocks auto effort (owner ask 2026-12-10)', { timeoutMs: 20_000 }, async (engine, on) => {
  const $ = engine as any
  const sent: Array<unknown> = []
  const store = new Map<string, unknown>([['perMessage', 'unsupported']])
  wire(on, { sent, tokens: 5_000, haiku: 'critique 0.95', store })
  on('store.delete', (_: unknown, e: { key: string }) => { store.delete(e.key); return { value: undefined } })
  await $.session.start({ cwd: '/proj', surface: 'desktop', isInteractive: true })
  expect(store.has('perMessage')).toBe(false)
  await $.prompt.submit({ text: 'please review this PR for bugs and missing edge cases' })
  await step($, 'medium')
  expect(sent).toEqual(['high'])
})

test('auto effort paused by cache breaks comes back by itself after 20 steps (owner ask 2026-12-10: almost always on)', { timeoutMs: 20_000 }, async (engine, on) => {
  const $ = engine as any
  const sent: Array<unknown> = []
  const o = { sent, tokens: 5_000, haiku: 'critique 0.95', read: 100_000, write: 0, store: new Map<string, unknown>([['gaps', []]]), ownClock: true }
  wire(on, o)
  mock.clock(on, { now: 1_000 })
  on('ui.toast', () => ({ value: undefined }))
  await $.session.start({ cwd: '/proj', surface: 'desktop', isInteractive: true })
  const band = await mountBoth($, { ...BAND, surface: 'desktop' })
  await $.prompt.submit({ text: 'please review this PR for bugs and missing edge cases' })
  await step($, 'medium') // high
  for (const dir of ['up', 'down']) { // two changes, both break the cache
    await band.press({ key: `router-arrow-${dir}` })
    o.read = 0; o.write = 100_000
    await step($, 'medium')
    o.read = 100_000; o.write = 0
  }
  expect(sent.at(-1)).toBe('high') // the step that paused it ran as routed
  for (let i = 0; i < 19; i++) await step($, 'medium')
  expect(sent.at(-1)).toBe('high') // paused: the effort that last ran, not the picker's medium (a change would rewrite the cache)
  expect((await band.find({ key: 'router-arrow-up' }))?.type).toBe('Box') // the arrows are off while it holds
  await step($, 'medium')
  await step($, 'medium')
  expect(sent.at(-1)).toBe('high') // back on auto: the task's class sets it again
  expect((await band.find({ key: 'router-arrow-up' }))?.type).toBe('Button') // and the arrows work again
  await band.unmount()
})

test('an effort pause ends with /clear: the new chat routes at once and its arrows work (review 2026-12-10)', { timeoutMs: 20_000 }, async (engine, on) => {
  const $ = engine as any
  const sent: Array<unknown> = []
  const o = { sent, tokens: 5_000, haiku: 'critique 0.95', read: 100_000, write: 0, store: new Map<string, unknown>([['gaps', []]]), ownClock: true }
  wire(on, o)
  mock.clock(on, { now: 1_000 })
  on('ui.toast', () => ({ value: undefined }))
  await $.session.start({ cwd: '/proj', surface: 'desktop', isInteractive: true })
  const band = await mountBoth($, { ...BAND, surface: 'desktop' })
  await $.prompt.submit({ text: 'please review this PR for bugs and missing edge cases' })
  await step($, 'medium')
  for (const dir of ['up', 'down']) { // two changes, both break the cache: the pause starts
    await band.press({ key: `router-arrow-${dir}` })
    o.read = 0; o.write = 100_000
    await step($, 'medium')
    o.read = 100_000; o.write = 0
  }
  expect((await band.find({ key: 'router-arrow-up' }))?.type).toBe('Box')
  await $.session.end({ reason: 'clear', sessionId: 'sess-1', resume: { sessionId: 'sess-1' } })
  await $.prompt.submit({ text: 'now review the payments PR for missing checks' })
  await step($, 'medium')
  expect(sent.at(-1)).toBe('high') // auto effort again (paused, it would send the picker's medium): the old pause is gone
  expect((await band.find({ key: 'router-arrow-up' }))?.type).toBe('Button')
  await band.unmount()
})

test('the pause holds an effort only for the cache it protects: not on another model, not with auto effort off (review 2026-12-11)', { timeoutMs: 20_000 }, async (engine, on) => {
  const $ = engine as any
  const sent: Array<unknown> = []
  const o = { sent, tokens: 5_000, haiku: 'critique 0.95', read: 100_000, write: 0, store: new Map<string, unknown>([['gaps', []]]), ownClock: true }
  wire(on, o)
  mock.clock(on, { now: 1_000 })
  on('ui.toast', () => ({ value: undefined }))
  await $.session.start({ cwd: '/proj', surface: 'desktop', isInteractive: true })
  const band = await mountBoth($, { ...BAND, surface: 'desktop' })
  await $.prompt.submit({ text: 'please review this PR for bugs and missing edge cases' })
  await step($, 'medium')
  for (const dir of ['up', 'up']) { // two changes, both break the cache: the pause holds max
    await band.press({ key: `router-arrow-${dir}` })
    o.read = 0; o.write = 100_000
    await step($, 'medium')
    o.read = 100_000; o.write = 0
  }
  await step($, 'medium')
  expect(sent.at(-1)).toBe('max') // held on Opus
  await $.command.run({ command: 'route', args: 'effort off' })
  await step($, 'medium')
  expect(sent.at(-1)).toBe('medium') // auto effort off: the picker's effort, nothing held
  expect((await band.find({ key: 'router-arrow-up' }))?.type).toBe('Button')
  await $.command.run({ command: 'route', args: 'effort on' })
  await step($, 'medium')
  expect(sent.at(-1)).toBe('high') // on again, still paused: medium last ran, but a review needs high, so held no lower
  const fable = $.turn.step({ turnId: 't', index: 0, model: 'claude-fable-5-2', effort: 'medium', messageCount: 1 })
  for await (const _ of fable) { /* drain */ }
  expect(sent.at(-1)).toBe('medium') // another model: no cache to protect, the step's own effort, not the held high
  await band.unmount()
})

test('moving to a new version of the same family ends an effort pause and blames no break on effort (Opus 5.6, 2026-12-22)', { timeoutMs: 20_000 }, async (engine, on) => {
  const $ = engine as any
  const sent: Array<unknown> = []
  const o = { sent, tokens: 5_000, haiku: 'critique 0.95', read: 100_000, write: 0, store: new Map<string, unknown>([['gaps', []]]), ownClock: true }
  wire(on, o)
  mock.clock(on, { now: 1_000 })
  on('ui.toast', () => ({ value: undefined }))
  on('classic.PostModelSwitch', () => ({}))
  const to = (from_model: string, to_model: string) => $.classic.PostModelSwitch({ from_model, to_model, requested_model: to_model, source: 'command' })
  const breakOn = async (dir: string) => { // an effort change whose step finds no cache
    await band.press({ key: `router-arrow-${dir}` })
    o.read = 0; o.write = 100_000
    await step($, 'medium')
    o.read = 100_000; o.write = 0
  }
  await $.session.start({ cwd: '/proj', surface: 'desktop', isInteractive: true })
  const band = await mountBoth($, { ...BAND, surface: 'desktop' })
  await $.prompt.submit({ text: 'please review this PR for bugs and missing edge cases' })
  await step($, 'medium')
  await breakOn('up')
  await to('claude-opus-5-5', 'claude-opus-5-6')
  await breakOn('down') // the new version's empty cache: not a second break
  expect((await band.find({ key: 'router-arrow-up' }))?.type).toBe('Button')
  await breakOn('up')
  await breakOn('down') // two real ones on 5.6: paused
  expect((await band.find({ key: 'router-arrow-up' }))?.type).toBe('Box')
  await to('claude-opus-5-6', 'claude-opus-5-6') // the same model again: its cache stays, so does the pause
  await step($, 'medium')
  expect((await band.find({ key: 'router-arrow-up' }))?.type).toBe('Box')
  await to('claude-opus-5-6', 'claude-opus-5-7')
  await step($, 'medium')
  expect((await band.find({ key: 'router-arrow-up' }))?.type).toBe('Button')
  await band.unmount()
})

test('arrows that cannot act stay grey with their reason on hover: an effort in your words, a quick turn on another model (owner ask 2026-12-10)', { timeoutMs: 20_000 }, async (engine, on) => {
  const $ = engine as any
  let said = 'critique 0.95'
  wire(on, { sent: [], tokens: 5_000, haiku: () => said, files: { '/home/.claude/routing.json': ROUTING } })
  on('ui.toast', () => ({ value: undefined }))
  await $.session.start({ cwd: '/proj', surface: 'desktop', isInteractive: true })
  const band = await $.ui.mount({ ...BAND_SITE, surface: 'desktop' })
  await $.prompt.submit({ text: 'please review this PR for bugs, use low effort' })
  await step($, 'medium')
  const off = await band.find({ key: 'router-arrow-up' })
  expect(off?.type).toBe('Box')
  // the reason is a card drawn hidden at the end of the row (an absolute Box paints over what comes before it), shown while
  // the pointer is on the arrow through a shared hover scope: no text at rest. find() leaves hover out: read the drawn tree
  const drawn = await band.drawn()
  const byKey = (k: string) => { let hit: any; walk(drawn, (n: any) => { if (n.props?.key === k) hit ??= n }); return hit }
  const card = byKey('router-arrow-up-why')
  expect([card?.props.position, card?.props.display, card?.hover?.display, card?.hover?.scope, byKey('router-arrow-up')?.hover?.scope]).toEqual(['absolute', 'none', 'flex', 'router-arrow-up-why', 'router-arrow-up-why'])
  const rowKids = byKey('router-row')?.children ?? []
  expect(rowKids.findIndex((c: any) => c?.props?.key === 'router-arrow-up-why')).toBeGreaterThan(rowKids.findIndex((c: any) => c?.props?.key === 'router-buttons'))
  expect(JSON.stringify(card)).toContain('Set by your prompt')
  expect((await band.find({ key: 'router-aim-up' }))?.type).toBe('Button') // the model arrows still work
  said = 'new 0.95 mechanical 0.95'
  await $.prompt.submit({ text: 'Swap every variable called foo for bar in the utils module and the tests too' })
  await step($, 'high') // a sure quick task: this turn runs on Haiku, the chat stays on Opus
  expect(await band.find({ type: 'Text', text: 'Haiku' })).toBeTruthy()
  expect(JSON.stringify(await band.find({ key: 'router-aim-up-why' }))).toContain('Last turn ran on Haiku; the chat is on Opus')
  await band.unmount()
})

test('with Training on, the effort arrows label the prompt: what the router chose, what you wanted, which way; one row per prompt (owner ask 2026-11-28)', { timeoutMs: 20_000 }, async (engine, on) => {
  const $ = engine as any
  const batches: Array<Array<Step>> = []
  const store = new Map<string, unknown>([['features', { labels: true }]])
  wire(on, { sent: [], batches, store, tokens: 5_000, haiku: 'critique 0.95', files: { '/home/.claude/routing.json': ROUTING } }) // files: the ledger runner can be written
  on('ui.toast', () => ({ value: undefined }))
  await $.session.start({ cwd: '/proj', surface: 'desktop', isInteractive: true })
  const band = await mountBoth($, { ...BAND, surface: 'desktop' })
  await $.prompt.submit({ text: 'please review this PR for bugs and missing edge cases' })
  await step($, 'medium')
  await band.press({ key: 'router-arrow-up' })
  await band.press({ key: 'router-arrow-up' }) // high → max: the same row, the last effort
  await end($)
  const all = batches.flat()
  const added = all.filter(x => x.sql.includes('INTO switches') && x.params?.[5] === 'adjust')
  expect(added.length).toBe(1)
  expect(added[0]!.params!.slice(6, 12)).toEqual(['opus', 'high', 'opus', 'xhigh', 'code-review', 'higher'])
  expect(added[0]!.params!.at(-1)).toBe('please review this PR for bugs and missing edge cases')
  const set = all.filter(x => x.sql.startsWith('UPDATE switches SET to_effort'))
  expect(set.at(-1)!.params!.slice(0, 4)).toEqual(['max', 'higher', 'bad', 'adjust'])
  await band.press({ key: 'router-arrow-down' })
  await band.press({ key: 'router-arrow-down' }) // back to the router's own pick: no label
  await end($)
  expect(batches.flat().filter(x => x.sql.startsWith('UPDATE switches SET to_effort')).at(-1)!.params!.slice(0, 4)).toEqual(['high', 'right', null, null])
  await band.unmount()
})

test("a model reached through the router's own offer is measured against the model before it (owner case 2026-11-21)", { timeoutMs: 20_000 }, async (engine, on) => {
  const $ = engine as any
  const sent: Array<unknown> = []
  const batches: Array<Array<Step>> = []
  wire(on, { sent, batches, files: { '/home/.claude/routing.json': ROUTING }, haiku: 'final-copy 0.95', tokens: 40_000 })
  on('ui.toast', () => ({ value: undefined }))
  on('session.compact', () => ({ messages: [{ role: 'user', text: 'summary', toolUses: [] }] }))
  await $.session.start({ cwd: '/proj', surface: 'desktop', isInteractive: true })
  const band = await mountBoth($, { ...BAND, surface: 'desktop' })
  await $.prompt.submit({ text: 'write the launch post for the new product, for our blog' })
  await band.press({ key: 'router-switch' }) // the Opus chat goes to Fable on the router's tip
  await step($, 'medium')
  await band.unmount()
  await end($)
  const main = rows(batches, 'usage').find(r => r[2] === 'main')!
  const effort = Number(main[6]) / costUsd('claude-opus-5-5', USAGE, true) // the effort factor alone: the baseline priced on Opus
  expect(main[3]).toBe('fable')
  expect(sent).toEqual([sent[0]]) // one step
  expect(Math.round(effort * 100)).toBe(100) // medium both ways (final copy is high on Opus, so medium on Fable)
  expect(Number(main[7])).toBeGreaterThan(0) // Fable costs more than the Opus chat would have: extra, not saved
})

test('a subagent sent to investigate production and reproduce the failure runs as a long run: Opus xhigh, never Fable', { timeoutMs: 20_000 }, async () => {
  const brief = 'Two customers end up booked into the same slot. Find out why and propose a fix. Reproduce it with a local concurrent script.'
  expect(longRun('debugging', brief, BUILTIN)).toBe('rare-hard')
  expect(longRun('code-review', 'review the PR and run a load test on the new limiter', BUILTIN)).toBe('rare-hard')
  expect(longRun('debugging', 'find why the webhook signature check fails since the deploy', BUILTIN)).toBe('debugging') // no repro asked
  expect(longRun('test-writing', 'write a test that reproduces the bug', BUILTIN)).toBe('test-writing') // only investigations
  expect(longRun(null, brief, BUILTIN)).toBe(null)
  const pick = spawnPick({ brief: { cls: longRun('debugging', brief, BUILTIN), sure: true }, parentModel: 'claude-opus-5-5', personChose: false }, BUILTIN)
  expect([pick.model, pick.tier?.effort]).toEqual(['opus', 'xhigh'])
})

test('mood: Haiku reads the exchange; only a sure answer counts; effort rises one step per unhappy reply, two at most', { timeoutMs: 20_000 }, async () => {
  expect(parseMood('unhappy 0.9')).toBe('unhappy')
  expect(parseMood('same: 0.8')).toBe('same')
  expect(parseMood('unhappy 0.6')).toBe(undefined) // unsure: nothing changes
  expect(parseMood('I think they are unhappy')).toBe(undefined)
  expect(raiseEffort('medium', 1)).toBe('high')
  expect(raiseEffort('medium', 5)).toBe('xhigh') // two steps at most
  expect(raiseEffort('xhigh', 2)).toBe('max')
  expect(raiseEffort('low', 0)).toBe('low')
  const p = moodPrompt({ asked: 'fix the login', answer: 'x'.repeat(3000) + 'END', next: 'still broken' })
  expect(p).toContain('END') // the end of the answer, where it says what it did
  expect(p).toContain('<next_message>\nstill broken')
})

const EXCHANGE = [
  { role: 'user', text: 'why does the refund never reach the ledger service', toolUses: [] },
  { role: 'assistant', text: 'The queue name was wrong; I fixed it in config.ts.', toolUses: [] },
]

test('unhappy replies keep the task class; the 2nd raises effort, the 4th raises again and offers the next model; a new task resets', { timeoutMs: 20_000 }, async (engine, on) => {
  const $ = engine as any // the test engine fills origin, wait and the other session-set fields
  const sent: Array<unknown> = []
  const moods = ['same 0.9', 'unhappy 0.9', 'same 0.9', 'unhappy 0.85', 'unhappy 0.9', 'unhappy 0.9', 'new 0.9']
  const haiku = (e: { system?: string }) => (e.system?.startsWith('You read one exchange') ? moods.shift()! : 'default 0.9')
  const batches: Array<Array<Step>> = []
  wire(on, { sent, haiku, tokens: 5_000, model: 'claude-sonnet-5-5', messages: EXCHANGE, batches, files: {} })
  await $.session.start({ cwd: '/proj', surface: 'desktop', isInteractive: true })
  const band = await mountBoth($, { ...BAND, surface: 'desktop' })
  const turn = async (text: string) => { await $.prompt.submit({ text }); await step($, 'medium') }
  await turn('please review this PR for bugs and missing edge cases') // critique: high
  await turn('that did not help, the refund still never shows up in the ledger') // 1st unhappy: kept critique, no raise (one misread costs nothing)
  await turn('I meant the refunds table, not the payments one') // a clarification: no change
  await turn('no, it is still not there after your change, look again') // 2nd: one step up
  await turn('still nothing in the ledger') // 3rd: no change
  expect(await band.find({ type: 'Text', text: /fits this task better\./ })).toBeFalsy()
  await turn('it is the same as before, this is not working') // 4th: a second step and the tip
  expect(await band.find({ type: 'Text', text: /Opus fits this task better\./ })).toBeTruthy()
  await turn('Swap every variable called foo for bar in the utils module and the tests too') // a new task: calm again
  expect(sent).toEqual(['high', 'high', 'high', 'xhigh', 'xhigh', 'max', 'medium'])
  await end($)
  expect(rows(batches, 'efforts').filter(r => r[2] === 'main').map(r => r[7])).toEqual(['class', 'class', 'class', 'unhappy', 'unhappy', 'unhappy', 'class']) // the ledger says which steps the unhappy raises bought
  await band.unmount()
})

test('unhappy on Opus raises effort but never offers Fable', { timeoutMs: 20_000 }, async (engine, on) => {
  const $ = engine as any // the test engine fills origin, wait and the other session-set fields
  const sent: Array<unknown> = []
  wire(on, { sent, haiku: e => (e.system?.startsWith('You read one exchange') ? 'unhappy 0.95' : 'default 0.9'), tokens: 5_000, messages: EXCHANGE })
  await $.session.start({ cwd: '/proj', surface: 'desktop', isInteractive: true })
  const band = await mountBoth($, { ...BAND, surface: 'desktop' })
  for (const text of ['that is still not what I asked for, try again please', 'still not right, please try once more', 'no, wrong again', 'this is still not it']) {
    await $.prompt.submit({ text })
    await step($, 'medium')
  }
  expect(sent).toEqual(['medium', 'high', 'high', 'xhigh'])
  expect(await band.find({ type: 'Text', text: /fits this task better\./ })).toBeFalsy()
  await band.unmount()
})

test('Settings: model and effort choices carry their colors as children (a label would hide them on the desktop)', { timeoutMs: 20_000 }, async (engine, on) => {
  const $ = engine as any // the test engine fills origin, wait and the other session-set fields
  wire(on, { sent: [] })
  await $.session.start({ cwd: '/proj', surface: 'desktop', isInteractive: true })
  const band = await mountBoth($, { ...BAND, surface: 'desktop' })
  await band.press({ key: 'router-settings' })
  const dots = (await band.findAll({ type: 'Text', text: '●' })).map((d: { props: { color?: string } }) => d.props.color)
  expect(dots).toContain('#2394AE') // Sonnet's teal
  expect(dots).toContain(shade('opus', 'max', 'dark')) // the chat model's darkest step
  expect(dots).toContain(shade('opus', 'low', 'dark'))
  expect((await band.find({ key: 'router-model-auto' }))?.props.label).toBe('Auto') // Auto has no color
  await band.press({ key: 'router-model-sonnet' }) // still a button
  await band.unmount()
})

test('Board: keep-awake rows add up as their own line, never as a subagent type', () => {
  const [b] = bucketsOf([[{ day: 'd', session: 's', project: 'p', label: 'l', turns: 3, first: 0, last: 1 }], [{ day: 'd', session: 's', who: 'awake', model: 'opus', steps: 2, usd: 0.08, base: 0, extra: 0.08 }, { day: 'd', session: 's', who: 'awake', model: 'opus', steps: 0, usd: 0, base: 1.56, extra: 0 }], []])
  expect(b!.awake).toEqual({ nudges: 2, usd: 0.08, saved: 1.56 })
  expect(b!.agents).toBeUndefined()
  expect([whoWords({ who: 'awake', cls: 'default' }), whoWords({ who: 'main', cls: 'code' }), whoWords({ who: 'Explore', cls: '-' })]).toEqual(['keep awake', 'code', 'Explore'])
  expect(boardHtml([b!], [], 's', 'Opus', 'now', 'then')).toContain("$('awake').textContent")
})

// ---- Settings tables: each setting's every input x every event, the value the router acts on and the button it shows ----

for (const everywhere of [true, false]) {
  for (const own of [null, true, false]) {
    const isOn = own ?? everywhere
    const name = `keep awake table: Everywhere ${everywhere ? 'on' : 'off'}, this chat ${own === null ? 'unset' : own ? 'on' : 'off'} -> ${isOn ? 'on' : 'off'}, kept through resume and compaction; /clear follows Everywhere`
    test(name, { timeoutMs: 20_000 }, async (engine, on) => {
      const $ = engine as any
      const now = 10_000_000
      const nudges: Array<{ text: string }> = []
      const last = { at: now - 10 * 60_000, since: now - 10 * 60_000, ctx: 200_000, model: 'opus' }
      const store = new Map<string, unknown>([['gaps', []], ['features', { awake: everywhere }], ['chat:sess-1', { awake: own, last }]])
      wire(on, { sent: [], nudges, store, files: {}, read: 200_000, write: 0, ownClock: true })
      on('ui.toast', () => ({ value: undefined }))
      on('session.compact', () => ({ messages: [{ role: 'user', text: 'summary', toolUses: [] }] }))
      const clock = mock.clock(on, { now })
      await $.session.start({ cwd: '/proj', surface: 'desktop', isInteractive: true }) // a resumed chat
      const band = await $.ui.mount({ ...BAND, surface: 'desktop', props: { ...BAND.props, bodyColumns: 140 } })
      const label = async () => (await band.find({ key: 'router-awake' }))?.props.label
      expect(await label()).toBe(isOn ? 'Stop nudges' : 'Keep awake')
      await clock.advance(40 * 60_000) // 50 minutes after the last step
      expect(nudges.length).toBe(isOn ? 1 : 0)
      await $.session.compact({ trigger: 'manual', messages: [{ role: 'user', text: 'summary', toolUses: [] }] })
      expect(await label()).toBe(isOn ? 'Stop nudges' : 'Keep awake')
      await $.session.end({ reason: 'clear', sessionId: 'sess-1', resume: { sessionId: 'sess-1' } }) // a new chat
      expect(await label()).toBe(everywhere ? 'Stop nudges' : 'Keep awake')
      await band.unmount()
    })
  }
}

test('panel buttons do what they say: Board writes and opens the page, the widget opens in the rail, Re-check runs the version check', { timeoutMs: 20_000 }, async (engine, on) => {
  const $ = engine as any
  const argv: Array<Array<string>> = []
  const opened: Array<any> = []
  const store = new Map<string, unknown>()
  const files: Record<string, string> = {}
  wire(on, { sent: [], argv, opened, store, files, tokens: 5_000 })
  on('ui.toast', () => ({ value: undefined }))
  on('ui.close', () => ({ value: undefined }))
  await $.session.start({ cwd: '/proj', surface: 'desktop', isInteractive: true })
  const panel = await $.ui.mount({ ...PANEL, surface: 'desktop' })
  await panel.press({ key: 'router-panel-board' })
  expect(files['/home/.claude/router/board.html']).toContain('<html')
  expect(argv.some(a => /explorer|open/.test(a[0]!) && a.at(-1)!.replace(/\\/g, '/').endsWith('board.html'))).toBe(true)
  await panel.press({ key: 'router-tab-settings' })
  await panel.press({ key: 'router-widget' })
  expect(store.get('widget')).toBe(true)
  expect(opened.some(o => o.placement === 'widget')).toBe(true)
  const before = argv.length
  expect(await panel.find({ type: 'Text', text: VERSION })).toBeTruthy() // the end of Settings names the running version
  await panel.press({ key: 'router-recheck' })
  expect(argv.length).toBeGreaterThan(before)
  await panel.unmount()
})

// ---- Gaps the mutation sample of 2026-12-10 found (32 of 40 caught) ----

test("This chat > Routing: Effort leaves the model alone, Models leaves the effort alone", { timeoutMs: 20_000 }, async (engine, on) => {
  const $ = engine as any
  const o = { sent: [] as Array<unknown>, models: [] as Array<string>, tokens: 5_000, files: { '/home/.claude/routing.json': JSON.stringify({ classes: { explore: { model: 'haiku', effort: 'high' } } }) }, haiku: (e: unknown) => (/weather/.test(JSON.stringify(e)) ? 'explore 0.95' : 'critique 0.95') }
  wire(on, o)
  on('ui.toast', () => ({ value: undefined }))
  await $.session.start({ cwd: '/proj', surface: 'desktop', isInteractive: true })
  const band = await mountBoth($, { ...BAND, surface: 'desktop' })
  await band.press({ key: 'router-settings' })
  await band.press({ key: 'router-chat-effort' })
  await $.prompt.submit({ text: REVIEW })
  await step($, 'medium')
  expect([o.models.at(-1), o.sent.at(-1)]).toEqual(['claude-opus-5-5', 'high'])
  await band.press({ key: 'router-chat-models' })
  await $.prompt.submit({ text: 'tell me the weather again' })
  await step($, 'medium')
  expect([o.models.at(-1), o.sent.at(-1)]).toEqual(['haiku', 'medium'])
  await band.unmount()
})

test('Training: a subagent the router moved logs one agent row; one whose model the main model named logs none', { timeoutMs: 20_000 }, async (engine, on) => {
  const $ = engine as any
  const batches: Array<Array<Step>> = []
  const store = new Map<string, unknown>([['features', { labels: true }]])
  wire(on, { sent: [], batches, store, tokens: 5_000, files: { '/home/.claude/routing.json': ROUTING } })
  let n = 0
  on('agent.spawn', (_: unknown, e: { model?: string }) => ({ model: e.model ?? 'inherit', agentId: `sub${++n}` }))
  await $.session.start({ cwd: '/proj', surface: 'desktop', isInteractive: true })
  await $.agent.spawn({ prompt: 'Review this diff for bugs', subagentType: 'general-purpose', parentModel: 'claude-opus-5-5', model: 'opus' })
  await $.agent.spawn({ prompt: 'find where the config is loaded, at low effort', parentModel: 'claude-opus-5-5', subagentType: 'Explore' }) // its effort is the brief's: only the model moved
  await end($)
  const rows = batches.flat().filter(x => x.sql.includes('INTO switches')).map(x => x.params ?? [])
  expect(rows.map(r => [r[5], r[6], r[8]])).toEqual([['agent', 'opus', 'haiku']])
})

test('Stats counts a turn the router sent at another effort as rerouted, once per turn', { timeoutMs: 20_000 }, async (engine, on) => {
  const $ = engine as any
  wire(on, { sent: [], tokens: 5_000, haiku: 'critique 0.95' })
  await $.session.start({ cwd: '/proj', surface: 'desktop', isInteractive: true })
  const panel = await $.ui.mount({ ...PANEL, surface: 'desktop' })
  await panel.press({ key: 'router-tab-stats' })
  const rerouted = async () => Number(/(\d+) turns?, /.exec((await panel.find({ type: 'Svg' }))?.props.source ?? '')?.[1])
  await $.prompt.submit({ text: 'please review this PR for bugs and missing edge cases' })
  await step($, 'medium') // medium asked, high sent
  await step($, 'medium') // the same turn: still one
  expect(await rerouted()).toBe(1)
})

test('Settings shows Routing Everywhere off when another session turned it off, and the Cache tab says empty only before the first reply', { timeoutMs: 20_000 }, async (engine, on) => {
  const $ = engine as any
  wire(on, { sent: [], tokens: 5_000, files: { '/home/.claude/routing.json': JSON.stringify({ mode: 'off' }) } })
  await $.session.start({ cwd: '/proj', surface: 'desktop', isInteractive: true })
  const panel = await $.ui.mount({ ...PANEL, surface: 'desktop' })
  expect(await panel.find({ type: 'Text', text: 'Nothing cached yet: this fills after the first reply.' })).toBeTruthy()
  await panel.press({ key: 'router-tab-settings' })
  expect((await panel.find({ key: 'router-global-off' }))?.props.variant).toBe('primary')
  expect((await panel.find({ key: 'router-global-on' }))?.props.variant).not.toBe('primary')
  await panel.unmount()
})

test("the step's model: a named model, then the chat's own, then a quick task's move unless the person chose; asides keep only the person's", () => {
  const haikuQuick = () => 'haiku'
  const none = () => undefined
  const at = (i: Partial<Parameters<typeof decideModel>[0]>) => decideModel({ requested: 'opus', mayMove: true, aside: false, quick: none, ...i })
  expect(at({ ask: { model: 'sonnet', sticky: false } })).toEqual({ model: 'sonnet', asked: 'sonnet', base: undefined })
  expect(at({ ask: { model: 'opus', sticky: false }, picked: { model: 'haiku', by: 'auto' }, quick: haikuQuick }).model).toBeUndefined() // "use opus" keeps Opus
  expect(at({ picked: { model: 'sonnet', by: 'auto' } })).toEqual({ model: 'sonnet', asked: undefined, base: 'sonnet' })
  expect(at({ picked: { model: 'sonnet', by: 'auto' }, quick: haikuQuick }).model).toBe('haiku')
  expect(at({ picked: { model: 'sonnet', by: 'you' }, quick: haikuQuick }).model).toBe('sonnet')
  expect(at({ picked: { model: null, by: null, from: 'sonnet' } }).base).toBe('sonnet') // after an undo: the model before the move
  expect(at({ picked: { model: 'opus', by: 'auto' } }).model).toBeUndefined() // the chat's own model is the step's
  expect(at({ mayMove: false, quick: haikuQuick }).model).toBeUndefined()
  expect(at({ aside: true, picked: { model: 'sonnet', by: 'auto' }, quick: haikuQuick }).model).toBeUndefined()
  expect(at({ aside: true, picked: { model: 'sonnet', by: 'you' } }).model).toBe('sonnet')
})

test("the step's effort: subagent, probe or auto effort, then the chat's pick, a named effort, a nudge; each with its why", () => {
  const cfg = { ...BUILTIN, main: { ...BUILTIN.main, effort: 'medium' } }
  const auto = { on: true, mine: false, cls: null, model: 'opus', unhappy: 0, adjust: 0, cfg }
  const range = EFFORT_RANGE
  const at = (i: Partial<EffortIn>, a: Partial<EffortIn['auto']> = {}) => decideEffort({ requested: 'high', isSubagent: false, aside: false, nudge: false, ...i, auto: { ...auto, ...a } })
  const rows: Array<[ReturnType<typeof at>, string | undefined, string, string?]> = [
    [at({ isSubagent: true, agentEffort: 'low' }), 'low', 'agent'],
    [at({ isSubagent: true }), 'high', 'as-is'],
    [at({ probe: 'xhigh' }), 'xhigh', 'probe'],
    [at({}), 'medium', 'class', 'medium'],
    [at({}, { unhappy: 2 }), 'high', 'unhappy', 'high'],
    [at({}, { adjust: -1 }), 'low', 'adjust', 'medium'],
    [at({}, { on: false }), 'high', 'as-is', ''],
    [at({}, { mine: true }), 'high', 'as-is', ''],
    [at({ pick: 'xhigh' }), 'xhigh', 'pick', ''],
    [at({ pick: 'xhigh', aside: true }), 'high', 'as-is', ''],
    [at({ aside: true }), 'high', 'as-is', ''],
    [at({}, { adjust: 1, unhappy: 2 }), 'xhigh', 'adjust', 'high'],
    [at({ pick: 'xhigh', asked: 'low' }), 'low', 'asked', ''],
    [at({ asked: 'max', nudge: true }), 'low', 'nudge', 'medium'],
    [at({ requested: undefined, asked: 'max', nudge: true }), undefined, 'as-is'],
    // the effort pause (auto off, the last effort held): no change at all, so no cache rewrite (review 2026-12-10)
    [at({ held: 'xhigh' }, { on: false }), 'xhigh', 'held', ''],
    [at({ held: 'xhigh', nudge: true }, { on: false }), 'xhigh', 'nudge', ''], // a nudge keeps the held effort, not low
    [at({ held: 'xhigh', pick: 'low' }, { on: false }), 'low', 'pick', ''], // your own pick still wins
    [at({ held: 'xhigh', asked: 'max' }, { on: false }), 'max', 'asked', ''], // and so do your words
    [at({ held: 'xhigh' }, { on: false, mine: true }), 'high', 'as-is', ''], // an effort you set in the app stays yours
    [at({ held: 'low' }, { on: false }), 'medium', 'held', ''], // never held below what the task needs (review 2026-12-11)
    [at({ held: 'low' }, { on: false, cls: 'security-review' }), turnEffort('security-review', cfg, 'opus'), 'held', ''], // a floor class
    [at({ held: 'max' }, { on: false, cls: 'security-review' }), 'max', 'held', ''], // above it: kept, no rewrite
    // the allowed efforts (owner, 2026-12-29) bind the router and subagents ...
    [at({ range }, { cls: 'rare-hard' }), 'high', 'class', 'high'],
    [at({ range }, { cls: 'rare-hard', unhappy: 4 }), 'high', 'unhappy', 'high'],
    [at({ range }, { cls: 'rare-hard', adjust: 1 }), 'high', 'adjust', 'high'],
    [at({ range, held: 'max' }, { on: false }), 'high', 'held', ''],
    [at({ range, isSubagent: true, agentEffort: 'max' }), 'high', 'agent'],
    [at({ range, isSubagent: true, requested: 'xhigh' }), 'high', 'agent'], // inherited from the app's picker
    [at({ range, isSubagent: true, requested: '32000' }), '32000', 'as-is'], // a thinking budget
    [at({ range: { min: 'medium', max: 'high' }, isSubagent: true, agentEffort: 'low' }), 'medium', 'agent'],
    // ... never what you set yourself
    [at({ range, pick: 'max' }), 'max', 'pick', ''],
    [at({ range, asked: 'xhigh' }), 'xhigh', 'asked', 'medium'],
    [at({ range, requested: 'xhigh' }, { mine: true }), 'xhigh', 'as-is', ''],
  ]
  for (const [d, effort, why, target] of rows) expect([d.effort, d.why, d.autoTarget]).toEqual([effort, why, target])
})

test('the effort range: low to high unless a sound one is stored, one end pulls the other along, arrows stop at its ends', () => {
  expect(EFFORT_RANGE).toEqual({ min: 'low', max: 'high' })
  for (const bad of [undefined, null, {}, { min: 'low' }, { min: 'max', max: 'low' }, { min: 'x', max: 'high' }]) expect(effortRangeOf(bad)).toEqual(EFFORT_RANGE)
  expect(effortRangeOf({ min: 'medium', max: 'max' })).toEqual({ min: 'medium', max: 'max' })
  expect(moveRange(EFFORT_RANGE, 'max', 'max')).toEqual({ min: 'low', max: 'max' })
  expect(moveRange({ min: 'high', max: 'max' }, 'max', 'medium')).toEqual({ min: 'medium', max: 'medium' })
  expect(moveRange({ min: 'low', max: 'medium' }, 'min', 'high')).toEqual({ min: 'high', max: 'high' })
  expect([inRange('xhigh', EFFORT_RANGE), inRange('medium', EFFORT_RANGE), inRange('max')]).toEqual(['high', 'medium', 'max'])
  // from your own pick above the range: up stays put, down comes back inside
  expect([shiftEffort('max', 1, EFFORT_RANGE), shiftEffort('max', -1, EFFORT_RANGE), shiftEffort('high', 1, EFFORT_RANGE), shiftEffort('high', -1, EFFORT_RANGE)]).toEqual(['max', 'high', 'high', 'medium'])
})

const DEEP = 'Do a deep research of side jobs I could run online' // rare-hard: Opus xhigh, with a Fable tip

test('Settings > Efforts: out of the box nothing the router picks runs above high; Extra high allowed, it does, in later sessions too (owner, 2026-12-29)', { timeoutMs: 20_000 }, async (engine, on) => {
  const $ = engine as any
  const sent: Array<unknown> = []
  const store = new Map<string, unknown>()
  wire(on, { shipped: true, sent, store, tokens: 5_000 })
  on('ui.toast', () => ({ value: undefined }))
  on('agent.spawn', (_: unknown, e: { model?: string }) => ({ model: e.model ?? 'inherit', agentId: 'sub1' }))
  await $.session.start({ cwd: '/proj', surface: 'desktop', isInteractive: true })
  const band = await mountBoth($, { ...BAND, surface: 'desktop' })
  await $.prompt.submit({ text: DEEP })
  await step($, 'medium')
  await $.agent.spawn({ prompt: 'look around', subagentType: 'general-purpose', parentModel: 'claude-opus-5-5' })
  await step($, 'max', 'sub1') // a subagent on the app's own max
  expect(sent).toEqual(['high', 'high'])
  expect(JSON.stringify(await band.find({ key: 'router-arrow-up-why' }))).toContain('Already the highest allowed effort')
  await band.press({ key: 'router-settings' })
  expect((await band.find({ key: 'router-range-min-low' }))?.props.variant).toBe('primary')
  expect((await band.find({ key: 'router-range-max-high' }))?.props.variant).toBe('primary')
  expect(await band.find({ key: 'router-effort-xhigh' })).toBeFalsy() // this chat's row offers only the allowed ones
  await band.press({ key: 'router-range-max-xhigh' })
  expect(store.get('efforts')).toEqual({ min: 'low', max: 'xhigh' })
  expect(await band.find({ key: 'router-effort-xhigh' })).toBeTruthy()
  await step($, 'medium')
  expect(sent.at(-1)).toBe('xhigh')
  await band.unmount()
})

test("ultrathink's subagents and a stored range: yours run as set, and the range is read back at the start", { timeoutMs: 20_000 }, async (engine, on) => {
  const $ = engine as any
  const sent: Array<unknown> = []
  wire(on, { shipped: true, sent, tokens: 5_000, store: new Map<string, unknown>([['efforts', { min: 'low', max: 'medium' }]]) })
  on('agent.spawn', (_: unknown, e: { model?: string }) => ({ model: e.model ?? 'inherit', agentId: 'sub1' }))
  await $.session.start({ cwd: '/proj', surface: 'desktop', isInteractive: true })
  await $.prompt.submit({ text: DEEP })
  await step($, 'medium')
  await $.prompt.submit({ text: 'ultrathink about the billing design' })
  await $.agent.spawn({ prompt: 'look around', subagentType: 'general-purpose', parentModel: 'claude-opus-5-5' })
  await step($, 'max', 'sub1')
  expect(sent).toEqual(['medium', 'max'])
})

test('Settings > Fable tips: off out of the box, a Fable task offers Opus at most; on, it offers Fable; off again, the tip goes (owner, 2026-12-29)', { timeoutMs: 20_000 }, async (engine, on) => {
  const $ = engine as any
  const store = new Map<string, unknown>()
  const opts = { shipped: true, sent: [] as Array<unknown>, store, model: 'claude-sonnet-5-5', files: { '/home/.claude/routing.json': FABLE_TIP } }
  wire(on, opts)
  await $.session.start({ cwd: '/proj', surface: 'desktop', isInteractive: true })
  const band = await mountBoth($, { ...BAND, surface: 'desktop' })
  const tip = (model: string) => band.find({ type: 'Text', text: new RegExp(`${model} fits this task better`) })
  await $.prompt.submit({ text: DEEP })
  expect(await tip('Opus')).toBeTruthy() // from Sonnet the step up is still offered
  expect(await tip('Fable')).toBeFalsy()
  opts.model = 'claude-opus-5-5'
  await $.session.end({ reason: 'clear', sessionId: 'sess-1', resume: { sessionId: 'sess-1' } })
  await $.prompt.submit({ text: DEEP })
  expect(await tip('')).toBeFalsy() // on Opus: nothing to offer
  await band.press({ key: 'router-settings' })
  expect((await band.find({ key: 'router-f-fable-off' }))?.props.variant).toBe('primary')
  await band.press({ key: 'router-f-fable-on' })
  expect((store.get('features') as { fable: boolean }).fable).toBe(true)
  await $.session.end({ reason: 'clear', sessionId: 'sess-1', resume: { sessionId: 'sess-1' } })
  await $.prompt.submit({ text: DEEP })
  expect(await tip('Fable')).toBeTruthy()
  await band.press({ key: 'router-f-fable-off' })
  expect(await tip('Fable')).toBeFalsy()
  await band.unmount()
})

for (const [fable, model, offered] of [[false, 'opus', 'nothing'], [true, 'opus', 'Fable'], [false, 'sonnet', 'Opus']] as const) {
  test(`the session check that finds Fable work: Fable tips ${fable ? 'on' : 'off'}, a ${model} chat is offered ${offered}`, { timeoutMs: 20_000 }, async (engine, on) => {
    const $ = engine as any
    wire(on, { shipped: true, sent: [], model: `claude-${model}-5-5`, haiku: 'fable 0.9 same', tokens: 40_000, write: 40_000, ownClock: true, store: new Map<string, unknown>([['features', { fable }]]) })
    const clock = mock.clock(on, { now: 1_000 })
    on('tool.call', () => ({ result: { content: 'ok' } }))
    on('session.messages', () => ({ value: ['set up the release pipeline for the app', 'add the staging job', 'add the deploy job'].map(text => ({ role: 'user', text, toolUses: [] })) }))
    await $.session.start({ cwd: '/proj', surface: 'desktop', isInteractive: true })
    const band = await mountBoth($, { ...BAND, surface: 'desktop' })
    await step($, 'medium')
    await $.tool.call({ tool: 'ExitPlanMode', plan: 'ship it' })
    await clock.advance(600)
    expect(Boolean(await band.find({ type: 'Text', text: new RegExp(`${offered} fits it better`) }))).toBe(offered !== 'nothing')
    expect(Boolean(await band.find({ key: 'router-switch' }))).toBe(offered !== 'nothing')
    await band.unmount()
  })
}

test("a chat's routing mode switches the router, auto effort and model routing", () => {
  expect((['off', 'effort', 'models', 'both'] as const).map(modeSwitches)).toEqual([
    { isOn: false, autoEffort: true, routeModels: true },
    { isOn: true, autoEffort: true, routeModels: false },
    { isOn: true, autoEffort: false, routeModels: true },
    { isOn: true, autoEffort: true, routeModels: true },
  ])
})

test("keep awake resolves this chat's pick over Everywhere; Everywhere's missing switches are on, training and Fable tips off", () => {
  expect([resolveAwake(null, true), resolveAwake(null, false), resolveAwake(true, false), resolveAwake(false, true)]).toEqual([true, false, true, false])
  expect(everywhereOf({})).toEqual({ autoSwitch: true, sizing: true, pastes: true, awake: true, labels: false, fable: false })
  expect(everywhereOf({ awake: false, labels: true, idle: true } as any)).toEqual({ autoSwitch: true, sizing: true, pastes: true, awake: false, labels: true, fable: false }) // an old key is dropped
})

test("a resumed chat gets its own compact point back, and /clear starts the new chat on Claude Code's", { timeoutMs: 20_000 }, async (engine, on) => {
  const $ = engine as any
  wire(on, { sent: [], tokens: 5_000, store: new Map<string, unknown>([['chat:sess-1', { compactAt: 150_000 }]]) })
  on('ui.toast', () => ({ value: undefined }))
  await $.session.start({ cwd: '/proj', surface: 'desktop', isInteractive: true })
  const panel = await $.ui.mount({ ...PANEL, surface: 'desktop' })
  await panel.press({ key: 'router-tab-settings' })
  expect(await panel.find({ type: 'Text', text: '150K' })).toBeTruthy()
  await $.session.end({ reason: 'clear', sessionId: 'sess-1', resume: { sessionId: 'sess-1' } })
  expect(await panel.find({ type: 'Text', text: /^Auto: / })).toBeTruthy()
  await panel.unmount()
})

// Effort, by precedence: words in the prompt > this chat's pick > the picker moved by you > auto (the task's class).
// Each row: what is set, then the effort the next request runs at and the effort the band shows between its arrows.
const REVIEW = 'please review this PR for bugs and missing edge cases'
const EFFORT_TABLE: Array<{ name: string; store?: Array<[string, unknown]>; run: ($: any, band: any) => Promise<void>; sent: string; shown: string }> = [
  { name: 'auto: the class sets it', run: async $ => { await $.prompt.submit({ text: REVIEW }); await step($, 'medium') }, sent: 'high', shown: 'high' },
  { name: "this chat's pick beats auto", run: async ($, band) => { await band.press({ key: 'router-settings' }); await band.press({ key: 'router-effort-medium' }); await $.prompt.submit({ text: REVIEW }); await step($, 'medium') }, sent: 'medium', shown: 'medium' },
  { name: 'the picker moved by you beats auto', run: async $ => { await $.prompt.submit({ text: REVIEW }); await step($, 'medium'); await step($, 'low') }, sent: 'low', shown: 'low' },
  { name: "words in the prompt beat this chat's pick", run: async ($, band) => { await band.press({ key: 'router-settings' }); await band.press({ key: 'router-effort-medium' }); await $.prompt.submit({ text: `${REVIEW}, use low effort` }); await step($, 'medium') }, sent: 'low', shown: 'low' },
  { name: "a resumed chat keeps its pick", store: [['chat:sess-1', { effort: 'xhigh' }]], run: async $ => { await $.prompt.submit({ text: REVIEW }); await step($, 'medium') }, sent: 'xhigh', shown: 'xhigh' },
  { name: 'auto keeps routing after a compaction', run: async $ => { await $.prompt.submit({ text: REVIEW }); await step($, 'medium'); await $.session.compact({ trigger: 'manual', messages: [{ role: 'user', text: 'summary', toolUses: [] }] }); await step($, 'medium') }, sent: 'high', shown: 'high' },
]
for (const row of EFFORT_TABLE) {
  test(`effort table: ${row.name} -> runs ${row.sent}, the band shows ${row.shown}`, { timeoutMs: 20_000 }, async (engine, on) => {
    const $ = engine as any
    const sent: Array<unknown> = []
    wire(on, { sent, tokens: 5_000, haiku: 'critique 0.95', store: new Map<string, unknown>(row.store ?? []) })
    on('ui.toast', () => ({ value: undefined }))
    on('session.compact', () => ({ messages: [{ role: 'user', text: 'summary', toolUses: [] }] }))
    await $.session.start({ cwd: '/proj', surface: 'desktop', isInteractive: true })
    const band = await mountBoth($, { ...BAND, surface: 'desktop' })
    await row.run($, band)
    expect(sent.at(-1)).toBe(row.sent)
    expect(await band.find({ type: 'Text', text: row.shown })).toBeTruthy()
    expect(await band.find({ key: 'router-arrow-up' })).toBeTruthy()
    await band.unmount()
  })
}
