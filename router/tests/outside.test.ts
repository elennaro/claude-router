import { expect, test } from 'claude-code/testing'

import { claudeFamily, cmpVersion, fitEffort, isSanePrices, newestAgy, newestCodex, parsePrices, versionIn } from '../hooks/latest'
import { DELETE_RULE, KEYS_RULE, agyModels, env, runAgy, runCodex, timeRule } from '../hooks/outside'
import { BUILTIN, BUILTIN_PRICE, classifyByRules, explicitAsk, isContinuation, merge } from '../hooks/policy'

// The shape `codex debug models` writes to ~/.codex/models_cache.json (fields trimmed).
const CODEX_CACHE = {
  fetched_at: '2026-11-18T09:31:29Z',
  models: [
    { slug: 'gpt-6.2-sol', visibility: 'list', supported_reasoning_levels: [{ effort: 'low' }, { effort: 'high' }, { effort: 'ultra' }] },
    { slug: 'gpt-6.1-sol', visibility: 'list', supported_reasoning_levels: [{ effort: 'high' }] },
    { slug: 'gpt-6-astra', visibility: 'list', supported_reasoning_levels: [{ effort: 'high' }] },
    { slug: 'gpt-6.2-astra', visibility: 'list', supported_reasoning_levels: [{ effort: 'high' }] },
    { slug: 'gpt-6.3-astra', visibility: 'list', supported_reasoning_levels: [{ effort: 'low' }, { effort: 'high' }, { effort: 'persistent' }] },
    { slug: 'gpt-6-luna', visibility: 'list', supported_reasoning_levels: [{ effort: 'low' }, { effort: 'max' }] },
    { slug: 'gpt-5.6-luna', visibility: 'list', supported_reasoning_levels: [{ effort: 'low' }] },
    { slug: 'gpt-reserve', visibility: 'hide', supported_reasoning_levels: [] },
    { slug: 'gpt-7-sol', visibility: 'hide', supported_reasoning_levels: [] }, // hidden: never picked, however new
    { slug: 'codex-auto-review', visibility: 'hide' },
  ],
}

const AGY = [
  'Fetching available models...',
  'gemini-4-argon-medium\tGemini 4 Argon (Medium)',
  'gemini-4-argon-high\tGemini 4 Argon (High)',
  'gemini-4-hydrogen-high\tGemini 4 Hydrogen (High)',
  'gemini-4-hydrogen-xhigh\tGemini 4 Hydrogen (XHigh)',
  'gemini-helium-medium\tGemini Helium (Medium)',
  'gemini-helium-high\tGemini Helium (High)',
  'gemini-3.8-flash-low\tGemini 3.8 Flash (Low)',
  'gemini-3.10-flash-low\tGemini 3.10 Flash (Low)',
  'gemini-pro-orchestrator-g1-pro\tOrchestrator (Argon)',
  'claude-opus-5-5-high\tClaude Opus 5.5 (High)',
].join('\n')

// first in the file: the answer slot counts up across calls (module state), and this test reads slot 5
test('Codex runs read-only with the standard flags, web search, the unelevated Windows sandbox, the brief on stdin', async () => {
  const runs: Array<{ argv: Array<string>; stdin?: string }> = []
  const files: Record<string, string> = {}
  const { $ } = host(async (argv, o) => { // only what runCodex touches
    runs.push({ argv, stdin: o.stdin })
    files[argv[argv.indexOf('-o') + 1]!] = 'looks fine'
    return { exitCode: 0, stdout: '', stderr: '' }
  }, {
    store: { get: async () => 4, set: async () => undefined },
    fs: { write: async (p: string, t: string) => { files[p] = t }, read: async (p: string) => files[p] ?? '' },
  })
  const v = { home: '/home', windows: true, npmRoot: '/appdata/npm/node_modules' }
  const a = await runCodex($ as any, v, { family: 'sol', effort: 'high' } as any, { role: 'review', brief: 'check it', dir: '/proj' }, { sol: { slug: 'gpt-6.2-sol', version: '6.2', efforts: ['low', 'high'] } } as any)
  expect(a).toEqual({ text: 'looks fine', model: 'gpt-6.2-sol', effort: 'high' })
  expect(runs[0]!.argv).toEqual([
    'node', '/appdata/npm/node_modules/@openai/codex/bin/codex.js', 'exec', '--ephemeral', '--disable', 'plugins', '-s', 'read-only', '--skip-git-repo-check',
    '-m', 'gpt-6.2-sol', '-c', 'model_reasoning_effort=high', '-c', 'web_search="live"', '-c', 'windows.sandbox="unelevated"',
    '-C', '/proj', '-o', '/home/.claude/router/codex/answer-5.md', '-',
  ])
  expect(runs[0]!.stdin).toBe(`${KEYS_RULE}\n${timeRule(20)}\n\ncheck it`)
  expect(files['/home/.claude/router/codex/answer-5.md']).toBe('') // nothing stays on disk
})

