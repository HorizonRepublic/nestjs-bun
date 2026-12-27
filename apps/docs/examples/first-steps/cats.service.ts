import { Injectable } from '@nestjs/common';

@Injectable()
export class CatsService {
  private readonly breeds = new Map([
    ['Tom', 'Maine Coon'],
    ['Mia', 'Siamese'],
  ]);

  findBreed(name: string): string {
    return this.breeds.get(name) ?? 'unknown';
  }
}
