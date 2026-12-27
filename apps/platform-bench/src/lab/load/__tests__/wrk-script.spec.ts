import { WrkScript } from '../wrk-script.ts';

describe('WrkScript.write', () => {
  it('sets the request and prints the numbers at the end', () => {
    // When
    const script = WrkScript.write(
      { method: 'POST', path: '/echo', headers: { 'x-key': 'a "b"' } },
      '/tmp/body',
      1,
    );

    // Then
    expect(script).toContain('wrk.method = "POST"');
    expect(script).toContain('wrk.headers["x-key"] = "a \\"b\\""');
    expect(script).toContain('io.open("/tmp/body", "rb")');
    expect(script).toContain('done = function(summary, latency)');
    expect(script).not.toContain('request = function');
  });

  it('joins requests that go out together', () => {
    expect(WrkScript.write({ method: 'GET', path: '/', headers: {} }, null, 16)).toContain(
      'for index = 1, 16 do',
    );
  });
});

describe('WrkScript.parse', () => {
  it('reads the line of the script out of the report', () => {
    // Given
    const output = 'Running 1s test\nBENCH_SUMMARY {"requests":12,"p999":40}\n';

    // When / Then
    expect(WrkScript.parse(output)).toMatchObject({ requests: 12, p999: 40 });
  });

  it('finds nothing when wrk failed', () => {
    expect(WrkScript.parse('unable to connect')).toBeNull();
  });
});
