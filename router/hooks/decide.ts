// Pure decisions for one step: which model and which effort it runs on, and why. No engine, no state: turn.step gathers
// the inputs, calls these and records the result. Tested as plain functions in tests/router.test.ts.
import type { ChatModel } from '../types'
import type { ChatMode } from './chat-settings'
import type { EffortWhy } from './db'
import { type Ask, type Config, type EffortRange, effortRank, family, inRange, raiseEffort, raiseSteps, shiftEffort, turnEffort } from './policy'

// What a chat's routing mode switches: the router itself, auto effort and model routing.
export const modeSwitches = (mode: ChatMode) => ({ isOn: mode !== 'off', autoEffort: mode !== 'models', routeModels: mode !== 'effort' })

export type ModelIn = {
  requested: string // the model the step came with
  mayMove: boolean // the main chat's loop outside an eval probe: a quick task may move it
  ask?: Ask // a model or effort named in the prompt (main chat only)
  picked?: ChatModel | null // the chat's own model pick (main chat only)
  aside: boolean // an ultrathink or ultracode turn: only the person's own picks count
  quick: (requested: string) => string | undefined // a sure quick task's one-turn model (stepModel), undefined when none
}
// -> model: the model to send, undefined to keep the step's; asked: the model named in the prompt when it differs;
// base: the chat's own model when it differs from the step's
export function decideModel(i: ModelIn): { model?: string; asked?: string; base?: string } {
  // a named model always wins, also when it is the chat's own: "use opus" on an Opus chat keeps the turn on Opus
  const asked = i.ask?.model && family(i.ask.model) !== family(i.requested) ? i.ask.model : undefined
  // the chat's model; with no model of its own after an undo, the model before the router moved it
  const want = i.picked?.model ?? i.picked?.from
  const base = want && family(want) !== family(i.requested) ? want : undefined
  const mine = i.picked?.by === 'you'
  const model = i.ask?.model ? asked
    : i.aside && !mine ? undefined
    : i.mayMove && !mine ? i.quick(base ?? i.requested) ?? base
    : base
  return { model, asked, base }
}

export type EffortIn = {
  requested?: string // the step's effort; undefined: the model takes none, so nothing is set
  probe?: string // eval measurement mode: this effort on the main loop
  isSubagent: boolean
  agentEffort?: string // a subagent's routed effort
  // auto effort for a main step: on (router on, auto effort on, not paused), the person's own effort (changed from the
  // app's default), the class, the model the step runs on, unhappy replies, the arrows' shift
  auto: { on: boolean; mine: boolean; cls: string | null; model: string; unhappy: number; adjust: number; cfg: Config }
  aside: boolean
  range?: EffortRange // the allowed efforts: they bind the router and subagents, never the person's own pick
  pick?: string | null // the chat's own effort pick
  asked?: string // an effort named in the prompt
  nudge: boolean // the router's keep-awake nudge, where the effort can change per message
  held?: string // while auto effort pauses: the effort that last ran, since a change would rewrite the cache
}
// -> effort to send, why (for the ledger) and autoTarget: the effort auto effort aims at, '' when it does not route
export function decideEffort(i: EffortIn): { effort?: string; why: EffortWhy; autoTarget?: string } {
  let effort = i.requested
  let why: EffortWhy = 'as-is'
  let autoTarget: string | undefined
  if (i.requested === undefined) return { effort, why }
  if (i.isSubagent) {
    effort = inRange(i.agentEffort ?? i.requested, i.range)
    if (i.agentEffort !== undefined || effort !== i.requested) why = 'agent'
  } else if (i.probe) { effort = i.probe; why = 'probe' }
  else {
    const a = i.auto
    // every second unhappy reply in this task raises it a step (effort keeps the prompt cache; a model switch would not)
    const target = inRange(raiseEffort(turnEffort(a.cls, a.cfg, a.model) ?? a.cfg.main.effort, raiseSteps(a.unhappy)), i.range)
    const routes = a.on && !a.mine && !i.aside && !!target && !i.pick
    autoTarget = routes ? target : ''
    if (routes) { effort = shiftEffort(target, a.adjust, i.range); why = a.adjust ? 'adjust' : raiseSteps(a.unhappy) > 0 ? 'unhappy' : 'class' }
    // held, but never below what the task needs: a floor beats the cache (review 2026-12-11)
    else if (i.held && !a.mine && !i.aside && !i.pick) { effort = inRange(target && effortRank(target) > effortRank(i.held) ? target : i.held, i.range); why = 'held' }
  }
  if (i.pick && !i.aside) { effort = i.pick; why = 'pick' }
  if (i.asked) { effort = i.asked; why = 'asked' }
  // the lowest effort: the cache stays, the reply is one word; during a pause the effort must not change at all
  if (i.nudge) { effort = i.held || 'low'; why = 'nudge' }
  return { effort, why, autoTarget }
}