test('every job opens with the rule that keys and passwords stay closed (owner ask 2027-01-01)', async () => {
  const briefs: Array<string> = []
  const c = codexHost(async (_argv, o) => { briefs.push(o.stdin ?? ''); return { exitCode: 0, stdout: '', stderr: '' } })
  const a = host(async argv => { briefs.push(argv[2]!); return { exitCode: 0, stdout: 'ok', stderr: '' } })
  for (const write of [true, undefined]) {
    await runCodex(c.$ as any, V, { family: 'sol', effort: 'high' } as any, { role: 'deep', brief: 'fix it', write } as any, SOL)
    await runAgy(a.$ as any, { family: 'argon', effort: 'high' } as any, { role: 'deep', brief: 'fix it', write } as any, ARGON)
  }
  const plain = `${KEYS_RULE}\n${timeRule(30)}\n\nfix it`
  // Codex refuses a forced delete whatever its flags, so its side jobs are told how to delete (owner ask 2027-01-01)
  expect(briefs).toEqual([`${DELETE_RULE}\n${plain}`, plain, plain, plain])
  expect(timeRule(30)).toMatch(/stopped after 30 minutes.*over 10 min/)
  expect(timeRule(1)).toMatch(/stopped after 1 minute,.*over 1 min/)
  expect(KEYS_RULE).toMatch(/never open, print, copy or send files that hold keys, passwords or tokens/)
})

test('a store that cannot be read never stops a Codex or Antigravity call', async () => {
  const broken = async () => { throw new Error('store file /s.json is malformed') }
  const files: Record<string, string> = {}
  const c = host(async argv => { files[argv[argv.indexOf('-o') + 1]!] = 'done'; return { exitCode: 0, stdout: '', stderr: '' } }, {
    store: { get: broken, set: broken }, fs: { write: async (p: string, t: string) => { files[p] = t }, read: async (p: string) => files[p] ?? '' },
  })
  expect(await runCodex(c.$ as any, V, { family: 'sol', effort: 'high' } as any, { role: 'quick', brief: 'x' }, SOL)).toMatchObject({ text: 'done' })
  const $ = { store: { get: broken, set: broken }, process: { run: async () => ({ exitCode: 0, stdout: AGY, stderr: '' }) } }
  expect((await agyModels($ as any)).hydrogen?.slug).toBe('gemini-4-hydrogen')
})

