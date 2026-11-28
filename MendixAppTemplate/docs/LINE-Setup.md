# LINE two-way setup: follow and answer the generation from your phone

When this is set up, the pipeline:
- sends you progress in LINE (stage started or finished, a heartbeat every 30 min, budget warnings);
- asks you in LINE when it needs you: agent questions, stage reviews and limit pauses.

You answer by replying in the chat, and the PowerShell window continues. The keyboard keeps
working too: whichever answer comes first is used.

Total setup time is about 45 minutes, once per PC and user. Everything here is free for one person.

```text
 PowerShell (ICX)  --push message------------------------------------------>  LINE app on your phone
        ^                                                                         |  you reply
        |  GET /poll every 5 s (outbound HTTPS, token)                            v
   Cloudflare Worker "icx-line" (line-relay\worker.js)  <--webhook POST /line--  LINE platform
```

Why a relay: LINE delivers your replies only by calling a public HTTPS address (a webhook). Your
PC can't receive calls from the internet, so the small Worker receives the reply and keeps it
until ICX collects it. The PC only makes outgoing calls.

---

## Part A: LINE Official Account with the Messaging API (15 min)

1. Open https://developers.line.biz/console/ and sign in with your LINE account.
2. **Create a provider**, for example `ICX`.
3. Create the bot: in the provider, choose **Create a Messaging API channel**. LINE asks you to
   create a **LINE Official Account** first. Fill in the form (account name `ICX Pipeline`,
   your country, any business category) and finish.
