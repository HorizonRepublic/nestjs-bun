// Stands for your own check, such as a look into the database
const rooms = new Set(['kittens', 'seniors']);

export const isRoom = (name: string): boolean => rooms.has(name);

export interface RoomMessage {
  readonly room: string;
  readonly text: string;
}