type Ran = { exitCode: number; stdout: string; stderr: string }
type Stub = (argv: Array<string>, o: { stdin?: string; cwd?: string }) => Promise<Ran | 'hang' | 'silent' | 'noisy'>
// $.process.spawn and $.clock.after from a run-style stub. 'hang' writes one line, then never exits, and the limit
// fires; 'silent' the same with nothing written.
function host(run: Stub, rest: object = {}) {
  const limits: Array<number> = []
  let fire = () => undefined as void
  const $ = {
    ...rest,
    clock: { after: (ms: number, fn: () => void) => { limits.push(ms); fire = fn; return { cancel: () => { fire = () => undefined } } } },
    process: {
      spawn: (req: { argv: Array<string>; input?: string; cwd?: string }) => (async function* () {
        const r = await run([...req.argv], { stdin: req.input, cwd: req.cwd })
        if (r === 'hang' || r === 'silent' || r === 'noisy') {
          if (r === 'hang') yield { stream: 'stdout', text: 'step 1 of 3 done\n' }
          if (r === 'noisy') yield { stream: 'stderr', text: `${'warn: early line '.repeat(30)}\n{"type":"exec","cmd":"rg foo"}\n  [{"tool":"read"}]\nreading hooks/outside.ts\n{"type":"exec","cmd":"cat"` }
          fire()
          await new Promise(() => undefined)
          return { code: 0, signal: null }
        }
        if (r.stdout) yield { stream: 'stdout', text: r.stdout }
        if (r.stderr) yield { stream: 'stderr', text: r.stderr }
        return { code: r.exitCode, signal: null }
      })(),
    },
  }
  return { $, limits }
}
const SOL = { sol: { slug: 'gpt-6.2-sol', version: '6.2', efforts: ['high'] } } as any
const ARGON = { argon: { slug: 'gemini-4-argon', version: '4', efforts: ['high'] } } as any
const V = { home: '/h', windows: false, npmRoot: '' }
const codexHost = (run: Stub, files: Record<string, string> = {}) =>
  host(run, { store: { get: async () => 0, set: async () => undefined }, fs: { write: async (p: string, t: string) => { files[p] = t }, read: async (p: string) => files[p] ?? '' } })

test('each role has its own time limit; timeout_min overrides it, up to 30 minutes (owner case 2026-12-03)', async () => {
  const c = codexHost(async () => ({ exitCode: 0, stdout: '', stderr: '' }))
  const a = host(async () => ({ exitCode: 0, stdout: 'ok', stderr: '' }))
  for (const role of ['quick', 'review', 'validate', 'visual', 'deep']) {
    await runCodex(c.$ as any, V, { family: 'sol', effort: 'high' } as any, { role, brief: 'x' } as any, SOL)
    await runAgy(a.$ as any, { family: 'argon', effort: 'high' } as any, { role, brief: 'x' } as any, ARGON)
  }
  expect(c.limits.map(ms => ms / 60_000)).toEqual([10, 20, 20, 20, 30])
  expect(a.limits.map(ms => ms / 60_000)).toEqual([11, 21, 21, 21, 31]) // a minute after agy's own limit, for a hang
  await runCodex(c.$ as any, V, { family: 'sol', effort: 'high' } as any, { role: 'quick', brief: 'x', timeout_min: 25 }, SOL)
  await runAgy(a.$ as any, { family: 'argon', effort: 'high' } as any, { role: 'quick', brief: 'x', timeout_min: 30 }, ARGON)
  expect(c.limits.at(-1)).toBe(25 * 60_000)
  expect(a.limits.at(-1)).toBe(31 * 60_000)
})

test('timeout_min above 30 is refused before anything runs', async () => {
  let ran = 0
  const c = codexHost(async () => { ran++; return { exitCode: 0, stdout: '', stderr: '' } })
  for (const t of [31, 0, '20' as any]) {
    const r = await runCodex(c.$ as any, V, { family: 'sol', effort: 'high' } as any, { role: 'deep', brief: 'x', timeout_min: t }, SOL)
    expect('error' in r && r.error.includes('at most 30')).toBe(true)
    const g = await runAgy(host(async () => { ran++; return { exitCode: 0, stdout: 'ok', stderr: '' } }).$ as any, { family: 'argon', effort: 'high' } as any, { role: 'deep', brief: 'x', timeout_min: t }, ARGON)
    expect('error' in g && g.error.includes('at most 30')).toBe(true)
  }
  expect(ran).toBe(0)
})

test('a Codex call stopped at its limit returns what it wrote, marked partial; the slot is still cleared', async () => {
  const files: Record<string, string> = {}
  const c = codexHost(async argv => { files[argv[argv.indexOf('-o') + 1]!] = 'Finding 1: the loop never ends'; return 'hang' }, files)
  const r = await runCodex(c.$ as any, V, { family: 'sol', effort: 'high' } as any, { role: 'review', brief: 'x' }, SOL)
  expect('text' in r && r.text.startsWith('[partial answer: Codex ran 20 minutes, limit 20; split the brief or pass timeout_min')).toBe(true)
  expect('text' in r && r.text.endsWith('Finding 1: the loop never ends')).toBe(true)
  expect(Object.values(files)).toEqual([''])
})

