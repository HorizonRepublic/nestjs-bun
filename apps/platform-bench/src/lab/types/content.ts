/** A row of the lists and of the database. */
export interface LabCat {
  readonly id: number;
  readonly name: string;
  readonly breed: string;
  readonly age: number;
}

/** The body that validation accepts. */
export interface ItemInput {
  readonly name: string;
  readonly tags: readonly string[];
  readonly n: number;
}

/** The data of one server-sent event. */
export interface LabEvent {
  readonly tick: number;
}
