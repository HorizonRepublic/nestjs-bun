import { Injectable } from '@nestjs/common';

import type { CatFilter } from './cat-filter.ts';

@Injectable()
export class CatsService {
  private readonly cats = [
    { name: 'Tom', breed: 'Maine Coon' },
    { name: 'Mia', breed: 'Siamese' },
  ];

  find({ breed }: CatFilter) {
    return this.cats.filter((cat) => breed === undefined || cat.breed === breed);
  }
}
