// A node:test reporter that writes one JSON line per finished test (not per suite).
export default async function* reporter(source) {
  for await (const event of source) {
    if (event.type === 'test:diagnostic' && /seed/i.test(event.data.message)) {
      yield `${JSON.stringify({ seed: Number(event.data.message.match(/\d+/)?.[0]) })}\n`;
      continue;
    }
    if (event.type !== 'test:pass' && event.type !== 'test:fail') continue;
    const d = event.data;
    if (d.details?.type === 'suite') continue;
    const err = d.details?.error;
    yield `${JSON.stringify({
      file: d.file ? d.file.split('/test/').pop() : null,
      name: d.name,
      ok: event.type === 'test:pass',
      error: err
        ? String(err.cause?.message ?? err.message)
            .split('\n')
            .slice(0, 6)
            .join('\n')
        : undefined,
    })}\n`;
  }
}
