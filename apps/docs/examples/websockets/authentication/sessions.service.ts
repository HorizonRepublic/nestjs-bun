import { Injectable } from '@nestjs/common';

export interface User {
  readonly name: string;
}

@Injectable()
export class SessionsService {
  // Stands for your session store
  private readonly users = new Map<string, User>([['a1b2c3', { name: 'Ann' }]]);

  async findUser(cookies = ''): Promise<User | undefined> {
    const id = new Bun.CookieMap(cookies).get('session');

    return id === null ? undefined : this.users.get(id);
  }
}
