import type { Relation } from 'typeorm';
import { Column, Entity, ManyToOne, PrimaryGeneratedColumn } from 'typeorm';

import { Owner } from './owner.entity.ts';

@Entity()
export class Cat {
  @PrimaryGeneratedColumn()
  public id!: number;

  @Column('text')
  public name!: string;

  @ManyToOne(() => Owner, (owner) => owner.cats)
  public owner!: Relation<Owner>;
}
