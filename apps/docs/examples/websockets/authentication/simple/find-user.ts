export interface User {
  readonly name: string;
}

const sessions = new Map<string, User>([['a1b2c3', { name: 'Ann' }]]);

export const findUser = async (cookies = ''): Promise<User | undefined> => {
  const id = new Bun.CookieMap(cookies).get('session');

  return id === null ? undefined : sessions.get(id);
};
