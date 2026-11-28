# UI testing and screenshots with Playwright (headless)

## Setup on Windows
Python: `python -m pip install playwright` then `python -m playwright install chromium`
(downloads the browser once, about 150 MB; behind a company proxy set HTTPS_PROXY first).
Node: `npm i -D @playwright/test` then `npx playwright install chromium`.

## Start the app, test, always stop it
```python
import subprocess, time, urllib.request, sys
proc = subprocess.Popen([sys.executable, '-m', 'uvicorn', 'app.main:app', '--port', '8765'], cwd='workspace/app/backend')
try:
    for _ in range(60):                       # wait until the server answers
        try: urllib.request.urlopen('http://127.0.0.1:8765/health', timeout=1); break
        except Exception: time.sleep(0.5)
    run_ui_tests('http://127.0.0.1:8765', out_dir)
finally:
    proc.terminate(); proc.wait(timeout=10)
```
A Vite dev server: `npm run dev -- --port 5199 --strictPort`; for screenshots prefer the production
build (`npm run build` + `npm run preview`) so the result matches what users get.
On Windows kill the whole tree if needed: `taskkill /PID <pid> /T /F`.

## Capture script pattern (Python, sync API)
```python
from playwright.sync_api import sync_playwright
import json, pathlib

def run_ui_tests(base, out_dir, viewports=(('desktop', 1366, 768),)):
    out = pathlib.Path(out_dir); out.mkdir(parents=True, exist_ok=True)
    shots, problems = [], []
    with sync_playwright() as p:
        browser = p.chromium.launch()            # headless by default
        for name, w, h in viewports:
            page = browser.new_page(viewport={'width': w, 'height': h})
            page.on('console', lambda m: m.type == 'error' and problems.append(f'console: {m.text}'))
            page.on('response', lambda r: r.status >= 400 and problems.append(f'{r.status} {r.url}'))
            def snap(title, note=''):
                f = f'{len(shots) + 1:02d}-{title.lower().replace(" ", "-")[:40]}.png'
                page.screenshot(path=str(out / f), full_page=True)
                shots.append({'file': f, 'title': f'{title} ({name})', 'url': page.url, 'notes': note})
            page.goto(base + '/', wait_until='networkidle'); snap('Home')
            page.get_by_label('Email').fill('demo@example.com')
            page.get_by_role('button', name='Sign in').click()
            page.wait_for_load_state('networkidle'); snap('Dashboard after login')
        browser.close()
    (out / 'manifest.json').write_text(json.dumps(shots, indent=2), encoding='utf-8')
    return problems
```
- Locate elements by role/label/text (`get_by_role`, `get_by_label`), not by CSS classes that change.
- Wait for state (`wait_for_load_state('networkidle')`, `expect(locator).to_be_visible()`), never fixed sleeps.
- Disable animations for stable images: `page.add_style_tag(content='*{transition:none!important;animation:none!important}')`.
- Fonts: wait for `document.fonts.ready` before capturing, or text renders in a fallback font.
- Dates and random data on screen: seed the test data so screenshots are comparable between runs.

## What to check while capturing
Console errors, 4xx/5xx responses, broken images (`naturalWidth == 0`), horizontal scrollbars
(`document.documentElement.scrollWidth > innerWidth`), text cut off, buttons outside the viewport on
mobile, form fields without labels, contrast of text on coloured backgrounds, empty and error
states (no data, server down, validation messages).

## Screenshot hygiene
Full page for long pages; one screenshot per meaningful state; numbered names (01-, 02-) in flow
order; short titles; no real personal data or secrets on screen (use demo users).
Very tall pages (> 8000 px) are hard to read on a phone: capture the visible viewport plus a
separate screenshot of the important section (`locator.screenshot()`).

## Design feedback loop
Operators answer per screenshot number ("2 make the header blue"). Change styles centrally
(theme variables / design tokens / Tailwind config) rather than per page, re-run the full UI test,
and capture all screens again so the operator compares complete runs.