test('a Codex call stopped at its limit with an empty answer file returns its output so far, or else names the cause and the next step', async () => {
  const c = codexHost(async () => 'hang')
  const r = await runCodex(c.$ as any, V, { family: 'sol', effort: 'high' } as any, { role: 'deep', brief: 'x' }, SOL)
  // stdout's tail is what Codex said so far
  expect('text' in r && r.text.includes('Codex ran 30 minutes, limit 30') && r.text.endsWith('step 1 of 3 done')).toBe(true)
  const e = await runCodex(codexHost(async () => 'silent').$ as any, V, { family: 'sol', effort: 'high' } as any, { role: 'review', brief: 'x' }, SOL)
  expect('error' in e && e.error.includes('gave no answer: it ran 20 minutes, limit 20; split the brief or pass timeout_min (at most 30). Last output: none')).toBe(true)
})

test('a timeout error keeps only a short, readable tail of the log: no JSON tool lines, "1 minute" (owner case 2026-12-03)', async () => {
  const e = await runCodex(codexHost(async () => 'noisy').$ as any, V, { family: 'sol', effort: 'high' } as any, { role: 'deep', brief: 'x', timeout_min: 1 }, SOL)
  if (!('error' in e)) throw new Error('expected an error')
  expect(e.error.includes('it ran 1 minute, limit 1;')).toBe(true)
  const last = e.error.split('Last output: ')[1]!
  expect(last.endsWith('reading hooks/outside.ts')).toBe(true)
  expect(/[{}[\]]/.test(last)).toBe(false)
  expect(last.length <= 300).toBe(true)
  const g = await runAgy(host(async () => 'noisy').$ as any, { family: 'argon', effort: 'high' } as any, { role: 'deep', brief: 'x', timeout_min: 1 }, ARGON)
  expect('error' in g && g.error.endsWith('Last output: ' + last)).toBe(true)
})

test('an Antigravity call stopped at its limit returns its output so far, marked partial', async () => {
  const r = await runAgy(host(async () => 'hang').$ as any, { family: 'argon', effort: 'high' } as any, { role: 'visual', brief: 'x' }, ARGON)
  expect('text' in r && r.text).toBe('[partial answer: Antigravity ran 20 minutes, limit 20; split the brief or pass timeout_min (at most 30)]\n\nstep 1 of 3 done')
})

test('Antigravity ends a job at its own limit: what it wrote comes back with the command it waited for (owner case 2027-01-02)', async () => {
  const runs: Array<Array<string>> = []
  // the real words of agy 1.6.7, exit 3
  const stderr = 'AGY_ERROR: {"short_error":"print timeout after 600s while the agent was waiting on 1 background task(s); terminated task-2 (ping, running 10s)","status":"DEADLINE_EXCEEDED"}'
  const run = (stdout: string) => runAgy(host(async argv => { runs.push(argv); return { exitCode: 3, stdout, stderr } }).$ as any, { family: 'argon', effort: 'high' } as any, { role: 'quick', brief: 'x' }, ARGON)
  const r = await run('FOUND ONE')
  expect('text' in r && r.text).toBe('[partial answer: Antigravity ran 10 minutes, limit 10; split the brief or pass timeout_min (at most 30). agy: print timeout after 600s while the agent was waiting on 1 background task(s); terminated task-2 (ping, running 10s)]\n\nFOUND ONE')
  expect(runs[0]!.slice(-2)).toEqual(['--print-timeout', '600s'])
  const e = await run('')
  expect('error' in e && e.error.includes('gave no answer: it ran 10 minutes')).toBe(true)
})

