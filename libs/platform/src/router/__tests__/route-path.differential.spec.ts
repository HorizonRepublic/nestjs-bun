import { PathCorpus } from '../../testing/path-corpus.ts';

// Expansion must not change what a pattern matches: path-to-regexp decides for both sides
describe('RoutePath.expand against path-to-regexp', () => {
  const paths = PathCorpus.buildRequestPaths();

  it.each(PathCorpus.buildPatterns())('matches what %s matches', (pattern) => {
    expect(PathCorpus.findExpansionMismatches(pattern, paths)).toEqual([]);
  });
});
