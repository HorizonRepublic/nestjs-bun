import { Injectable } from '@nestjs/common';

export interface Cat {
  readonly name: string;
  readonly breed: string;
  readonly ownerEmail?: string;
}

@Injectable()
export class CatsService {
  private readonly cats: Cat[] = [
    { name: 'Tom', breed: 'Maine Coon', ownerEmail: 'ann@example.com' },
  ];

  public findOne(name: string): Cat | undefined {
    return this.cats.find((cat) => cat.name === name);
  }

  public create(cat: Cat): Cat {
    this.cats.push(cat);

    return cat;
  }
}