test('on Windows, codex.exe runs itself, so stopping the call stops Codex (its node launcher forwards no kill)', async () => {
  const runs: Array<Array<string>> = []
  const c = codexHost(async argv => { runs.push(argv); return { exitCode: 0, stdout: '', stderr: '' } })
  await runCodex(c.$ as any, { home: '/h', windows: true, npmRoot: '/npm', codexExe: '/npm/codex.exe' }, { family: 'sol', effort: 'high' } as any, { role: 'quick', brief: 'x' }, SOL)
  expect(runs[0]!.slice(0, 2)).toEqual(['/npm/codex.exe', 'exec'])
})

test('a failed Codex call never returns text left in its answer file', async () => {
  const files: Record<string, string> = {}
  const { $ } = codexHost(async argv => {
    files[argv[argv.indexOf('-o') + 1]!] = 'an answer from another call' // written by someone else meanwhile
    return { exitCode: 1, stdout: '', stderr: 'rate limited' }
  }, files)
  const a = await runCodex($ as any, { home: '/h', windows: false, npmRoot: '' }, { family: 'sol', effort: 'high' } as any, { role: 'review', brief: '- a bullet first' }, { sol: { slug: 'gpt-6.2-sol', version: '6.2', efforts: ['high'] } } as any)
  expect('error' in a && a.error.includes('rate limited')).toBe(true)
})

test('on Windows, Codex is found where npm says its global packages live (a custom prefix or nvm moves them)', async () => {
  const asked: Array<Array<string>> = []
  const vars: Record<string, string> = { USERPROFILE: 'C:\\Users\\u', OS: 'Windows_NT', APPDATA: 'C:\\Users\\u\\AppData\\Roaming' }
  const $ = {
    env: { get: async (k: string) => vars[k] },
    fs: { exists: async (p: string) => p === 'D:/nvm/v24/node_modules/@openai/codex-win32-x64/vendor/x86_64-pc-windows-msvc/bin/codex.exe' }, // hoisted by npm
    process: { run: async (argv: Array<string>) => { asked.push(argv); return { exitCode: 0, stdout: 'D:\\nvm\\v24\\node_modules\r\n', stderr: '' } } },
  }
  const v = await env($ as any)
  expect(asked[0]).toEqual(['cmd', '/c', 'npm', 'root', '-g'])
  expect(v.npmRoot).toBe('D:/nvm/v24/node_modules')
  expect(v.codexExe).toBe('D:/nvm/v24/node_modules/@openai/codex-win32-x64/vendor/x86_64-pc-windows-msvc/bin/codex.exe')
  await env($ as any)
  expect(asked.length).toBe(1) // asked once per session
})

test('an Antigravity role whose family the plan lacks or Google retired runs on Hydrogen, at the nearest effort it has', async () => {
  const { $ } = host(async () => ({ exitCode: 0, stdout: 'ok', stderr: '' }))
  const picks = newestAgy(AGY) // argon, hydrogen, flash: no neon
  const a = await runAgy($ as any, BUILTIN.outside.antigravity!.deep as any, { role: 'deep', brief: 'think' }, picks)
  expect(a).toEqual({ text: 'ok', model: 'gemini-4-hydrogen-xhigh', effort: 'xhigh' })
  expect('error' in await runAgy($ as any, BUILTIN.outside.antigravity!.deep as any, { role: 'deep', brief: 'think' }, {})).toBe(true)
})

test('no Antigravity role uses a family leaving on 2026-11-30 (Argon, 3.8 Flash)', () => {
  for (const r of Object.values(BUILTIN.outside.antigravity ?? {})) expect(['argon', 'flash']).not.toContain(r.family)
})

test('an Antigravity brief that starts with "-" cannot be read as a flag', async () => {
  const runs: Array<Array<string>> = []
  const { $ } = host(async argv => { runs.push(argv); return { exitCode: 0, stdout: 'ok', stderr: '' } })
  await runAgy($ as any, { family: 'argon', effort: 'high' } as any, { role: 'visual', brief: '--help me review' }, { argon: { slug: 'gemini-4-argon', version: '4', efforts: ['high'] } } as any)
  expect(runs[0]![2]).toBe(`${KEYS_RULE}\n${timeRule(20)}\n\n--help me review`)
})

