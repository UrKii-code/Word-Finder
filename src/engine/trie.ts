/**
 * Memory-efficient sparse Trie using parallel arrays for fast DFS pruning
 * over 270k+ English words without allocating millions of small objects.
 */
export interface TrieNode {
  isWord: boolean;
  children: Record<number, number>;
}

const CHAR_CODE_A = 97;

export class WordTrie {
  private readonly nodes: TrieNode[] = [{ isWord: false, children: {} }];
  public wordCount = 0;

  constructor(words?: Iterable<string>) {
    if (words) {
      for (const word of words) {
        this.insert(word);
      }
    }
  }

  public insert(rawWord: string): void {
    const word = rawWord.toLowerCase();
    let nodeIdx = 0;
    for (let i = 0; i < word.length; i++) {
      const code = word.charCodeAt(i) - CHAR_CODE_A;
      if (code < 0 || code > 25) return;
      const node = this.nodes[nodeIdx];
      let nextIdx = node.children[code];
      if (nextIdx === undefined) {
        nextIdx = this.nodes.length;
        this.nodes.push({ isWord: false, children: {} });
        node.children[code] = nextIdx;
      }
      nodeIdx = nextIdx;
    }
    if (!this.nodes[nodeIdx].isWord) {
      this.nodes[nodeIdx].isWord = true;
      this.wordCount++;
    }
  }

  public getRoot(): number {
    return 0;
  }

  public getChild(nodeIdx: number, charCodeOffset: number): number {
    const next = this.nodes[nodeIdx].children[charCodeOffset];
    return next === undefined ? -1 : next;
  }

  public isWordNode(nodeIdx: number): boolean {
    return this.nodes[nodeIdx].isWord;
  }

  public getChildren(nodeIdx: number): Array<[number, number]> {
    const ch = this.nodes[nodeIdx].children;
    const entries: Array<[number, number]> = [];
    for (const key in ch) {
      if (Object.prototype.hasOwnProperty.call(ch, key)) {
        entries.push([Number(key), ch[Number(key)]]);
      }
    }
    return entries;
  }

  public has(word: string): boolean {
    const lower = word.toLowerCase();
    let nodeIdx = 0;
    for (let i = 0; i < lower.length; i++) {
      const code = lower.charCodeAt(i) - CHAR_CODE_A;
      if (code < 0 || code > 25) return false;
      const next = this.nodes[nodeIdx].children[code];
      if (next === undefined) return false;
      nodeIdx = next;
    }
    return this.nodes[nodeIdx].isWord;
  }

  public hasPrefix(prefix: string): boolean {
    const lower = prefix.toLowerCase();
    let nodeIdx = 0;
    for (let i = 0; i < lower.length; i++) {
      const code = lower.charCodeAt(i) - CHAR_CODE_A;
      if (code < 0 || code > 25) return false;
      const next = this.nodes[nodeIdx].children[code];
      if (next === undefined) return false;
      nodeIdx = next;
    }
    return true;
  }
}

export function computeLetterMask(word: string): number {
  let mask = 0;
  for (let i = 0; i < word.length; i++) {
    const code = word.charCodeAt(i) - CHAR_CODE_A;
    if (code >= 0 && code <= 25) {
      mask |= 1 << code;
    }
  }
  return mask;
}
