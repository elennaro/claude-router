import { atom, read, update } from 'claude-code'
import type { EngineInterface } from 'claude-code'

import type { Features } from '../types'
import { AWAKE_DEFAULT_HOURS, AWAKE_HOURS, EFFORT_RANGE, type EffortRange, effortRangeOf } from './policy'

// Keep awake (this chat's and Everywhere's), the other Everywhere switches, this chat's compact point and the saved per-chat prefs:
// the one place that reads, resolves, saves and follows them. (Routing mode and effort pick resolve in register.tsx for now: step 3.)
// Precedence: this chat's own pick > Everywhere. Everywhere lives in the plugin store every session shares; this chat's
// picks live under chat:<session id>, so a restart, a resume or a plugin reload puts them back.
// Engine rules shape this file: a module reads and writes only atoms declared in it, and passes $ only as the first
// argument of a plain function call. So the settings' atoms live here, other modules read them through these functions,
// and functions that can change keep awake's resolved value return true then: the caller re-arms its timer.
// (This chat's effort pick lives on the chat atom, with its model, in register.tsx; it is saved through keepPrefs.)

const FEATURES_ON: Features = { autoSwitch: true, sizing: true, pastes: true, awake: true, labels: false, fable: false } // labels: training data stays off until switched on; fable: no Fable tips for now (owner, 2026-12-29)
const features = atom({ plugin: 'router', key: 'features' } as const, FEATURES_ON) // the Everywhere switches
const units = atom({ plugin: 'router', key: 'units' } as const, 'usd' as 'usd' | 'plan')
const awakeHours = atom({ plugin: 'router', key: 'awakeHours' } as const, AWAKE_DEFAULT_HOURS)
const efforts = atom({ plugin: 'router', key: 'efforts' } as const, EFFORT_RANGE)
const chatAwake = atom({ plugin: 'router', key: 'chatAwake' } as const, null as boolean | null) // this chat's own keep awake; null: as Everywhere
const compactAt = atom({ plugin: 'router', key: 'compactAt' } as const, null as number | null) // this chat's own compact point; null: Claude Code's

/** The Everywhere switches as this session last read them. */
export function everywhere($: EngineInterface): Promise<Features> { return read($, features) }
/** Dollars or plan percent, Everywhere. */
export function unitsSetting($: EngineInterface): Promise<'usd' | 'plan'> { return read($, units) }
/** How long keep awake keeps an idle chat warm, Everywhere. */
export function awakeHoursSetting($: EngineInterface): Promise<number> { return read($, awakeHours) }
/** The efforts the router and subagents may run at, Everywhere. */
export function effortRange($: EngineInterface): Promise<EffortRange> { return read($, efforts) }
/** This chat's own compact point; null: Claude Code's. */
export function compactAtSetting($: EngineInterface): Promise<number | null> { return read($, compactAt) }

/** Dollars or plan percent, for this session and every later one. */
export async function setUnits($: EngineInterface, u: 'usd' | 'plan') {
  await update($, units, () => u)
  await $.store.set('units', u)
}

/** How long keep awake keeps an idle chat warm, for this session and every later one. */
export async function setAwakeHours($: EngineInterface, h: number) {
  await update($, awakeHours, () => h)
  await $.store.set('awakeHours', h)
}

/** The allowed efforts, for this session and every later one. */
export async function setEffortRange($: EngineInterface, range: EffortRange) {
  await update($, efforts, () => range)
  await $.store.set('efforts', range)
}

export type ChatMode = 'off' | 'effort' | 'models' | 'both'
// last: the main chat's last step, so a restart or a plugin reload picks keep awake up where it was (owner case 2026-11-29)
type ChatPrefs = { mode?: ChatMode | null; awake?: boolean | null; compactAt?: number | null; effort?: string | null; growth?: number; last?: { at: number; since: number; ctx: number; model: string } }
const CHATS_KEPT = 50 // sessions; older ones are dropped
const hasSession = (session: string) => !!session && session !== 'session' // before session.start nothing is saved

/** Keep awake for a chat: its own pick when it has one, else Everywhere. */
export const resolveAwake = (own: boolean | null, everywhere: boolean): boolean => own ?? everywhere

/** Everywhere's switches as stored; a missing switch takes its FEATURES_ON default, an unknown key is dropped. */
export const everywhereOf = (kept: Partial<Features>): Features =>
  Object.fromEntries(Object.entries(FEATURES_ON).map(([k, on]) => [k, kept[k as keyof Features] ?? on])) as Features

/** This chat's saved prefs ({} when none or the store fails). */
export async function savedPrefs($: EngineInterface, session: string): Promise<ChatPrefs> {
  return ((await $.store.get(`chat:${session}`).catch(() => undefined)) ?? {}) as ChatPrefs
}