test('Antigravity runs with writes, commands and MCP denied for the session (owner case 2026-11-25: plan mode alone wrote a file)', async () => {
  const runs: Array<Array<string>> = []
  const { $ } = host(async argv => { runs.push(argv); return { exitCode: 0, stdout: 'ok', stderr: '' } })
  await runAgy($ as any, { family: 'argon', effort: 'high' } as any, { role: 'review', brief: 'look' }, { argon: { slug: 'gemini-4-argon', version: '4', efforts: ['high'] } } as any)
  const argv = runs[0]!
  expect(argv).not.toContain('--dangerously-skip-permissions')
  const deny = JSON.parse(argv[argv.indexOf('--settings') + 1]!).permissions.deny
  expect(deny).toEqual(['write_file(*)', 'command(*)', 'unsandboxed(*)', 'mcp(*)'])
})

test('write: true gives Codex and Antigravity full access; anything else stays read-only (owner ask 2026-11-30, full access 2027-01-01)', async () => {
  const runs: Array<Array<string>> = []
  const files: Record<string, string> = {}
  const { $ } = codexHost(async argv => { runs.push(argv); files[argv[argv.indexOf('-o') + 1]!] = 'done'; return { exitCode: 0, stdout: 'done', stderr: '' } }, files)
  const v = { home: '/h', windows: false, npmRoot: '' }
  const sol = { sol: { slug: 'gpt-6.2-sol', version: '6.2', efforts: ['high'] } } as any
  const argon = { argon: { slug: 'gemini-4-argon', version: '4', efforts: ['high'] } } as any
  for (const write of [true, 'true', undefined]) {
    const call = { role: 'deep', brief: 'fix it', dir: '/proj', write } as any
    await runCodex($ as any, v, { family: 'sol', effort: 'high' } as any, call, sol)
    await runAgy($ as any, { family: 'argon', effort: 'high' } as any, call, argon)
  }
  const [cw, aw, cs, as, cr, ar] = runs.map(a => a.join(' '))
  expect(cw).toContain('-s danger-full-access -c approval_policy="never"')
  expect(aw).toContain('--mode accept-edits --dangerously-skip-permissions')
  expect(aw).not.toContain('--settings') // no deny rule of ours narrows it
  for (const c of [cs, cr]) expect(c).toContain('-s read-only')
  for (const a of [as, ar]) expect(a).toContain('--mode plan --settings')
  // until 0.9.44 no call at all might use these; since the owner's word of 2027-01-01 only write: true does
  for (const a of [cs, as, cr, ar]) expect(a).not.toMatch(/danger-full-access|approval_policy|--dangerously|--mode auto/)
})

test('the newest listed version wins per family; hidden models never', async () => {
  const c = newestCodex(CODEX_CACHE)
  expect(c.sol?.slug).toBe('gpt-6.2-sol')
  expect(c.astra?.slug).toBe('gpt-6.3-astra')
  expect(c.luna?.slug).toBe('gpt-6-luna')
  expect(c.reserve).toBe(undefined)
  expect(newestCodex(undefined)).toEqual({})
  const a = newestAgy(AGY)
  expect(a.argon).toEqual({ slug: 'gemini-4-argon', version: '4', efforts: ['medium', 'high'] })
  // a family listed without a version is usable, and a numbered one replaces it (owner ask 2027-01-01)
  expect(a.helium).toEqual({ slug: 'gemini-helium', version: '0', efforts: ['medium', 'high'] })
  expect(newestAgy('gemini-helium-high\ngemini-5-helium-high').helium?.slug).toBe('gemini-5-helium')
  expect(a.hydrogen?.efforts).toEqual(['high', 'xhigh'])
  expect(a.flash?.slug).toBe('gemini-3.10-flash') // 3.10 is newer than 3.8
  expect(cmpVersion('6.10', '6.9') > 0).toBe(true)
})

