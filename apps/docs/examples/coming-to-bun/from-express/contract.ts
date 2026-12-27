const url = Bun.env['BASE_URL'] ?? 'http://localhost:3000';

describe('Cats', () => {
  it('finds a cat by its name', async () => {
    const response = await fetch(`${url}/cats/Tom`);

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ name: 'Tom', breed: 'Maine Coon' });
  });

  it('reads nested fields of a form', async () => {
    const body = new URLSearchParams({ 'owner[name]': 'Ann' });
    const response = await fetch(`${url}/cats`, { method: 'POST', body });

    expect(await response.json()).toEqual({ owner: { name: 'Ann' } });
  });

  it('keeps a long list of a form a list', async () => {
    const body = new URLSearchParams('toys[]=ball&'.repeat(150));
    const response = await fetch(`${url}/cats`, { method: 'POST', body });

    expect(await response.json()).toEqual({ toys: Array(150).fill('ball') });
  });

  it('sends the card as HTML', async () => {
    const response = await fetch(`${url}/cats/Tom/card`);

    expect(response.headers.get('content-type')).toStartWith('text/html');
  });
});
