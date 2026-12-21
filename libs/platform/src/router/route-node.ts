import type { MethodSlots } from '../types/router.ts';
import type { MixedSegment } from './mixed-segment.ts';

/** A node of the route trie: one path segment and what may follow it. */
export class RouteNode {
  // Past this many static children a node finds them by hash instead of a scan
  private static readonly scanLimit = 6;

  // An open-addressing table at most half full, so a probe stops after a few slots
  private static readonly minSlots = 16;
  private static readonly hashFactor = 31;
  private static readonly mixShift = 15;
  private static readonly emptySlot = 0;

  // A chain of one node is no shorter than the usual step
  private static readonly minChain = 2;
  private static readonly slash = 47;
  private static readonly separator = '/';

  public readonly statics: Map<string, RouteNode> = new Map();
  public readonly mixed: MixedSegment[] = [];
  public param: RouteNode | null = null;
  public wildcard: MethodSlots | null = null;
  public routes: MethodSlots | null = null;

  /** Methods of the routes at or below; a too long param gives 414 only for these. */
  public readonly methods: Set<string> = new Set();

  /** Something besides static children matches here, so a static match keeps a way back. */
  public dynamic = false;

  /** Keys of the run of single static children below, joined by "/" to compare them at once. */
  public chainText = '';

  /** Where that run ends; null without one, or until RouteTable links the chains. */
  public chainEnd: RouteNode | null = null;

  /** The static children again as parallel arrays, scanned without a slice. */
  public readonly keys: string[] = [];
  public readonly children: RouteNode[] = [];

  // Index plus one of a static child per slot, hashed from the request text without a slice
  private slots = new Int32Array(0);

  /** Adds a static child under its text as a request sends it. */
  public addStatic(key: string, child: RouteNode): void {
    this.statics.set(key, child);
    this.keys.push(key);
    this.children.push(child);

    if (this.keys.length <= RouteNode.scanLimit) return;

    if (this.keys.length * 2 > this.slots.length) {
      this.slots = new Int32Array(Math.max(RouteNode.minSlots, this.slots.length * 2));

      for (let index = 0; index < this.keys.length; index++) this.place(index);
    } else {
      this.place(this.keys.length - 1);
    }
  }

  /** The static child whose text is path from start to end, compared as sent; hash from hashStep(). */
  public findStatic(path: string, start: number, end: number, hash: number): RouteNode | undefined {
    return this.keys.length <= RouteNode.scanLimit
      ? this.scanStatic(path, start, end)
      : this.probeStatic(path, start, end, hash);
  }

  /** Whether path holds the chain text from start, ending at the path end or a "/". */
  public followsChain(path: string, start: number, length: number): boolean {
    const size = this.chainText.length;
    const stop = start + size;

    return (
      stop <= length &&
      (stop === length || path.charCodeAt(stop) === RouteNode.slash) &&
      RouteNode.isAt(path, start, size, this.chainText)
    );
  }

  /** Sets the chain that starts here from the static children below, read as they are now. */
  public linkChain(): void {
    const texts: string[] = [];
    const end = RouteNode.followRun(this, texts);
    const isChain = texts.length >= RouteNode.minChain;

    this.chainText = isChain ? texts.join(RouteNode.separator) : '';
    this.chainEnd = isChain ? end : null;
  }

  // Collects the keys down from start while each node has one static child and nothing dynamic
  private static followRun(start: RouteNode, texts: string[]): RouteNode {
    let node = start;

    while (node.keys.length === 1 && !node.dynamic) {
      texts.push(node.keys[0] ?? '');
      node = node.children[0] ?? node;
    }

    return node;
  }

  private scanStatic(path: string, start: number, end: number): RouteNode | undefined {
    const { keys } = this;
    const size = end - start;

    for (let index = 0; index < keys.length; index++) {
      if (RouteNode.isAt(path, start, size, keys[index] ?? '')) return this.children[index];
    }

    return undefined;
  }

  private probeStatic(
    path: string,
    start: number,
    end: number,
    hash: number,
  ): RouteNode | undefined {
    const { keys, slots } = this;
    const size = end - start;
    const mask = slots.length - 1;

    for (let slot = hash & mask; ; slot = (slot + 1) & mask) {
      const entry = slots[slot] ?? RouteNode.emptySlot;

      if (entry === RouteNode.emptySlot) return undefined;

      if (RouteNode.isAt(path, start, size, keys[entry - 1] ?? '')) return this.children[entry - 1];
    }
  }

  // A loop: on a resolved string it beats a native startsWith() call for short keys
  private static isAt(path: string, start: number, size: number, key: string): boolean {
    if (key.length !== size) return false;

    for (let index = 0; index < size; index++) {
      if (path.charCodeAt(start + index) !== key.charCodeAt(index)) return false;
    }

    return true;
  }

  private place(index: number): void {
    const key = this.keys[index] ?? '';
    const mask = this.slots.length - 1;
    let slot = RouteNode.hash(key, 0, key.length) & mask;

    while (this.slots[slot] !== RouteNode.emptySlot) slot = (slot + 1) & mask;

    this.slots[slot] = index + 1;
  }

  /** Folds one character into a hash that lookup builds while it looks for the segment end. */
  public static hashStep(hash: number, code: number): number {
    return (Math.imul(hash, RouteNode.hashFactor) + code) | 0;
  }

  /** Spreads the high bits of a hash into the low ones a table index takes. */
  public static spreadHash(hash: number): number {
    return hash ^ (hash >>> RouteNode.mixShift);
  }

  private static hash(text: string, start: number, end: number): number {
    let hash = 0;

    for (let index = start; index < end; index++) {
      hash = RouteNode.hashStep(hash, text.charCodeAt(index));
    }

    return RouteNode.spreadHash(hash);
  }
}
