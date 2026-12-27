import { Injectable } from '@nestjs/common';

@Injectable()
export class CatsService {
  private readonly cats: string[] = [];

  add(name: string) {
    this.cats.push(name);

    return { id: this.cats.length, name };
  }
}
