import type { LabRequest } from '../types/scenario.ts';
import type { WrkSummary } from '../types/wrk.ts';

/**
 * The script that wrk runs for a scenario, and the numbers it prints.
 *
 * Why: the text report of wrk rounds its numbers and has no p99.9. The script is called only
 * before and after the load, so it costs nothing in between; with pipelining, once per batch too.
 */
export abstract class WrkScript {
  private static readonly marker = 'BENCH_SUMMARY';

  /** `bodyPath` is a file with the body, as Lua has no bytes in its text. */
  public static write(
    { method, path, headers }: LabRequest,
    bodyPath: string | null,
    pipelining: number,
  ): string {
    const headerLines = Object.entries(headers).map(
      ([name, value]) => `wrk.headers[${JSON.stringify(name)}] = ${JSON.stringify(value)}`,
    );

    return [
      `wrk.method = ${JSON.stringify(method)}`,
      `wrk.path = ${JSON.stringify(path)}`,
      ...headerLines,
      ...(bodyPath === null ? [] : [WrkScript.writeBody(bodyPath)]),
      ...(pipelining === 1 ? [] : [WrkScript.writePipeline(pipelining)]),
      WrkScript.writeDone(),
      '',
    ].join('\n');
  }

  public static parse(output: string): WrkSummary | null {
    const line = output.split('\n').find((text) => text.startsWith(WrkScript.marker));

    return line === undefined ? null : JSON.parse(line.slice(WrkScript.marker.length));
  }

  private static writeBody(bodyPath: string): string {
    return `local file = assert(io.open(${JSON.stringify(bodyPath)}, "rb"))
wrk.body = file:read("*a")
file:close()`;
  }

  private static writePipeline(depth: number): string {
    return `local requests
init = function()
  local parts = {}
  for index = 1, ${depth} do parts[index] = wrk.format() end
  requests = table.concat(parts)
end
request = function() return requests end`;
  }

  private static writeDone(): string {
    return `done = function(summary, latency)
  local errors = summary.errors
  io.write(string.format(
    '${WrkScript.marker} {"requests":%d,"bytes":%.0f,"microseconds":%d,"socketErrors":%d,' ..
    '"statusErrors":%d,"p50":%d,"p90":%d,"p99":%d,"p999":%d}\\n',
    summary.requests, summary.bytes, summary.duration,
    errors.connect + errors.read + errors.write + errors.timeout, errors.status,
    latency:percentile(50), latency:percentile(90),
    latency:percentile(99), latency:percentile(99.9)
  ))
end`;
  }
}
