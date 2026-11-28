# LINE two-way: follow and answer the agent from your phone

Same design as MendixAppTemplate (ICX). When set up, the agent:
- sends progress to LINE (stage started/finished, a heartbeat every 30 min, budget warnings);
- asks you in LINE when it needs you: questions, reviews (plan, delivery, defect rounds) and pauses.

You reply in the chat and the PowerShell window continues. The keyboard keeps working too:
whichever answer comes first is used.

```text
 PowerShell (AGENT.ps1) --push message----------------------------------------->  LINE app
        ^                                                                            | you reply
        |  GET /poll every 5 s (outbound HTTPS, relay token)                         v
   Cloudflare Worker (line-relay\worker.js)  <----- webhook POST /line -----  LINE platform
```

The PC only makes outgoing calls; no tunnel, no open port.

## Fastest path: you already set up LINE for MendixAppTemplate

The relay protocol is identical, so the same bot and Worker work for both:

```powershell
.\AGENT.ps1 -SetupLine      # answer Y to "Reuse the same bot and relay?"
```

It copies the encrypted ICX settings (`%LOCALAPPDATA%\ICX\notify.dat`) into
`%LOCALAPPDATA%\AIAgent\notify.dat` (DPAPI, your Windows user only) and runs a round-trip test.

**One rule when sharing:** the relay gives each reply to the first program that polls.
Don't have ICX and AGENT waiting for a LINE answer at the same moment. If you run both a lot,
deploy a second Worker (part B below, name it `agent-line`) and a second LINE channel.

## New setup (about 45 minutes, once per PC and user)

### Part A: LINE Official Account with the Messaging API

1. https://developers.line.biz/console/ → sign in → **Create a provider** (e.g. `AIAgent`).
2. **Create a Messaging API channel**. LINE asks you to create a **LINE Official Account** first
   (name e.g. `AI Agent`). Finish the form.
3. In **LINE Official Account Manager** (https://manager.line.biz): **Settings → Messaging API →
   Enable**; **Settings → Response settings:** Webhooks **ON**, Auto-response **OFF**.
4. In the Developers console, channel:
   - **Basic settings → Channel secret:** copy (part B).
   - **Messaging API → Channel access token (long-lived) → Issue:** copy (part D).
   - **Messaging API → QR code:** scan with your phone and **add the bot as a friend**.

### Part B: Relay on Cloudflare Workers (free)

1. https://dash.cloudflare.com/sign-up → sign in.
2. **Storage & Databases → Workers KV → Create**, name `agent-line`.
3. **Workers & Pages → Create → Worker** ("Hello World"), name `agent-line`, **Deploy**.
4. **Edit code**: replace everything with `line-relay\worker.js` from this folder, **Deploy**.
5. Worker → **Settings → Bindings → Add → KV namespace**: variable name **`Q`**, namespace `agent-line`.
6. Make a relay token in PowerShell and copy the 48 characters:
   ```powershell
   $b = New-Object byte[] 24; [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($b); ($b | ForEach-Object { $_.ToString('x2') }) -join ''
   ```
7. Worker → **Settings → Variables and Secrets → Add** (type Secret), then **Deploy**:

   | Name | Value |
   |---|---|
   | `LINE_CHANNEL_SECRET` | Channel secret (A4) |
   | `RELAY_TOKEN` | token from B6 |
   | `LINE_CHANNEL_TOKEN` (optional) | Channel access token; the bot then answers "Got it" at once |

8. Open `https://agent-line.<your-subdomain>.workers.dev/health` → shows `ok`.

> Company policy: messages pass through LINE and Cloudflare. The agent sends stage names,
> short summaries and questions only. Don't use it for customer data or secrets; check with IT.

### Part C: Connect LINE to the relay

Developers console → channel → **Messaging API**: Webhook URL
`https://agent-line.<your-subdomain>.workers.dev/line` (must end with `/line`) → **Update** →
**Verify** = Success → **Use webhook ON**.

### Part D: Connect the agent

```powershell
.\AGENT.ps1 -SetupLine     # token (hidden), relay URL, relay token (hidden), then send "hello" from your phone
.\AGENT.ps1 -TestLine      # round trip again later
.\AGENT.ps1 -TestLineAgent # no-token rehearsal of the whole flow: questions, screenshots, release, done
.\AGENT.ps1 -LineOff       # turn LINE off for this Windows user
```

Only the LINE user who sent `hello` during setup can answer the agent.

## Screenshots in LINE (UI review): update the Worker once

LINE shows an image only from a public HTTPS URL, so the relay also stores screenshots for 2 days
(`POST /upload` with your relay token, `GET /img/<random id>`). Relays deployed before this
feature only know `/line` and `/poll`. To update one (yours or the shared ICX one):

1. Cloudflare dashboard → Workers & Pages → your Worker (`agent-line` or `icx-line`) → **Edit code**.
2. Replace everything with this folder's `line-relay\worker.js` → **Deploy**. Secrets and the KV
   binding stay as they are. ICX keeps working: its routes are unchanged.
3. Check: `.\AGENT.ps1 -TestLine` ends with "supports screenshots" and sends a test image.
   Screenshots of an earlier UI review can be sent again with `.\AGENT.ps1 -SendScreens`.

If the Worker is not updated, the UI review still works: LINE gets the list of screenshots as text
with a note "images could not be uploaded", and the files are in `screens\run-N\` on the PC.

Privacy: anyone with an image URL can open it until it expires (2 days); the id is 128-bit random
and never listed. Use demo data in the app under test, never real personal data.
Each review costs 1 push per 5 images (text + 4 images in the first push) toward your LINE quota.

## What you can reply

| When the agent asks... | Reply |
|---|---|
| Questions | `Q1 <answer>` (new line) `Q2 <answer>`, or `answer <text>`, or `stop` |
| Review (plan, delivery, defect round) | `approve` · `feedback <what to change>` · `stop` |
| UI review (numbered screenshots) | `approve` · one line per screenshot: `2 make the header blue` (new line) `4 bigger buttons` · `feedback <general change>` · `stop` |
| Paused (limit, budget, error) | `continue` · `wait <minutes>` · `budget <EUR>` · `stop` |
| Delivered (final test result + how to start), task stays open | `done` (close) · `fix <problem>` · `change <request>` · `ui` (screens again) · `guide` (guide + final test again) · `stop` (answer later) |
| Any time it is waiting | `status` |

The phone can only answer and decide. It cannot run commands, change keys or read files.
Every LINE answer is logged in `memory\decisions.md` with "(via LINE)".

## Troubleshooting

| Problem | Fix |
|---|---|
| "Relay check failed ... 403" | Relay token differs from the `RELAY_TOKEN` secret, or the secret was not deployed |
| "Relay check failed ... 500" | KV binding missing or not named `Q` |
| LINE **Verify** fails | Webhook URL must end with `/line`; `LINE_CHANNEL_SECRET` must be the channel *secret* |
| No message during setup | Use webhook OFF, bot not a friend, or auto-response ON |
| Pushes don't arrive | Token wrong/expired: run `-SetupLine` again. Errors: `%LOCALAPPDATA%\AIAgent\notify-errors.log` |
| A reply was "lost" | ICX (or another agent) polled the same relay at that moment; answer again |
