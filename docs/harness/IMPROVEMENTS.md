# Agent harness: what to improve

What P0 and the first twelve days after launch showed about the agent system, and what to change. How the system works today is in [ARCHITECTURE.md](./ARCHITECTURE.md). This is the spike from [#314](https://github.com/HoloPollock/MagicTracking/issues/314): nothing here is in force until the owner approves it.

_Written 2026-12-24. The evidence covers 2026-12-02 to 2026-12-24._

## 1. Decisions for the owner

In the order I would do them:

| #   | Recommendation                                                                                   | Why                                                                         | Work                                                     | Section |
| --- | ------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------- | -------------------------------------------------------- | ------- |
| 1   | Protect `main` in GitHub                                                                         | The merge rules rest on prompts alone                                       | Owner, about 5 minutes                                   | 3.1     |
| 2   | Break each new guard for real before review, not in your head                                    | 20 of 33 send-backs since launch included a test that would not catch a bug | One small prompt PR                                      | 3.2     |
| 3   | Start Dev Frontend, Dev Backend, Designer and Ops when there is work, and slow their schedules   | Most scheduled shifts find nothing, and ready work still waits over an hour | One workflow PR, then the owner creates four tokens      | 3.3     |
| 4   | Collect run cost and results weekly, on a private page                                           | Nobody can say what a role costs today                                      | Coordinator, a small script                              | 3.4     |
| 5   | Write the Coordinator down as a role, and run it in short sessions                               | It is the only way rules change, and it exists only as one long chat        | One prompt PR                                            | 3.5     |
| 6   | Let agents go ahead with their recommendation after 48 hours, for choices that are cheap to undo | Decisions waited a median of 40 hours around launch                         | One prompt PR; the owner agrees the list of what is safe | 3.6     |

Worth a trial or a spike later: a network allowlist (4.1), a model and effort level per role (4.2), automatic mutation testing (4.3), and a GitHub identity per role (4.4).

Leave as they are: the pre-review steps, the API contracts, and the memory system (section 5).

## 2. How the evidence was gathered

- **Waits** come from the label history of every issue and PR: the time between one status label and the next.
- **Quiet shifts** are scheduled shifts of a role that posted no comment and opened no PR before the next one was due. A shift that only pushed commits or edited a ticket counts as quiet, so read these as an upper bound.
- **Send-backs** are QA comments that ask for changes. I read all 33 since launch (30 PRs) and sorted them by hand.
- **Cost** is the list price each session reports, not a bill. It is one recent run per role, so it shows the scale and not an average. The last proper comparison was on Dec 7.

| Wait (median)                      | Dec 2–7 | Dec 8–12 | Dec 13–18 | Dec 19–24 |
| ---------------------------------- | ------- | -------- | --------- | --------- |
| PR ready → QA's verdict            | 1.0 h   | 0.2 h    | 0.1 h     | 0.1 h     |
| Ticket ready → someone starts it   | 1.1 h   | 0.2 h    | 1.2 h     | 1.1 h     |
| Sent back → ready for review again | 0.9 h   | 1.0 h    | 1.8 h     | 1.8 h     |
| Issue waiting for the owner        | 12 h    | 40 h     | 3 h       | 20 h      |

The first row is the only step that starts on an event. It changed on Dec 8, when QA's start did.

## 3. Do now

### 3.1 Protect `main`

**Problem.** "Only QA merges", "never merge red" and "no direct pushes" are sentences in prompts. GitHub enforces none of them: `main` has no branch protection and no ruleset. Every agent acts through the owner's account, which is an admin. The only check is the Auditor looking for direct pushes afterwards. This was a plan limit while the repository was private; it is public now, and GitHub offers both features on public repositories for free.

**Options.**

1. Leave it, and rely on the Auditor.
2. Add a ruleset that requires a PR and green checks.
3. As 2, and also require an approving review. Agents share one account and GitHub doesn't let an author approve their own PR, so this would block every merge until roles have their own identities (4.4).

**Recommendation: option 2.** In Settings → Rules → Rulesets, add a branch ruleset for the default branch with an empty bypass list:

- require a pull request, with 0 approvals;
- require the status checks `check` and `rules`;
- block force pushes and deletions.

Leave "require branches to be up to date" off. QA already tests the merged result, and turning it on would make every open PR re-run after each merge.

**What it does not solve.** An agent with the owner's admin access could still edit the ruleset. It stops mistakes, not a determined bypass. In an emergency the owner can switch the ruleset off.

**Cost.** Five minutes, nothing per run.

### 3.2 Prove that a test catches the bug

**Problem.** QA breaks the code on purpose and checks that a test goes red. This is where most rework now comes from:

- 13 of the 33 send-backs since launch were only about tests that stay green when the behaviour is broken;
- 7 more included one such test next to another problem;
- 6 found a serious defect. Examples are saving yourself as your own opponent ([#428](https://github.com/HoloPollock/MagicTracking/pull/428)) and one team's data left on screen under another team's address ([#465](https://github.com/HoloPollock/MagicTracking/pull/465)).

Authors tick "every guard has a test that fails without it", but the checklist tells them to "mentally delete the guard". A send-back then costs about 1.8 hours and a second review.

**Options.**

1. Keep finding these in QA.
2. Change the checklist: delete or invert each new guard, run its test file, see red, restore it, and list what was broken in the PR.
3. Run a mutation-testing tool in CI (4.3).

**Recommendation: option 2 now.** It moves the same check to the person who can fix it at once. Judge it after two weeks by the share of send-backs that are only about tests.

**Cost.** A few minutes of test runs per PR.

### 3.3 Start agents when there is work

**Problem.** Only QA starts on an event. The other builders look at the board on a timer, which is slow when there is work and wasteful when there isn't:

| Role         | Scheduled shifts, Dec 19–23 | Quiet |
| ------------ | --------------------------- | ----- |
| Dev Frontend | 60                          | 51    |
| Dev Backend  | 60                          | 47    |
| Ops          | 60                          | 47    |
| Designer     | 30                          | 27    |
| Planner      | 40                          | 24    |

That is about 39 quiet shifts a day out of 50. The runs I checked with little to do cost $0.69 to $1.50 each, nearly all of it for reading the rules and the board. Meanwhile a ready ticket waited a median of 1.1 hours and a send-back 1.8 hours.

**Options.**

1. Keep the timers.
2. Slow the timers. Cheaper, but every wait grows.
3. Start a role when a label gives it work, with a slow timer as a backup.
4. Start every role on every event. The Dec 7 estimate put full events at about 15% more than timers.

**Recommendation: option 3.** Reuse the workflow that starts QA:

| Event                                                         | Starts                   |
| ------------------------------------------------------------- | ------------------------ |
| An issue gets `status:ready`                                  | The role in its `lane:*` |
| An issue gets `status:needs-design`                           | Designer                 |
| An issue gets `status:changes-requested` (QA labels both)     | The role in its `lane:*` |
| An issue gets `ask:<role>`, a new label for a direct question | That role                |
| An issue closes and its lane has more ready work              | The role in its `lane:*` |
| A production release fails on `main`                          | Ops                      |

Dev Frontend, Dev Backend, Designer and Ops drop to every 8 hours as a backup. The Planner stays at every 3 while a release is being built, because only it unblocks tickets. The `ask:<role>` label replaces most of the waiting for "→ 🤖 [Role]" comments, which routines cannot start from.

**Expected effect.** About 16 backup shifts and 13 event starts a day instead of 50 shifts, which is roughly $15 a day less at list price, with waits closer to QA's 0.1 hours. This is an estimate from label counts alone. Starts from closed tickets and from a role's own `ask:` label come on top, so the real saving is likely smaller; compare it after one week.

**What to build in from the start.** QA's version needed five PRs after the first trigger, for reasons worth not repeating:

- GitHub-event triggers on the routine fire once per label and start duplicates. Use the routine's API trigger from a workflow.
- Once the repository was public, a PR event could no longer start the job that holds the secret. Issue events run from `main`, so prefer them; a PR event needs the two-step relay.
- Only act when the owner's account set the label. An issue template can set labels for anyone who opens an issue.
- Several tickets often become ready together. Start one shift, because the agent works through the queue anyway.
- With slow timers, a half-done ticket or a queue behind the two-PR limit has no label event. Let a role ask for its own next shift, and check the lane when a ticket closes.
- The handoff issue's `Status: running` line must stop a second shift of the same role.
- Check the account's limits on routine starts. On Dec 24 the documentation gave 30 an hour per routine and 100 API starts an hour per account.

**Cost.** One workflow PR, one API token per routine (four), and a week of watching.

### 3.4 Know what a run costs

**Problem.** The last cost comparison was on Dec 7, and the models and schedules have changed since. The Auditor's weekly report can say how many PRs merged, but not what they cost. Section 3.3 and 4.2 both depend on this.

Each run already ends with a machine-readable result: cost, tokens, duration, subagents, and a closing summary. I read one per role on Dec 24:

| Role             | What the run did        | Reported cost |
| ---------------- | ----------------------- | ------------- |
| Dev Backend      | Nothing ready           | $0.69         |
| QA               | Nothing to review       | $0.71         |
| Ops              | Routine checks          | $0.83         |
| Security Auditor | Daily diff review       | $1.03         |
| Planner          | Board check, one ticket | $1.12         |
| Auditor          | Routine checks          | $1.50         |
| Dev Frontend     | Two PRs                 | $2.98         |
| Designer         | Two PRs                 | $3.17         |

**Options.** Agents could write their own cost into their handoff, but a run cannot know its final cost and would spend tokens reporting it. A hosted tracing tool is more than eight routines need.

**Recommendation.** The Coordinator collects the run results once a week and keeps a private page: runs, quiet runs, cost, and cost per merged PR, for each role. That page is also the missing overview of the team's runs. The Auditor's public weekly report gets only the counts.

**Cost.** A small script, then a few minutes a week.

### 3.5 Make the Coordinator a real role

**Problem.** The Coordinator has written 60 merged PRs, including the changes to agent rules and workflows, but no file describes it. Three things follow:

- Its knowledge lives in one conversation that has run since Dec 2. It has been summarised several times, and it is the most expensive session in the system because every step re-reads it.
- Approved rule changes wait until the owner opens that chat. Changes approved on Dec 17 merged on Dec 21 ([#535](https://github.com/HoloPollock/MagicTracking/pull/535)).
- A new project cannot copy it.

**Options.**

1. Leave it informal.
2. Write the role down, keep it as a chat the owner starts, and end the session when a topic is done.
3. Make it a tenth routine that prepares approved rule changes by itself.

**Recommendation: option 2, then consider 3.** `agents/coordinator.md` would cover what it may write, that it merges owner-only PRs only when the owner says so in chat, the PR steps, the checks after a merge, and a `Handoff: Coordinator` issue so that any new session can continue. Option 3 is useful only if approved changes keep waiting, and it would still stop at a draft PR.

**Cost.** One prompt PR. It should lower cost, since the current session is long.

### 3.6 Fewer decisions that wait

**Problem.** Agents stop when a choice isn't covered by a standing approval. Around launch the median wait was 40 hours, and six P0.5 spikes waited between 3 and 6 days. It was 20 hours in the last week, on only four items. The Planner's single list with "approve all recommended", first used on Dec 17, makes answering quicker, but the work still stops until the answer comes.

**Options.**

1. Keep today's rule.
2. Widen the standing approvals one by one.
3. Add a default: a choice that is cheap to undo goes ahead with the agent's recommendation after 48 hours without an answer.

**Recommendation: option 3, with a short list of what counts.** For example, wording, layout inside the design system, which existing pattern to follow, or the order of tickets in a milestone. The agent writes the date it will go ahead in the request, and the Auditor's daily summary lists each one, so the owner can stop or reverse it.

Never by default: anything about data, privacy, security, money, accounts, production, scope, or the agents' own rules. Those keep today's rule that only a verified owner comment counts.

**Cost.** One prompt PR. The risk is a choice the owner would have made differently, which is why the list has to stay short.

## 4. Try later

### 4.1 Limit the general environment's network

Every role but Ops runs with unrestricted network access. That was a fair trade while the repository was private. Now anyone can read it and, whenever GitHub's temporary limit on who can comment is off, anyone can write text that agents read. Agents are told to treat that text as data, but an allowlist also limits where a tricked agent could send something.

**Recommendation.** Try it on the Planner first, which needs little besides GitHub. Then make one allowlist for all the others: package registries, GitHub, the preview and production sites. Don't create an environment per role: the tools are the same, and each copy of the setup script is another one to maintain. Safari's engine, the one tool that was missing, is better served by the on-demand workflow. **Cost:** small, plus some failed runs while the list is completed.

### 4.2 Model and effort level per role

All eight routines run the same top-tier model, and none sets an effort level. The middle tier costs half as much per token, and subagents already use it for bulk reading.

**Recommendation.** Don't change models yet. Removing quiet shifts (3.3) saves without risking quality, and without 3.4 a loss in quality would go unseen. After that:

1. Set the effort level explicitly on each routine, so that a changed default can't alter the team unnoticed.
2. Lower the effort of one checking role, Ops or the Planner, for a week. Compare cost and missed work.
3. Only then try the middle tier on that role.

Leave the developers, QA and the Security Auditor until last. Judge by cost per merged PR, because a cheaper run that causes a send-back isn't cheaper. **Cost:** the owner edits a routine setting per trial.

### 4.3 Mutation testing in CI

A tool can do what QA does by hand: change the code in small ways and report the changes no test notices. Standard runners are free for public repositories. The risks are slow runs and noise from changes that don't matter.

**Recommendation.** If 3.2 doesn't bring test-only send-backs down within two weeks, spike it on the files changed in a PR under `shared/` and `server/`, as a report that doesn't block. **Cost:** one spike, about a day of agent time.

### 4.4 A GitHub identity per role

All agents post as the owner. That is why tags, the 🤖 prefix and the five-part test for an owner's approval exist, and why GitHub can't enforce "only QA merges". With an app identity per role, or just one for the agents and one for QA, GitHub could enforce both.

It is unclear whether routines can act as something other than the account that owns them. **Recommendation:** a spike that answers only that question. **On a new project, settle it on day one:** it is much harder to add later.

## 5. Keep as it is

- **Pre-review steps.** I expected to recommend fewer of them, because outside write-ups found that compulsory reviews add cost without accuracy. Here they earn their place: since launch, the Ponytail review led to a change on 53 of 77 developer PRs and the Vue review on 25 of 43. QA's two extra reviewers are the weakest, with 57 of 321 findings confirmed (18%). The owner chose to keep them on Dec 18; look again once 3.4 can show their cost.
- **API contracts.** One schema in `shared/contracts` used by both sides works. The failures came from around it: stubs that let calls through to the real server, and schemas loosened to suit old test data. Both are fixed or ticketed (stub guard, shared test builders from [#557](https://github.com/HoloPollock/MagicTracking/issues/557)). Finish those tickets first.
- **Memory.** Fresh sessions, a handoff issue per role and `docs/LEARNINGS.md` replaced sessions that cost $13–155 each over two days. One gap remains: five of the roles have never added a learning. That is fine for the auditors. For QA it means that repeated send-back reasons are not written down, so the Auditor's weekly report should turn any reason seen three times into a checklist line or a CI rule.
- **Rules in CI.** `Team rules` replaced several checks QA did by hand. Keep the habit: when a rule can be checked by a script, move it out of the prompts. The next candidate is stacked PRs, which QA has to send back because a squash merge would also land the other PR's commits ([#459](https://github.com/HoloPollock/MagicTracking/pull/459)).
- **The `Harness problems` issue** ([#488](https://github.com/HoloPollock/MagicTracking/issues/488)). It surfaced QA's double start and the test database image that the registry refused. Both were fixed.
- **Unused plugins.** Account plugins add about 20,000 tokens to the start of a session, but switching off the eight that no role uses saved only about 2,300. It isn't worth a rule.

## 6. For the next project

What to do differently from day one, in order:

1. **Give the agents their own GitHub identity**, separate from the owner's.
2. **Protect `main`** and require the checks before the first agent PR.
3. **Start with fresh sessions,** a handoff issue per role, and a learnings file. Never run a role as one long conversation.
4. **Start agents on events** and use a slow schedule as the backup. Build the duplicate guard first.
5. **Record cost and result per run** from the first day, so that every later choice has numbers.
6. **Split roles where independence matters:** builders, a reviewer who is the only one to merge, and one role with cloud access. Start with one auditor and add more when there is something for them to inspect.
7. **Put rules in CI, types and tests first,** and in prompts only when nothing else can hold them. Agents copy the code they find more reliably than the rules they read.
8. **Agree the standing approvals early,** including what may go ahead without an answer.
9. **Write prompts without dates or phases.** "Until launch" and "once the database exists" were still in the prompts weeks after they stopped being true.
