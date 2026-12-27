import { Entity, OneToMany, PrimaryGeneratedColumn } from 'typeorm';

import { Cat } from './cat.entity.ts';

@Entity()
export class Owner {
  @PrimaryGeneratedColumn()
  public id!: number;

  @OneToMany(() => Cat, (cat) => cat.owner)
  public cats!: Cat[];
}
