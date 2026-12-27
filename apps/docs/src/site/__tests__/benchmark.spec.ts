import type { Comparison, Machine, ScenarioNumbers, Spread } from '../benchmark-data.ts';
import { Benchmark } from '../benchmark.ts';

const steady = (value: number): Spread => [value, value, value];

const buildScenario = (
  targets: Readonly<Record<string, Spread>>,
  name = 'json-small',
): ScenarioNumbers => ({
  name,
  group: 'basics',
  about: '',
  load: '64 connections at full load, then 1000 requests per second',
  targets: Object.fromEntries(
    Object.entries(targets).map(([id, throughput]) => [id, { throughput }]),
  ),
});

const readRatios = (ratios: readonly number[]): readonly Comparison[] =>
  ratios.flatMap((ratio) =>
    Benchmark.listClaims(
      buildScenario({ 'bun-adapter': steady(ratio * 100), express: steady(100) }),
    ).map(({ comparison }) => comparison),
  );

describe('Benchmark', () => {
  describe('listWeak', () => {
    it('finds a loss also when the best other adapter overlaps with ours', () => {
      // Given
      const scenario = buildScenario({
        'bun-adapter': [90, 89, 91],
        express: [100, 88, 110],
        fastify: [97, 96, 98],
      });

      // When
      const sut = Benchmark.listWeak([scenario]);

      // Then
      expect(sut).toEqual([expect.objectContaining({ verdict: 'slower', theirs: 97 })]);
    });
  });

  describe('averageRatio', () => {
    it('takes the geometric mean, so that twice and half as fast are even', () => {
      // Given
      const comparisons = readRatios([2, 0.5]);

      // When
      const sut = Benchmark.averageRatio(comparisons);

      // Then
      expect(sut).toBeCloseTo(1);
    });

    it('counts the scenarios that we lose', () => {
      // Given
      const comparisons = readRatios([4, 2, 0.125]);

      // When
      const sut = Benchmark.averageRatio(comparisons);

      // Then
      expect(sut).toBeCloseTo(1);
    });
  });

  describe('formatRatio', () => {
    it.each([
      [2.893, '2.9x'],
      [10.04, '10.0x'],
      [1.095, '1.1x'],
      [1.0949, '1.09x'],
      [1.003, '1.00x'],
      [0.968, '0.97x'],
      [0.3155, '0.32x'],
    ])('writes %p as %p', (ratio, expected) => {
      // Given a ratio

      // When
      const sut = Benchmark.formatRatio(ratio);

      // Then
      expect(sut).toBe(expected);
    });
  });

  describe('readUnit', () => {
    it.each([
      ['json-small', 'Requests per second'],
      ['ws-echo', 'Messages per second'],
      ['ws-broadcast', 'Received messages per second'],
      ['socket.io-connect', 'Connections per second'],
    ])('says what is counted in %p', (name, expected) => {
      // Given
      const scenario = buildScenario({}, name);

      // When
      const sut = Benchmark.readUnit(scenario, 'throughput');

      // Then
      expect(sut).toBe(expected);
    });

    it('knows a word for every scenario of the run that counts no requests', () => {
      // Given
      const others = Benchmark.data.scenarios.filter(
        (scenario) =>
          ['ws', 'socket.io'].includes(scenario.group) &&
          Benchmark.pickMetric(scenario) === 'throughput',
      );

      // When
      const units = others.map((scenario) => Benchmark.readUnit(scenario, 'throughput'));

      // Then
      expect(units).not.toContain('Requests per second');
    });
  });

  describe('format', () => {
    it('keeps microseconds whole and does not turn them into milliseconds', () => {
      // Given
      const latency = 61.4;

      // When
      const sut = Benchmark.format(latency, 'ratedP50Us');

      // Then
      expect(sut).toBe('61');
      expect(Benchmark.readUnit(buildScenario({}), 'ratedP50Us')).toBe('Microseconds');
    });
  });

  describe('readLoad', () => {
    it('gives latency the load of its own part', () => {
      // Given
      const scenario = buildScenario({});

      // When
      const full = Benchmark.readLoad(scenario, 'throughput');
      const rated = Benchmark.readLoad(scenario, 'ratedP99Us');

      // Then
      expect(full).toBe('64 connections at full load');
      expect(rated).toBe('1000 requests per second');
    });
  });

  describe('listClaims', () => {
    it('compares with the usual adapter and with the fastest other one', () => {
      // Given
      const scenario = buildScenario({
        'bun-adapter': steady(300),
        'express-nodejs': steady(100),
        fastify: steady(200),
        express: steady(150),
      });

      // When
      const sut = Benchmark.listClaims(scenario);

      // Then
      expect(sut.map(({ comparison }) => [comparison.other.id, comparison.ratio])).toEqual([
        ['express-nodejs', 3],
        ['fastify', 1.5],
      ]);
    });

    it('says once what is true of one adapter', () => {
      // Given
      const scenario = buildScenario({
        'bun-adapter': steady(300),
        'express-nodejs': steady(100),
      });

      // When
      const sut = Benchmark.listClaims(scenario);

      // Then
      expect(sut).toHaveLength(1);
    });

    it('tells that we lose', () => {
      // Given
      const scenario = buildScenario({ 'bun-adapter': steady(50), fastify: steady(100) });

      // When
      const [sut] = Benchmark.listClaims(scenario);

      // Then
      expect(sut?.comparison).toMatchObject({ ratio: 0.5, verdict: 'slower' });
    });

    it.each<[string, Spread, Spread]>([
      ['the rounds overlap', [150, 90, 160], [100, 95, 110]],
      ['the medians are too close', steady(101), steady(100)],
    ])('sees no difference when %s', (_reason, own, theirs) => {
      // Given
      const scenario = buildScenario({ 'bun-adapter': own, fastify: theirs });

      // When
      const [sut] = Benchmark.listClaims(scenario);

      // Then
      expect(sut?.comparison.verdict).toBe('even');
    });
  });

  it('tells how far a round lies from its median', () => {
    // Given
    const scenario = buildScenario({ 'bun-adapter': [100, 95, 103], fastify: [200, 176, 201] });

    // When
    const sut = Benchmark.readDeviation(scenario, 'throughput');

    // Then
    expect(sut).toBe(12);
  });

  it('describes a machine in whole gigabytes', () => {
    // Given
    const machine: Machine = {
      cpu: 'A CPU',
      cores: 4,
      memoryMb: 7941,
      system: 'Linux',
      kernel: '6.8.0',
    };

    // When
    const sut = Benchmark.describeMachine(machine);

    // Then
    expect(sut).toBe('A CPU, 4 cores, 8 GB');
  });
});
