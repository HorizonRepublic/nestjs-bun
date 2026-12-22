import { RedirectNote as sut } from '../redirect-note.ts';

const plain = 'text/plain; charset=utf-8';
const html = 'text/html; charset=utf-8';

describe('RedirectNote.build', () => {
  it('names the status and the location as text', () => {
    expect(sut.build(302, '/next', undefined)).toEqual({
      contentType: plain,
      body: 'Found. Redirecting to /next',
    });
  });

  it('escapes the location in HTML', () => {
    // When
    const note = sut.build(301, "/a?b=1&c='<", html);

    // Then
    expect(note?.contentType).toBe(html);
    expect(note?.body).toContain('Redirecting to /a?b=1&amp;c=&#x27;&lt;</p>');
  });

  it.each([
    ['', plain],
    ['*/*', plain],
    ['text/html,application/xml;q=0.9,*/*;q=0.8', html],
    ['TEXT/HTML ; Q=0.5, text/plain;q=0.4', html],
    ['text/html;q=0.5, text/*', plain],
    ['text/html, text/plain', html],
    ['text/*, text/html', html],
    ['text/html;q=x, text/html;q=0.5', html],
    ['text/plain;q=0, */*', html],
    ['text/html;q=x, text/plain;q=0.1', plain],
  ])('answers Accept %j with %s', (accept, expected) => {
    expect(sut.build(302, '/next', accept)?.contentType).toBe(expected);
  });

  it.each(['application/json', 'text/html;q=0', '*/*;q=0'])('has no note for %j', (accept) => {
    expect(sut.build(302, '/next', accept)).toBeNull();
  });

  it('falls back to the number of a status without a name', () => {
    expect(sut.build(399, '/next', undefined)?.body).toBe('399. Redirecting to /next');
  });
});
