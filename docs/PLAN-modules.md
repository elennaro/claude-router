# Plan: a modular router (2026-12-10)

## Why

The bugs fixed in 0.9.25-0.9.26 share one cause: the code has no single owner for a piece of state.

- `router/hooks/register.tsx` is 2,400 lines: every hook, every button, the band, the panel and about 75 fields of
  one mutable `State` object.
- One setting is decided in several places. Keep awake's "this chat > Everywhere" was written in four functions,
  and they drifted apart. Effort is decided inside a 170-line `turn.step` hook from eight flags.
- Flags that matter after a restart, a resume or a compaction live only in memory (`effortMine`, `baseEffort`,
  `autoTarget`, `awakeStop`, `openTurn`), so each of those events silently changed behaviour.
- A switch changed a value but not what depends on it (the keep-awake timer, the arrows), so the band showed one
  thing while the router did another.

Tests: 180 engine tests, 63 of them named after one bug report. They prove the cases seen, not the combinations
(resume x compaction x a switch x idle) where the bugs were.

## The rule for every step

Skill `router-clean-code`: one source of truth per setting, one job per module, pure decisions apart from hooks,
names in the router's own words, YAGNI. Every step keeps behaviour as it is (tests green before and after), is one
commit, and is reviewed by `router-reviewer` against that skill before the next step.

## Target layout (`router/hooks/`)

| Module | Owns | Comes from (register.tsx today) |
|---|---|---|
| `register.tsx` | wiring only: builds the session, calls each module's `register(on, session)` | the hook bodies move out |
| `chat-settings.ts` | **one resolver**: this chat > this project > Everywhere > picker, for effort, keep awake, routing mode, compact point; saving and loading per-chat prefs; following Everywhere from other sessions | `keepChat`, `restoreChat`, `followEverywhere`, `followScope`, `setFeature`, `setChatAwake`, `setChatEffort`, `setChat`, `awakeOn`, parts of `facts` |
| `effort.ts` | the effort of each step as a pure `decideEffort(inputs)`; the cache guard and its pause; band arrows | effort half of `turn.step`, `guardCache`, `adjustEffort`, `pinEffort` |
| `chat-model.ts` | the chat's model: first-prompt pick, quick turns, switches, the queued switch, picker sync, Move | `stepModel`, `switchChat`, `wait`, `runWaiting`, `syncPicker`, `pickModel`, `moveModel`, model half of `turn.step` |
| `keep-awake.ts` | timer, nudges, stop checks, away compaction, cold offer, idle gaps | `arm`, `tick`, `armCold`, `awayCompact`, `awakeStop`, `isDone`, `coldOffer`, `gapsOf`, `putGap`, `resumeAwake`, `rearmAwake` |
| `compaction.ts` | compacting: now, at the chat's own point, the engine's window | `compactChat`, `autoCompact`, `setCompactAt`, `setDefaultWindow`, `session.compact` hook |
| `classify.ts` | task class: rules, Haiku samples, mood, session check, tips | `haiku`, `classify`, `mood`, `sessionCheck`, `suggest`, `unhappyTip`, `prompt.submit` body |
| `agents.ts` | subagent routing and its memory across restarts | `agent.spawn` hook, `briefClass`, `definition`, `agentMemory`, `keepAgents`, `restoreAgents` |
| `ledger.ts` | spend rows and savings (on top of `db.ts`) | `stamp`, `later`, `flush`, `record`, `bookSaving`, `takeBack`, `countAgent`, `logSwitch`, `rateSwitch`, `importLegacy` |
| `paste.ts` | big pastes read by a cheaper model | `offload`, `namedBytes`, `sweep` |
| `outside-tools.ts` | the Codex and Antigravity tools | `answer`, `refreshTools`, `runUpdate` |
| `band.tsx`, `panel.tsx` | drawing only, from a view model; a press calls a module's action | the `ui.render` hooks |
| `view-model.ts` | pure: state in, what the band and panel show out | `facts`, `cells`, `awakeCell`, `planCell` |

Each module keeps its own slice of state in its own type; no module reads another's slice except through a
function. `policy.ts`, `view.ts`, `db.ts`, `outside.ts` stay as they are.

## Steps

1. **Safety net first.** A table test for each setting: every input (chat, project, Everywhere, picker) x every
   event (start, resume, compaction, /clear, idle, switch here, switch in another session) gives the resolved value
   and the button the band shows. A press test for every band and panel button: press, state, next render. Run a
   mutation sample over `register.tsx` (about 40 mutations, spread over the hooks) to find behaviour no test holds.
2. **`chat-settings.ts`.** Done 2026-12-10 (0.9.27): keep awake, the Everywhere switches, units, keep-awake hours, the
   compact point and per-chat prefs. Routing mode and the effort pick still resolve in register.tsx; they move with
   step 3, next to the effort decision. Engine rules found here: a module reads and writes only atoms declared in it,
   and `$` crosses an import only into a `function` declaration, so modules export plain functions and own their atoms.
3. **Pure decisions out of `turn.step`.** Done 2026-12-10 (0.9.28): `decide.ts` holds `decideModel`, `decideEffort`
   and `modeSwitches` (what a chat's routing mode turns on), with table tests; the hook gathers inputs, calls them and
   records. The dead "unsupported" cache state is gone (only the start-up migration still reads it). The routing-mode
   setters and the effort pick write the view and chat atoms, which most hooks read, so by the engine rule they move
   with the chat-model feature in step 4.
4. **Features out, one per commit:** keep awake, compaction, chat model, classify, agents, ledger, paste, outside
   tools.
5. **UI split:** view model, band, panel; the press tests from step 1 must stay green unchanged.
6. **Test clean-up:** a test no mutation can fail, or that only repeats another, is deleted; tests are renamed after
   the behaviour (the bug date may follow). Target: fewer tests, each one load-bearing.
7. **Terminal check.** The band and panel in a real terminal session (the owner reports the CLI breaks worse than the
   desktop app); fix what the tree checks miss, and add a check for it.

## Done when

- `register.tsx` is wiring only (under 200 lines); no module over 400 lines; no function over 40 lines except a
  render tree.
- Each setting is resolved in exactly one function, with its table test.
- Every flag that must survive a restart, resume or compaction is saved; every in-memory flag says why it may be lost.
- Every band and panel button has a press test.
- A mutation sample of 40 over the changed code: at least 36 caught.
- Strict typecheck, all tests, UI checks and the offline eval replay green; the anonymity scan clean.

## Cost

No model calls: all of it runs on the free test harness and the offline replay. The work is long (each step a few
hours of session time), so each step ends in a commit and can stop there.