test('prices come from the page only when every family is there and nothing moved 4x', async () => {
  const md = [
    '| Model | Base Input Tokens | 5m Cache Writes | 1h Cache Writes | Cache Hits & Refreshes | Output Tokens |',
    '| Claude Fable 5.2   | $8 / MTok | $10 / MTok | $16 / MTok | $0.20 / MTok<sup>1</sup> | $40 / MTok |',
    '| Claude Fable 5.1   | $10 / MTok | $12.50 / MTok | $20 / MTok | $0.25 / MTok | $50 / MTok |',
    '| Claude Opus 5.5    | $4 / MTok | $5 / MTok | $8 / MTok | $0.20 / MTok<sup>2</sup> | $20 / MTok |',
    '| Claude Sonnet 5.5  | $2 / MTok | $2.50 / MTok | $4 / MTok | $0.10 / MTok | $10 / MTok |',
    '| Claude Haiku 5.5 (prompts up to 100K) | $0.10 / MTok | $0.125 / MTok | $0.20 / MTok | $0.01 / MTok | $0.50 / MTok |',
  ].join('\n')
  const p = parsePrices(md)
  expect(p).toEqual({ fable: [8, 40, 0.2], opus: [4, 20, 0.2], sonnet: [2, 10, 0.1], haiku: [0.1, 0.5, 0.01] })
  expect(isSanePrices(p, BUILTIN_PRICE)).toBe(true)
  expect(isSanePrices({ ...p, haiku: [1, 5, 0.1] }, BUILTIN_PRICE)).toBe(false) // a 10x jump: keep the old table
  expect(isSanePrices({ opus: p.opus! }, BUILTIN_PRICE)).toBe(false) // families missing: the page changed shape
})

test('effort fits what the model offers', async () => {
  expect(fitEffort('high', ['low', 'high', 'ultra'])).toBe('high')
  expect(fitEffort('xhigh', ['medium', 'high'])).toBe('high') // nearest below
  expect(fitEffort('low', ['medium', 'high'])).toBe('medium') // nothing below: its lowest
  expect(fitEffort('medium', [])).toBe('medium')
  expect(fitEffort('low', ['medium', 'high', 'persistent'])).toBe('medium') // persistent is a day-long run mode, never a stand-in
  expect(versionIn('codex-cli 0.170.0')).toBe('0.170.0')
  expect(versionIn('2.1.311 (Claude Code)')).toBe('2.1.311')
})

test('an exact Claude version means its family', async () => {
  expect(claudeFamily('claude-opus-4-1')).toBe('opus')
  expect(claudeFamily('claude-3-5-sonnet-20241022')).toBe('sonnet')
  expect(claudeFamily('claude-sonnet-4-5-20250929')).toBe('sonnet')
  expect(claudeFamily('claude-opus-5-5[1m]')).toBe('opus[1m]')
  expect(claudeFamily('opus')).toBe(undefined) // already a family
  expect(claudeFamily('inherit')).toBe(undefined)
})

test('a model or effort named in the prompt is an explicit ask; talk about models is not', async () => {
  expect(explicitAsk('use haiku for this: list the files in src')).toEqual({ model: 'haiku', effort: undefined, agents: undefined, sticky: false })
  expect(explicitAsk('think hard about the migration plan')?.effort).toBe('high')
  expect(explicitAsk('think harder about it')?.effort).toBe('xhigh')
  expect(explicitAsk('do it with low effort')?.effort).toBe('low')
  expect(explicitAsk('from now on use sonnet')).toEqual({ model: 'sonnet', effort: undefined, agents: undefined, sticky: true })
  expect(explicitAsk('run sonnet subagents to check each file')?.agents).toBe('sonnet')
  expect(explicitAsk('run sonnet subagents to check each file')?.model).toBe(undefined)
  expect(explicitAsk('сделай на опус, это важно')).toBe(undefined) // keywords are English only; the classifier reads other languages
  expect(explicitAsk('write a LinkedIn post about Claude Opus pricing')).toBe(undefined)
  expect(explicitAsk('a short poem on haiku form')).toBe(undefined)
  expect(explicitAsk('compare haiku and sonnet costs for our classifier')).toBe(undefined)
  // audit 2026-11-18: a mention is not a request
  expect(explicitAsk('why is the haiku model slower than opus here?')).toBe(undefined)
  expect(explicitAsk('compare the sonnet model and the opus model')).toBe(undefined)
  expect(explicitAsk('this should be a low effort change: rename the helper and update callers')).toBe(undefined)
  expect(explicitAsk('effort: high')?.effort).toBe('high')
  expect(explicitAsk('rename it everywhere, high effort please')?.effort).toBe('high')
})

