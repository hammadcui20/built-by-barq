# AgentFlow

Agents that do the routine work of each department, and ask a person before anything leaves the business.

The showcase: a customer asks for a price. The agent looks them up, checks stock, prepares a quotation with their agreed discount, and stops. A person sees the quotation next to every step that led to it, then approves it, sends it back with a note, or rejects it. All of it is written to a log that shows if anyone changes it later.

## Run it

It needs Node 22.13 or later.

```bash
npm install
npm start
```

Open http://localhost:4870, enter your name, create the Quotations agent and pick an example request. It starts with sample stock, customers and invoices. To use your own, remove the samples in Settings, then import CSV files from Records. An import shows what it will add and update first, and leaves columns that are not in the file alone.

## Two ways to run agents

Without a Claude key, agents run on **built-in rules, not AI**. The rules cover the three ready-made agents and read simple orders. When a request is unclear they write back and ask, and that message needs approval too. The interface always says which one is running.

With Claude, agents read any request and follow instructions you write. Sign in, then restart:

```bash
ant auth login   # or set ANTHROPIC_API_KEY, ant CLI: https://platform.claude.com/docs/en/cli-sdks-libraries/cli/quickstart
npm start
```

It uses `claude-opus-5-6`, which needs 30-day data retention on your Claude organization. Server-side fallbacks are on, so if a safety classifier declines a request, another Claude model can answer it. `src/claude.mjs` holds both choices.

## What an agent can and cannot do

- An agent uses only the tools you tick for it. Everything else is refused and logged.
- Tools that send something, or change another system, wait for a person. Only quotations can have an amount below which they go out alone.
- Even below that amount it asks when the customer is not on file, stock is short, or the discount is above the one agreed.
- The server works out prices, totals and recipients from your records. An agent cannot set them, and neither can the text of a request.
- An approval covers exactly what was on screen. If the recipient, amount, stock warning or document has changed since, nothing goes out and the reviewer is asked to look again.
- A repeat order or reminder is left out, or flagged, while an earlier one is still waiting.
- A run stops after 24 turns or 60 tool calls.

## Connect it

| What | How |
| --- | --- |
| Requests in | Each agent has an inbox address and key on its page. Send JSON with `email`, `name`, `subject` and `text`. An `Idempotency-Key` header stops repeats. |
| Email out | Set `AGENTFLOW_MAIL_WEBHOOK` to an https address that accepts `{id, to, subject, text, attachment}` as JSON. `attachment` is the quotation or order as data, so your email service lays it out. Without this, approved messages wait in the outbox and are not sent. Send them yourself and mark them, or discard them. Connecting a service later does not release them on its own. |
| Other systems | Add an API under Connections. If it needs a key, set the key in a variable starting with `AGENTFLOW_KEY_`. |

Connections accept only https and refuse addresses inside your own network. `AGENTFLOW_ALLOW_PRIVATE=1` lifts that.

## Settings on the server

| Variable | Default | Use |
| --- | --- | --- |
| `PORT`, `HOST` | `4870`, `127.0.0.1` | Any other host needs a password |
| `AGENTFLOW_PASSWORD` | none | One password for the team, 12 characters or more |
| `AGENTFLOW_DATA` | `data/agentflow.db` | Where the SQLite database lives |
| `AGENTFLOW_ENGINE` | automatic | `claude` or `rules` |

Put it behind https before you open it to other computers.

## Limits

- People type their own name and share one password. There are no separate accounts or roles, so the log shows the name that was entered, not a verified identity.
- The audit log shows a changed entry, but someone with the database file could rebuild the whole log. Keep the CSV export somewhere else if that matters to you.
- It runs as one server process.

## Files

```
server.mjs         starts everything
src/app.mjs        routes, sessions, imports
src/engine.mjs     runs agents and holds the approval gate
src/tools.mjs      every tool, and what a reviewer is shown
src/rules.mjs      the built-in rules
src/claude.mjs     the Claude planner
src/net.mjs        outgoing calls and address checks
src/db.mjs         tables and the sealed log
public/            the interface, no build step
```

```bash
npm test
```