/** Saves part of this chat's prefs; the store keeps the last CHATS_KEPT chats. A broken store only costs them after a restart. */
export async function keepPrefs($: EngineInterface, session: string, patch: ChatPrefs) {
  if (!hasSession(session)) return
  try {
    // a plain read: if it fails, nothing is written (a failed read taken as {} would wipe the saved prefs)
    await $.store.set(`chat:${session}`, { ...(((await $.store.get(`chat:${session}`)) ?? {}) as ChatPrefs), ...patch })
    const index = (((await $.store.get('chats')) as Array<string> | undefined) ?? []).filter(id => id !== session)
    index.push(session)
    for (const id of index.splice(0, Math.max(0, index.length - CHATS_KEPT))) await $.store.delete(`chat:${id}`)
    await $.store.set('chats', index)
  } catch { /* a full or broken store only costs the settings after a restart */ }
}

/** Puts this chat's saved keep awake and compact point back on their atoms; returns all its prefs for the rest (effort, mode, growth). */
export async function restorePrefs($: EngineInterface, session: string): Promise<ChatPrefs> {
  const p = await savedPrefs($, session)
  if (typeof p.awake === 'boolean') await update($, chatAwake, () => p.awake ?? null)
  if (typeof p.compactAt === 'number') await update($, compactAt, () => p.compactAt ?? null)
  return p
}

/** A new chat in this session (/clear): its own keep awake and compact point start over; the old chat's stay saved for a resume. */
export async function forgetPrefs($: EngineInterface) {
  await update($, chatAwake, () => null)
  await update($, compactAt, () => null)
}

/** Keep awake as the UI shows it: the resolved value and this chat's own pick (null: as Everywhere). */
export async function awakeSetting($: EngineInterface): Promise<{ isOn: boolean; own: boolean | null }> {
  const own = await read($, chatAwake)
  return { isOn: resolveAwake(own, (await read($, features)).awake), own }
}

/**
 * Whether a keep-awake nudge may go now. A copy of this module still running after a reload (an update) keeps its own
 * atoms, and the store is what every copy shares: either saying off wins (owner case 2026-11-28).
 */
export async function mayNudge($: EngineInterface, session: string): Promise<boolean> {
  if (!(await awakeSetting($)).isOn) return false
  const kept = (await $.store.get('features').catch(() => undefined)) as Partial<Features> | undefined
  return resolveAwake((await savedPrefs($, session)).awake ?? null, kept?.awake ?? true)
}

/** This chat's own keep awake: on, off, or null to follow Everywhere. The caller re-arms. */
export async function setOwnAwake($: EngineInterface, session: string, isOn: boolean | null) {
  await update($, chatAwake, () => isOn)
  await keepPrefs($, session, { awake: isOn })
}

/** An Everywhere switch, for this session and every later one. Switched from this chat, keep awake follows it here too: returns true then (re-arm). */
export async function setEverywhere($: EngineInterface, session: string, k: keyof Features, on: boolean): Promise<boolean> {
  const next = { ...(await read($, features)), [k]: on }
  await update($, features, (): Features => next)
  await $.store.set('features', next)
  if (k !== 'awake') return false
  await setOwnAwake($, session, null)
  return true
}

/**
 * Reads the Everywhere switches another session may have changed (owner case 2026-12-03: keep awake turned on in one
 * chat stayed off in the rest). Only a change redraws. Returns true when keep awake's resolved value changed (re-arm).
 */
export async function followEverywhere($: EngineInterface): Promise<boolean> {
  const f = everywhereOf(((await $.store.get('features').catch(() => undefined)) ?? {}) as Partial<Features>)
  const was = await read($, features)
  if ((Object.keys(f) as Array<keyof Features>).some(k => f[k] !== was[k])) await update($, features, () => f)
  const u = (await $.store.get('units').catch(() => undefined)) === 'plan' ? 'plan' : 'usd'
  if (u !== (await read($, units))) await update($, units, () => u)
  const stored = Number(await $.store.get('awakeHours').catch(() => undefined))
  const h = AWAKE_HOURS.includes(stored) ? stored : AWAKE_DEFAULT_HOURS
  if (h !== (await read($, awakeHours))) await update($, awakeHours, () => h)
  const range = effortRangeOf(await $.store.get('efforts').catch(() => undefined))
  const old = await read($, efforts)
  if (range.min !== old.min || range.max !== old.max) await update($, efforts, () => range)
  const own = await read($, chatAwake)
  return resolveAwake(own, f.awake) !== resolveAwake(own, was.awake)
}

/** This chat's own compact point; null: Claude Code's. */
export async function setOwnCompactAt($: EngineInterface, session: string, at: number | null) {
  await update($, compactAt, () => at)
  await keepPrefs($, session, { compactAt: at })
}

