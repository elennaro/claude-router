import { expect, test } from 'claude-code/testing'

import { advise, claudeLimits, parseAgy, parseCodex, report } from '../hooks/balance'
import { BUILTIN } from '../hooks/policy'

const NOW = Date.parse('2027-01-02T00:00:00Z'), H = 3_600_000
const at = (hours: number) => NOW + hours * H
const week = (left: number, toGo = 84) => ({ hours: 168, left, resetsAt: at(toGo) })
const five = (left: number) => ({ hours: 5, left, resetsAt: at(2) })
const TABLE = BUILTIN.outside
const pick = (codex: any, antigravity: any, table = TABLE) => advise('deep', { codex, antigravity }, table, NOW)

// what `agy usage` printed on 2027-01-02 (agy 1.6.7)
const AGY = [
  'Gemini Models\tWeekly Limit Remaining\t97%\t2027-01-08T17:32:23Z', 'Gemini Models\tFive Hour Limit Remaining\t88%\t2027-01-02T03:32:23Z',
  'Claude and GPT models\tWeekly Limit Remaining\t40%\t', 'Claude and GPT models\tFive Hour Limit Remaining\t100%\t',
].join('\r\n')

test('limits come from each CLI: the Gemini group only, percent left, resets in ms', async () => {
  expect(parseAgy(AGY)).toEqual([{ hours: 168, left: 97, resetsAt: Date.parse('2027-01-08T17:32:23Z') }, { hours: 5, left: 88, resetsAt: Date.parse('2027-01-02T03:32:23Z') }])
  expect(parseAgy('Gemini Models\tWeekly Limit Remaining\t100%\t')).toEqual([{ hours: 168, left: 100, resetsAt: undefined }])
  expect(parseCodex('[{"usedPercent":52,"windowDurationMins":10080,"resetsAt":1799431414},null]')).toEqual([{ hours: 168, left: 48, resetsAt: 1799431414000 }])
  expect(claudeLimits([{ kind: 'seven_day', percentUsed: 75, resetsAt: '2027-01-05T22:00:00.000Z' }, { kind: 'seven_day_fable', percentUsed: 2 }])).toEqual([{ hours: 168, left: 25, resetsAt: Date.parse('2027-01-05T22:00:00Z') }])
})

test('a limit that cannot be read is unknown, never a guess', async () => {
  for (const bad of ['', 'not json', '{}', '[null,null]', '[{"usedPercent":"52","windowDurationMins":10080}]', '[{"usedPercent":5,"windowDurationMins":300}]']) expect(parseCodex(bad)).toBe(undefined)
  for (const bad of ['', 'Please sign in', 'Gemini Models\tWeekly Limit Remaining\t?\t', 'Gemini Models\tFive Hour Limit Remaining\t88%\t']) expect(parseAgy(bad)).toBe(undefined)
  expect(claudeLimits(undefined)).toBe(undefined)
  const told = JSON.parse(report(pick(undefined, undefined), { codex: undefined, antigravity: undefined, claude: undefined }, { codex: 0, antigravity: 0 }, NOW))
  expect(told.pick).toMatchObject({ service: 'unknown', family: 'unknown', effort: 'unknown' })
  expect(told.codex).toMatchObject({ week_left_pct: 'unknown', week_resets: 'unknown', five_hour_left_pct: 'unknown' })
})

test('the service with more left for the time until its reset goes first (owner ask 2027-01-02)', async () => {
  expect(pick([week(48)], [week(97), five(88)])).toMatchObject({ service: 'antigravity', family: 'neon', effort: 'xhigh' })
  // 40% for the last day beats 60% for six days
  expect(pick([week(40, 24)], [week(60, 144)])).toMatchObject({ service: 'codex', family: 'astra', effort: 'high' })
  expect(pick([week(50)], [week(50)]).service).toBe('codex')
  // a week that has not started has no reset: all of it is still to come
  expect(pick([week(90, 84)], [{ hours: 168, left: 100 }]).service).toBe('codex')
  expect(pick([week(48)], [week(97)]).why).toBe('codex has 48% left with 50% of its week to go; antigravity has 97% left with 50% of its week to go')
})

test('a service nearly out in any window gets no job; with both out the job stays with Claude; an unread one is named', async () => {
  expect(pick([week(48)], [week(97), five(5)]).service).toBe('codex')
  expect(pick([week(48)], [week(97), five(6)]).service).toBe('antigravity')
  expect(pick([week(0)], [week(3)]).service).toBe('claude')
  expect(pick([week(10)], undefined)).toMatchObject({ service: 'codex' })
  expect(pick([week(10)], undefined).why).toContain("antigravity's limits are unknown")
  expect(pick([week(1)], undefined).service).toBe('unknown')
  // a service without the role in routing.json is never picked
  expect(pick([week(48)], [week(97)], { codex: TABLE.codex }).service).toBe('codex')
})
