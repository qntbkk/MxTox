# Marketplace packages (this help file is not imported)

Put Mendix Marketplace modules or widgets here as `.mpk` files when you want the agent to use
a specific package, or when this PC has no Mendix token (`.\ICX.ps1 -SetupMarketplace`).

The agent installs them with `mxcli marketplace install --file`. No token is needed for that.

## How to get a .mpk by hand

1. Open https://marketplace.mendix.com and sign in.
2. Find the component, for example "Email Connector".
3. Open **Releases**. Pick the newest release whose **Minimum Mendix version** is 11.12 or lower.
4. Click **Download** and save the `.mpk` file in this folder.

## Tell the agent what each one is for (optional)

Add a line per package to `packages.md` in this folder:

| File | What it is for |
|---|---|
| EmailConnector-3.x.mpk | Send workflow notifications through the Gmail SMTP server |

## With a token (recommended)

Run `.\ICX.ps1 -SetupMarketplace` once per PC. The agent then searches, downloads and installs
compatible versions by itself, and writes what it installed to `mxapps\docs\marketplace.md`.
Files you put here are used first.

Don't put passwords or SMTP credentials here. The agent creates empty constants for them and
lists them in `mxapps\docs\HANDOFF.md`, so you can enter them in Studio Pro or at deployment.