4. In **LINE Official Account Manager** (https://manager.line.biz) open the new account:
   - **Settings → Messaging API → Enable Messaging API**, and choose the provider `ICX`.
   - **Settings → Response settings:** **Webhooks ON**, **Auto-response messages OFF**,
     Greeting message as you like.
   The page **Settings → Messaging API** in the Manager also shows the **Channel secret** and a
   **Webhook URL** box. You can copy the secret there. Leave the Webhook URL empty for now (part C).
5. Open https://developers.line.biz/console/ (not the Manager), click the provider `ICX`, then the
   channel `ICX Pipeline`:
   - **Basic settings → Channel secret:** copy it (it's needed in part B), if you haven't already.
   - **Messaging API** tab → scroll to the bottom → **Channel access token (long-lived) → Issue:**
     copy it (it's needed in part D).
   - **Messaging API** tab → top section **Bot information** → **QR code**. Scan it with your
     phone's LINE app and **add the bot as a friend**.

   No QR code? Any one of these also works:
   - In the Manager (https://manager.line.biz): **Home → Gain friends → Add friend tools → QR code**.
   - On your phone, in LINE: **Home → Add friends (person icon) → Search → ID**, then enter the
     bot's **Basic ID**. It is shown under the account name in the Manager and looks like
     `@123abcde`; include the `@`.

   You add the bot from **your personal LINE**, even though you created the Official Account with
   the same login. The Official Account is a separate bot account, and your personal LINE chats
   with it like with any friend.

Keep both values private. They are never written to any project file. ICX stores them
DPAPI-encrypted for your Windows user only (`%LOCALAPPDATA%\ICX\notify.dat`).

## Part B: Relay on Cloudflare Workers (15 min)

1. Create a free account at https://dash.cloudflare.com/sign-up and sign in.
2. **Create the store:** **Storage & Databases → Workers KV → Create** (in older dashboards:
   Workers & Pages → KV). Name it `icx-line`.
3. **Create the Worker:** **Workers & Pages → Create → Worker** (start from "Hello World"). Name it
   `icx-line`, then click **Deploy**.
4. **Paste the code:** click **Edit code**, delete everything, paste the full content of
   `line-relay\worker.js` from this template, then click **Deploy**.
5. **Bind the store:** Worker `icx-line` → **Settings → Bindings → Add → KV namespace**. Use the
   variable name **`Q`** (capital Q) and the namespace `icx-line`, then save.
6. **Create a relay token** in PowerShell. It is a random password between ICX and the Worker:
   ```powershell
   $b = New-Object byte[] 24; [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($b); ($b | ForEach-Object { $_.ToString('x2') }) -join ''
   ```
   Copy the 48-character result.
7. **Secrets:** Worker → **Settings → Variables and Secrets → Add**, type **Secret**, for each of these:

   | Name | Value |
   |---|---|
   | `LINE_CHANNEL_SECRET` | Channel secret from A5 |
   | `RELAY_TOKEN` | Token from B6 |
   | `LINE_CHANNEL_TOKEN` (optional) | Channel access token from A5. The bot then answers "Got it" immediately |

   Then click **Deploy**.
8. **Check it:** open `https://icx-line.<your-subdomain>.workers.dev/health` in a browser. It
   should show `ok`. The full address is shown on the Worker's overview page.

> Company policy: messages leave the company network through LINE and Cloudflare. ICX sends
> only stage names, short summaries and questions. Don't use it for customer data or secrets,
> and check with IT whether personal LINE or Cloudflare accounts are allowed for this work.

## Part C: Connect LINE to the relay (5 min)

1. In https://developers.line.biz/console/ → channel `ICX Pipeline` → **Messaging API**:
   - **Webhook URL:** `https://icx-line.<your-subdomain>.workers.dev/line` (it must end with `/line`) → **Update**
   - **Verify:** must show **Success**
   - **Use webhook:** **ON**
2. Send `hi` to the bot from your phone. If you set `LINE_CHANNEL_TOKEN`, it replies "Got it…".

## Part D: Connect ICX (5 min)

In this template folder:

```powershell
.\ICX.ps1 -SetupLine
```

1. Paste the **channel access token** (input is hidden).
2. Enter the **relay URL**: `https://icx-line.<your-subdomain>.workers.dev`.
3. Paste the **relay token** from B6 (hidden). ICX checks that the relay accepts it.
4. When asked, send **`hello`** to the bot from your phone. ICX shows your LINE user id (masked)
   and saves it. **Only this user can answer ICX.**
5. Round trip test: your phone gets "ICX test: please reply…". Reply anything, and the
   PowerShell window shows `Round trip OK. Reply: …`.

You can repeat the round trip later with `.\ICX.ps1 -TestLine`.

## Part E: Test that LINE answers keep the command line running (no tokens)

```powershell
.\ICX.ps1 -TestLineAgent
```

This runs the real guided pipeline code for one stage with a **stand-in agent**. It uses no LLM
and no Mendix project, so it costs nothing. The EUR figures it shows are simulated.

| # | Your phone shows | You reply | The PowerShell window |
|---|---|---|---|
| 1 | `Stage P Kickoff (demo) has questions: Q1. Which roles exist? Q2. SLA hours?` | `Q1 Agent and Requester` (new line) `Q2 8 hours` | `Answer received from LINE …`, then the agent continues **in the same session** |
| 2 | `Stage P Kickoff (demo) is ready for review. Gate: PASS` | `approve` | `Stage P approved.` |
| 3 | `DEMO PASSED: your LINE answers kept the command line running.` | none | `DEMO PASSED …` |

While it waits, try `status` (you get the current stage and spend) and some random text (you get
"Not understood" and the reply options). Replies take 5–60 seconds to arrive, because the relay
store is eventually consistent.

## Part F: Real test with a tiny app (optional, about EUR 0.50–1)

Use a **spare copy** of the template, because the copy then belongs to VisitorLog:

```powershell
Copy-Item C:\Tony\RootCode\MendixVibe\MendixAppTemplate C:\Apps\VisitorLog -Recurse
cd C:\Apps\VisitorLog
Copy-Item .\samples\VisitorLog\* .\requirements -Recurse -Force
.\ICX.ps1 -Project VisitorLog -Through P
```

This creates `C:\Apps\VisitorLog\mxapps\VisitorLog.mpr` and runs **only stage P**, where the real
agent asks real questions. Answer them in LINE.

---

## Reply reference (what you can type in LINE)

| When ICX asks… | Reply |
|---|---|
| Agent questions | One message starting with `Q1`, e.g. `Q1 Agent and Requester` (new line) `Q2 8 hours`. Or `answer <text>`. Or `stop` to answer later at the PC |
| Stage review | `approve` · `feedback <what to change>` · `stop` |
| Hard gate still not PASS after sign-off | `approve anyway` · `no` |
| Paused (limit, budget, error) | `continue` · `wait <minutes>` · `budget <EUR>` (new total) · `stop` |
| Next stage (only if `auto_start_stages` is false) | `start` · `stop` |
| Any time ICX is waiting | `status` |

Only answers and decisions are accepted. The phone can't run commands, change the API key or
model, or read files. Every answer from LINE is logged in `mxapps\.icx\decisions.md` with
"via LINE".

## Message volume and cost

Messages ICX pushes count toward your LINE Official Account plan's monthly free message quota
(replies from the Worker are not counted). A typical app sends 30–60 pushes:
- start and finish of 8 stages;
- heartbeats every 30 minutes while the agent works;
- questions, reviews and the acknowledgements.

To send fewer, raise `notify_heartbeat_minutes` in `script\config.local.json`.

## Troubleshooting

| Problem | Fix |
|---|---|
| `-SetupLine`: "Relay check failed … 403" | The relay token in ICX differs from the `RELAY_TOKEN` secret, or the secret was saved but not deployed |
| "Relay check failed … 500" | The KV binding is missing or not named `Q` |
| LINE **Verify** fails | The webhook URL must end with `/line`; `LINE_CHANNEL_SECRET` must be the *channel secret* (not the token) |
| "No message arrived" during setup | "Use webhook" OFF, bot not added as a friend, or auto-response ON taking the message |
| Push messages don't arrive | The channel access token is wrong or expired: run `-SetupLine` again. Errors are in `%LOCALAPPDATA%\ICX\notify-errors.log` |
| Replies arrive slowly | Normal: up to about 60 s (Workers KV). The keyboard always works immediately |
| Turn it off | `.\ICX.ps1 -SetupNotify` → `0` |