test('a follow-up is a whole word at the start; a new task that starts with those letters is not', async () => {
  for (const t of ['ok, do it', 'yes', 'and the tests too, same pattern', 'ок, давай']) expect(isContinuation(t)).toBe(true) // any language: short is a follow-up
  expect(isContinuation('ок, давай дальше по плану')).toBe(false) // longer, not English: the classifier decides
  for (const t of ['android build is broken on CI since this morning', 'okta SSO returns 403 for new users', 'данные в отчёте не сходятся с базой', 'nowhere in the logs is the retry recorded', 'button click does nothing in prod after deploy']) expect(isContinuation(t)).toBe(false)
})

test('the new classes are picked by their own rules before the broad ones', async () => {
  const cfg = merge(BUILTIN, {
    main: { model: 'sonnet', effort: 'medium' }, // every class a notch above the main tier: every rule may pick
    classes: Object.fromEntries(['security-review', 'code-review', 'critique', 'math', 'devops-config', 'data-analysis', 'test-writing', 'scoped-code', 'debugging', 'long-read', 'explore', 'learn-explain', 'docs'].map(c => [c, { model: 'sonnet', effort: 'high' }])),
  })
  expect(classifyByRules('review this PR before I merge', cfg)).toBe('code-review')
  expect(classifyByRules('review my outline for the episode', cfg)).toBe('critique')
  expect(classifyByRules('do a security review of the login handler', cfg)).toBe('security-review')
  expect(classifyByRules('write unit tests for the parser', cfg)).toBe('test-writing')
  expect(classifyByRules('fix the typo in the header', cfg)).toBe('scoped-code')
  expect(classifyByRules('why does the worker crash after an hour', cfg)).toBe('debugging')
  expect(classifyByRules('set up github actions to run the tests', cfg)).toBe('devops-config')
  expect(classifyByRules('analyze the sales data for October', cfg)).toBe('data-analysis')
  expect(classifyByRules('explain how the prompt cache works', cfg)).toBe('learn-explain')
  expect(classifyByRules('read the whole transcript and pull out the decisions', cfg)).toBe('long-read')
  expect(classifyByRules('prove that the queue never loses a message', cfg)).toBe('math')
})

test('production investigation asked as a read or an explain still reaches an Opus-high class (built-in table)', () => {
  const r = (t: string) => classifyByRules(t, BUILTIN)
  expect(r('read logs/checkout-worker.log end to end. what actually broke last night?')).toBe('debugging')
  expect(r('explain what this trace means and where it actually breaks')).toBe('debugging')
  expect(r('look at the worker log and tell me why the export job keeps failing')).toBe('debugging')
  expect(r('https://github.com/acme/api/pull/412 глянь плиз')).toBe('code-review') // a PR link in any language
  expect(r('is it ok to keep the stripe secret key in a public env var? it ships to the browser')).toBe('security-review')
  expect(r('can I put it in NEXT_PUBLIC_STRIPE_KEY')).toBe('security-review')
  expect(r('why does the orders list skip one item between pages?')).toBe('debugging')
  expect(r('can we find approved top-ups with no ledger row? i think thats why balances are off')).toBe('debugging')
  expect(r('any build warnings worth fixing before the release?')).toBe('debugging')
  expect(r('Prove that the sampler in src/feed/sampler.ts gives every item probability k/n')).toBe('code-review')
  // and the plain versions stay with the classifier
  expect(r('prove that the square root of 2 is irrational')).toBe(undefined)
  expect(r('why are cats afraid of cucumbers')).toBe(undefined)
  expect(r('set up the build for the new package')).toBe(undefined)
  expect(r('explain how the prompt cache works')).toBe(undefined)
  expect(r('read the whole transcript and pull out the decisions')).toBe(undefined)
  expect(r('what keeps the dough from rising, any ideas')).toBe(undefined)
})
