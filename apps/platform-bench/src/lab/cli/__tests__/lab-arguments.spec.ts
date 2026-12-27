import { InvalidLabOptionError } from '../../errors/invalid-lab-option.error.ts';
import { UnknownLabNameError } from '../../errors/unknown-lab-name.error.ts';
import { LabArguments } from '../lab-arguments.ts';

describe('LabArguments.parse', () => {
  it('measures everything in five rounds when nothing is said', () => {
    // When
    const { options, place } = LabArguments.parse('run', []);

    // Then
    expect(options).toMatchObject({ rounds: 5, warmupMs: 5000, durationMs: 10_000, rate: null });
    expect(options.scenarios.length).toBeGreaterThan(40);
    expect(place).toMatchObject({ resumes: false, agentUrl: null, maxMinutes: Infinity });
    expect(place.outputPath).toMatch(/results\/.+\.json$/);
  });

  it('takes a warm-up of nothing and parts of a second', () => {
    // When
    const { options } = LabArguments.parse('run', ['--warmup', '0', '--duration', '0.3']);

    // Then
    expect(options).toMatchObject({ warmupMs: 0, durationMs: 300 });
  });

  it('makes a quick run short', () => {
    expect(LabArguments.parse('quick', []).options).toMatchObject({
      isQuick: true,
      rounds: 1,
      maxClients: 100,
      generator: 'built-in',
    });
  });

  it('reads limits, names and places', () => {
    // When
    const { options, place } = LabArguments.parse('run', [
      '--scenarios',
      'ws,text',
      '--targets',
      'express',
      '--nice',
      '19',
      '--server-cores',
      '0-1',
      '--load-cores',
      '2,3',
      '--memory-limit',
      '2048',
      '--output',
      'new.json',
      '--max-minutes',
      '30',
      '--agent',
      'http://10.0.0.2:4500',
    ]);

    // Then
    expect(options.scenarios).toEqual([
      'text',
      'ws-echo',
      'ws-broadcast',
      'ws-connect',
      'ws-idle-1000',
      'ws-idle-10000',
    ]);

    expect(options.targets).toEqual(['express']);
    expect(options.serverLimits).toEqual({ cores: '0-1', nice: 19, memoryMb: 2048 });
    expect(options.loadLimits).toEqual({ cores: '2,3', nice: 19, memoryMb: null });
    expect(place).toMatchObject({ resumes: false, outputPath: 'new.json', maxMinutes: 30 });
  });

  it('goes on with a file, and refuses what would do nothing then', () => {
    // Given
    const resume = ['--resume', 'old.json', '--max-minutes', '30', '--agent', 'http://10.0.0.2'];

    // When / Then
    expect(LabArguments.parse('run', resume).place).toMatchObject({
      resumes: true,
      outputPath: 'old.json',
      maxMinutes: 30,
    });

    expect(() => LabArguments.parse('run', [...resume, '--rounds', '10'])).toThrow(
      /--rounds has no effect/,
    );
  });

  it.each([
    ['--rounds', '0'],
    ['--rounds', '1.5'],
    ['--duration', 'long'],
    ['--duration', '0'],
    ['--memory-limit', '0'],
    ['--nice', '20'],
    ['--server-cores', '0; reboot'],
    ['--generator', 'ab'],
  ])('refuses %s %s', (name, value) => {
    expect(() => LabArguments.parse('run', [name, value])).toThrow(InvalidLabOptionError);
  });

  it.each([
    ['--scenarios', 'jason'],
    ['--targets', 'koa'],
  ])('refuses names it does not know: %s %s', (name, value) => {
    expect(() => LabArguments.parse('run', [name, value])).toThrow(UnknownLabNameError);
  });
});
