// Does the router's effort raise still pay on a new model version? The classes the plugin raises on Opus (turnEffort),
// on the precedent table's cases: the new model at the raised effort against the same model at medium. The answers are
// stored under the exact model id, apart from the family-named ones. The judge is the one the table was made with, pinned.
//   DRY=1 node effort-sweep.mjs claude-opus-5-6 [limit]       free: what is left to buy, and the estimate
//   node docker.mjs effort-sweep.mjs claude-opus-5-6 [limit]  paid: billing preflight, then the first `limit` cases
//   node effort-sweep.mjs claude-opus-5-6 report              free: gain and cost, beside the table's older model
//   node effort-sweep.mjs --test                              free: self-check
//   -> results/effort-sweep.jsonl {id, category, model, effort, sum, base_usd, raised_usd}
import assert from 'node:assert/strict'
import { readdirSync } from 'node:fs'
import { join } from 'node:path'
import { answer, answerName, hasAnswer, judgeOpus } from './judge.mjs'
import { CAP_USD, CapReached, ROOT, WORK, appendJsonl, log, pool, readJson, readJsonl } from './lib.mjs'
import { JUDGE_USD, answerCosts, preflight, sumOf } from './precedents.mjs'
import { BUILTIN, turnEffort } from '../router/hooks/policy.ts'

const JUDGE = 'claude-opus-5-5'
const BASE = 'medium'
const OUT = join(ROOT, 'results', 'effort-sweep.jsonl')
const SPEND = join(WORK, 'spend.jsonl')
const mean = v => v.reduce((a, x) => a + x, 0) / v.length

// The table's cases whose class the plugin raises above medium on Opus, each with that effort. Table order: round-robin
// over categories, so any limit is spread evenly.
export const raised = list => list.flatMap(c => {
  const effort = turnEffort(c.category, BUILTIN, 'opus')
  return effort && effort !== BASE ? [{ id: c.id, category: c.category, effort }] : []
})

// Mean sum (-4..+4 for the raised effort) with its 95% band. No gain means 0: both sides are the same model and every
// pair is judged in both orders.
export function gain(sums) {
  const n = sums.length, m = mean(sums)
  const half = n > 1 ? 1.96 * Math.sqrt(sums.reduce((a, x) => a + (x - m) ** 2, 0) / (n - 1) / n) : Infinity
  return { n, mean: m, low: m - half, high: m + half }
}

function report(model, cases) {
  const old = new Map(readJsonl(join(ROOT, 'results', 'precedents.jsonl')).filter(r => r.cand === 'opus-high').map(r => [r.id, r.sum]))
  const bought = readJsonl(OUT).filter(r => r.model === model), rows = bought.filter(r => r.sum !== null) // null: the judge gave no verdict
  if (!rows.length) return console.log(`no rows for ${model} yet`)
  const show = v => { const g = gain(v); return v.length < 2 ? `${g.mean} (one case)` : `${g.mean >= 0 ? '+' : ''}${g.mean.toFixed(2)} (${g.low.toFixed(2)}..${g.high.toFixed(2)})` }
  const line = (name, rs) => {
    const was = rs.filter(r => r.effort === 'high').map(r => old.get(r.id)).filter(x => x != null) // the table has no xhigh
    const paid = rs.filter(r => r.base_usd && r.raised_usd)
    const cost = paid.length ? `${(paid.reduce((a, r) => a + r.raised_usd, 0) / paid.reduce((a, r) => a + r.base_usd, 0)).toFixed(2)}x` : '?'
    console.log(`| ${name} | ${rs.length} | ${show(rs.map(r => r.sum))} | ${was.length ? show(was) : '-'} | ${cost} |`)
  }
  console.log(`| Class | Cases | Raise over ${BASE} on ${model} | High over ${BASE} in the table, same cases | Cost of the raise |\n|---|---|---|---|---|`)
  for (const [cat, rs] of Map.groupBy(rows, r => r.category)) line(cat, rs)
  line('**all**', rows)
  if (bought.length < cases.length) return console.log(`\n${bought.length} of ${cases.length} cases: no verdict before all of them are in.`)
  const g = gain(rows.map(r => r.sum))
  console.log(`\n${rows.length} of ${cases.length} cases. ${g.low > 0 ? 'The raise pays: keep it.' : 'No proven gain: the raise goes, except where rule 7 keeps Opus high (debugging, code review, security review).'} One class alone has too few cases to decide on.`)
}

