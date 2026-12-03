// A Node test reporter. The harness directs this output to a fresh report file.
export default async function* report(events) {
  const cases = [];
  for await (const event of events) {
    const data = event.data;
    if (!['test:pass', 'test:fail'].includes(event.type) || data.details?.type === 'suite' || !data.file) continue;
    const status = data.skip || data.todo ? 'skipped' : event.type === 'test:pass' ? 'passed' : 'failed';
    cases.push({ name: data.name, file: data.file, status });
  }
  yield JSON.stringify(cases);
}
