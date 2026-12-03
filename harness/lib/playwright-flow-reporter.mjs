import fs from 'node:fs';

function* stepsOf(steps) {
  for (const step of steps) {
    yield step;
    yield* stepsOf(step.steps || []);
  }
}

// Collect the first real browser navigation and Playwright's verdict, without keeping credentials or raw test logs.
export default class FlowReporter {
  onBegin(config, suite) {
    this.server = config.webServer;
    this.suite = suite;
  }

  onEnd() {
    const server = this.server;
    const cases = (this.suite?.allTests() || []).map(test => {
      const result = test.results[0];
      const steps = [...stepsOf(result?.steps || [])];
      const goto = steps.find(step => step.category === 'pw:api' && (step.title === 'Navigate' || /^page\.goto\b/.test(step.title)));
      const skipped = test.expectedStatus === 'skipped' || result?.status === 'skipped';
      const passed = test.expectedStatus === 'passed' && test.outcome() === 'expected' && test.results.length === 1 && result.status === 'passed';
      let start;
      if (goto && !goto.error) {
        try {
          const url = new URL(goto.params?.url || goto.subtitle, test.parent.project()?.use.baseURL || server?.url);
          start = { origin: url.origin, path: `${url.pathname}${url.search}${url.hash}` };
        } catch { /* No observable entry point. */ }
      }
      return { name: test.title, file: test.location.file, status: skipped ? 'skipped' : passed ? 'passed' : 'failed', start, asserted: steps.some(step => step.category === 'expect' && !step.error) };
    });
    fs.writeFileSync(process.env.MXTOX_FLOW_REPORT, JSON.stringify({ server: server && { url: server.url, startsBuild: !!server.command && server.reuseExistingServer === false }, cases }));
  }
}