async function main(model, arg) {
  if (!/^claude-[a-z]+-\d+(-\d+)*$/.test(model ?? '')) throw new Error('usage: node effort-sweep.mjs <exact model id> [limit | report]')
  const cases = raised(readJson(join(WORK, 'precedents-cases.json')).cases)
  if (arg === 'report') return report(model, cases)
  const limit = Number(arg ?? cases.length)
  if (!(limit > 0)) throw new Error(`limit must be a number of cases (got ${arg})`)

  const full = new Map(readdirSync(join(ROOT, 'cases')).filter(f => f.endsWith('.jsonl')).flatMap(f => readJsonl(join(ROOT, 'cases', f))).map(c => [c.id, c]))
  const have = new Set(readJsonl(OUT).filter(r => r.model === model).map(r => r.id))
  const jobs = cases.slice(0, limit).filter(c => !have.has(c.id)).map(c => ({ ...c, full: full.get(c.id) }))
  // the estimate: what the same case cost on the older Opus, else that effort's mean; an effort never bought (xhigh)
  // counts as twice high, a guess on the dear side
  const old = answerCosts(readJsonl(SPEND))
  const usual = effort => { const v = [...old].filter(([k]) => k.endsWith(`|opus-${effort}`)).map(([, usd]) => usd); return v.length ? mean(v) : 2 * usual('high') }
  const guess = (id, effort) => old.get(`${id}|opus-${effort}`) ?? usual(effort)
  const buy = jobs.flatMap(j => [BASE, j.effort].filter(effort => !hasAnswer(j.full, { model, effort })).map(effort => guess(j.id, effort)))
  const answers = buy.reduce((a, x) => a + x, 0), judging = jobs.length * 2 * JUDGE_USD
  log(`${model}: ${jobs.length} of ${Math.min(limit, cases.length)} cases open; ${buy.length} answers (~$${answers.toFixed(2)}), ${jobs.length} pairs to judge (~$${judging.toFixed(2)}); estimate $${(answers + judging).toFixed(2)}; cap $${CAP_USD}`)
  if (process.env.DRY || !jobs.length) return
  await preflight('sweep')

  const paidFor = (c, effort) => answerCosts(readJsonl(SPEND).filter(r => r.tag === `replay:${answerName(c, { model, effort })}`).map(r => ({ ...r, tag: `replay:x.opus-${effort}` }))).get(`x|opus-${effort}`) ?? null
  let complete = 0
  const errors = []
  try {
    const out = await pool(jobs, 3, async ({ full: c, id, category, effort }) => {
      const [base, more] = await Promise.all([BASE, effort].map(e => answer(c, { model, effort: e })))
      const r = await judgeOpus(c, more, base, `sweep:${id}:${model}-${effort}`, JUDGE)
      appendJsonl(OUT, { id, category, model, effort, sum: r.by === 'none' ? null : sumOf(r), base_usd: paidFor(c, BASE), raised_usd: paidFor(c, effort) })
      log(`${id} complete (${++complete}/${jobs.length})`)
    })
    out.forEach((o, i) => { if (o?.error) errors.push(`${jobs[i].id}: ${o.error.slice(0, 200)}`) })
  } catch (e) {
    if (!(e instanceof CapReached)) throw e
    log(`stopped: ${e.message}; run it again to go on`)
  }
  for (const e of errors) log(`error ${e}`)
  report(model, cases)
}

function selfTest() {
  const picked = raised([{ id: 'a', category: 'debugging' }, { id: 'b', category: 'critique' }, { id: 'c', category: 'rare-hard' }, { id: 'd', category: 'message' }, { id: 'e', category: 'no-such-class' }])
  assert.deepEqual(picked.map(c => [c.id, c.effort]), [['a', 'high'], ['c', 'xhigh']])
  const g = gain([2, 0, 2, 0])
  assert.deepEqual([g.n, g.mean, g.low.toFixed(2), g.high.toFixed(2)], [4, 1, '-0.13', '2.13'])
  assert.equal(gain([4]).low, -Infinity) // one case proves nothing
  const c = { id: 'debugging-01' }
  assert.equal(answerName(c, { model: 'claude-opus-5-6', effort: 'high' }), 'debugging-01.claude-opus-5-6-high')
  assert.equal(answerCosts([{ tag: 'replay:debugging-01.claude-opus-5-6-high', usd: 1 }]).size, 0) // never read as the table's own answer
  console.log('effort sweep self-check: ok')
}

if (process.argv[2] === '--test') selfTest()
else await main(process.argv[2], process.argv[3])
