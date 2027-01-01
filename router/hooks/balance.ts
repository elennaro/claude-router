// Which outside service should take the next job: what is left of each plan's limits, read from each vendor's own CLI
// (no model call, no key read), against the time until the limit resets.
import type { EngineInterface } from 'claude-code'
import { type AgentName, type Env, type OutsideTable, type Role, codexBin } from './outside'

const WEEK_H = 168, FIVE_H = 5
const MIN_LEFT = 5 // a service with this percent or less left in any window gets no new job

export type Limit = { hours: number; left: number; resetsAt?: number } // left: percent; resetsAt: ms, absent when the window has not started
export type Limits = Array<Limit> | undefined // undefined: could not be read, never a guess

// `codex app-server` tells the limits, but only while its stdin stays open, and a mod's child gets its input closed at
// once: node holds it. Prints the limits alone (the full answer names the account). Run as: node -e CODEX_LIMITS <codex argv>.
export const CODEX_LIMITS = "const c=require('node:child_process').spawn(process.argv[1],[...process.argv.slice(2),'app-server'],{stdio:['pipe','pipe','ignore']});const say=m=>c.stdin.write(JSON.stringify(m)+'\\n');const end=n=>{c.stdin.end();c.kill();process.exit(n)};c.on('error',()=>process.exit(1));setTimeout(()=>end(1),15000);require('node:readline').createInterface({input:c.stdout}).on('line',l=>{let m;try{m=JSON.parse(l)}catch{return}if(m.id===1){say({method:'initialized'});say({id:2,method:'account/rateLimits/read'})}if(m.id===2){const r=m.result?.rateLimits;process.stdout.write(JSON.stringify([r?.primary,r?.secondary]),()=>end(0))}});say({id:1,method:'initialize',params:{clientInfo:{name:'claude_router',version:'1'}}})"

const isPct = (n: unknown): n is number => typeof n === 'number' && n >= 0 && n <= 100
const known = (l: Array<Limit>): Limits => (l.some(x => x.hours === WEEK_H) ? l : undefined) // no weekly number, no advice

export function parseCodex(text: string): Limits {
  let windows: unknown
  try { windows = JSON.parse(text) } catch { return undefined }
  if (!Array.isArray(windows)) return undefined
  return known((windows as Array<{ usedPercent?: unknown; windowDurationMins?: number; resetsAt?: number } | null>).flatMap(w =>
    w && isPct(w.usedPercent) && w.windowDurationMins ? [{ hours: w.windowDurationMins / 60, left: 100 - w.usedPercent, resetsAt: w.resetsAt ? w.resetsAt * 1000 : undefined }] : []))
}

// `agy usage` prints "<group>\t<window> Limit Remaining\t97%\t<ISO reset or nothing>"; only the Gemini group is ours.
export function parseAgy(text: string): Limits {
  return known(text.split(/\r?\n/).flatMap(line => {
    const m = /^Gemini Models\t(Weekly|Five Hour) Limit Remaining\t(\d+(?:\.\d+)?)%(?:\t(\S*))?/.exec(line)
    if (!m || !isPct(Number(m[2]))) return []
    const at = Date.parse(m[3] ?? '')
    return [{ hours: m[1] === 'Weekly' ? WEEK_H : FIVE_H, left: Number(m[2]), resetsAt: Number.isFinite(at) ? at : undefined }]
  }))
}

export async function readLimits($: EngineInterface, v: Env): Promise<Record<AgentName, Limits>> {
  const out = (argv: Array<string>) => $.process.run(argv, { stdin: '', timeoutMs: 20_000 }).then(r => (r.exitCode === 0 ? r.stdout : ''), () => '')
  const [codex, antigravity] = await Promise.all([out(['node', '-e', CODEX_LIMITS, ...codexBin(v)]), out(['agy', 'usage'])])
  return { codex: parseCodex(codex), antigravity: parseAgy(antigravity) }
}

// Claude's own windows, as Claude Code reports them (nothing on an API key)
export function claudeLimits(got: ReadonlyArray<{ kind: string; percentUsed: number; resetsAt?: string }> | undefined): Limits {
  const hours: Record<string, number> = { seven_day: WEEK_H, five_hour: FIVE_H }
  return known((got ?? []).flatMap(w => (hours[w.kind] && isPct(w.percentUsed) ? [{ hours: hours[w.kind]!, left: 100 - w.percentUsed, resetsAt: w.resetsAt ? Date.parse(w.resetsAt) : undefined }] : [])))
}

const windowOf = (l: Limits, hours: number) => l?.find(x => x.hours === hours)
// percent of the week still to come; a week that has not started is whole
const weekToGo = (w: Limit, now: number) => (w.resetsAt === undefined ? 100 : Math.min(100, Math.max(1, ((w.resetsAt - now) / 3_600_000 / WEEK_H) * 100)))

export type Advice = { service: AgentName | 'claude' | 'unknown'; role: Role; family?: string; effort?: string; why: string }

// The service with more left for the time until its reset goes first; a tie goes to Codex.
export function advise(role: Role, limits: Record<AgentName, Limits>, table: OutsideTable, now: number): Advice {
  const all = (['codex', 'antigravity'] as const).filter(n => table[n]?.[role])
  const rows = all.flatMap(name => {
    const week = windowOf(limits[name], WEEK_H)
    return week ? [{ name, week, toGo: weekToGo(week, now), isOpen: limits[name]!.every(l => l.left > MIN_LEFT) }] : []
  })
  const unread = all.filter(n => !limits[n]).map(n => `${n}'s limits are unknown`)
  const open = rows.filter(r => r.isOpen).sort((a, b) => b.week.left / b.toGo - a.week.left / a.toGo)
  const said = [...rows.map(r => `${r.name} has ${Math.round(r.week.left)}% left with ${Math.round(r.toGo)}% of its week to go${r.isOpen ? '' : `, and ${MIN_LEFT}% or less in a window`}`), ...unread].join('; ')
  const best = open[0]
  if (best) return { service: best.name, role, family: table[best.name]![role]!.family, effort: table[best.name]![role]!.effort, why: said }
  return { service: unread.length || !all.length ? 'unknown' : 'claude', role, why: said || `no outside service has the role "${role}" in routing.json` }
}

// The tool's answer: always the same keys, so a script can check it.
export function report(advice: Advice, limits: Record<AgentName | 'claude', Limits>, running: Record<AgentName, number>, now: number): string {
  const iso = (ms?: number) => (ms === undefined ? 'unknown' : new Date(ms).toISOString())
  const row = (l: Limits) => {
    const week = windowOf(l, WEEK_H), five = windowOf(l, FIVE_H)
    return { week_left_pct: week?.left ?? 'unknown', week_resets: iso(week?.resetsAt), five_hour_left_pct: five?.left ?? 'unknown', five_hour_resets: iso(five?.resetsAt) }
  }
  return JSON.stringify({
    pick: { service: advice.service, role: advice.role, family: advice.family ?? 'unknown', effort: advice.effort ?? 'unknown', why: advice.why },
    codex: { ...row(limits.codex), read: 'now', running_in_this_session: running.codex },
    antigravity: { ...row(limits.antigravity), read: 'now', running_in_this_session: running.antigravity },
    claude: { ...row(limits.claude), read: 'at the last report to this session' },
    at: new Date(now).toISOString(),
  }, null, 1)
}
