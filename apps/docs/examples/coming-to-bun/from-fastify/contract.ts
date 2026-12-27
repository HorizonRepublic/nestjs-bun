const url = Bun.env['BASE_URL'] ?? 'http://localhost:3000';

const create = async (cat: object): Promise<Response> =>
  fetch(`${url}/cats`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(cat),
  });

describe('Cats', () => {
  it('keeps the address of the owner to itself', async () => {
    const response = await fetch(`${url}/cats/Tom`);

    expect(await response.json()).toEqual({ name: 'Tom', breed: 'Maine Coon' });
  });

  it('refuses a cat without a breed', async () => {
    expect((await create({ name: 'Mia' })).status).toBe(400);
  });

  it('remembers the last cat in a cookie', async () => {
    const response = await create({ name: 'Mia', breed: 'Siamese' });

    expect(response.status).toBe(201);
    expect(response.headers.getSetCookie()).toEqual([
      'last-cat=Mia; Path=/; HttpOnly; SameSite=Lax',
    ]);
  });

  it('finds a photo in a folder', async () => {
    const response = await fetch(`${url}/cats/photos/2026/Tom.jpg`);

    expect(await response.text()).toBe('the photo 2026/Tom.jpg');
  });

  it('protects every answer', async () => {
    const { headers } = await fetch(`${url}/cats/Tom`);

    expect(headers.get('x-request-id')).toHaveLength(36);
    expect(headers.has('content-security-policy')).toBeTrue();
  });
});
