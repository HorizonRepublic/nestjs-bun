import { Entity, OneToMany, PrimaryGeneratedColumn } from 'typeorm';

import { Cat } from './cat.entity.ts';

@Entity()
export class Owner {
  @PrimaryGeneratedColumn()
  id!: number;

  @OneToMany(() => Cat, (cat) => cat.owner)
  cats!: Cat[];
}
