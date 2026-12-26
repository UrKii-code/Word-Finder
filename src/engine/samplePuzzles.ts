import type { SamplePuzzle } from '../types.ts';
import { createLevel89Board } from './hexGeometry.ts';

const level89 = createLevel89Board();

export const SAMPLE_PUZZLES: SamplePuzzle[] = [
  {
    id: 'sample-hex-level-89',
    title: 'Level 89 · Hexagonal Sliding',
    subtitle: '18 staggered tiles · 8-letter target',
    gameMode: 'hex-sliding',
    letters: level89.tiles.map((t) => t.letter).join(''),
    grid: [],
    rows: 4,
    cols: 5,
    hexBoard: level89,
    targetWordLength: 8,
  },
  {
    id: 'sample-wheel-stoner',
    title: 'Classic Letter Wheel',
    subtitle: 'S T O N E R · 6 letters',
    gameMode: 'letter-wheel',
    letters: 'STONER',
    grid: [['S', 'T', 'O', 'N', 'E', 'R']],
    rows: 1,
    cols: 6,
  },
  {
    id: 'sample-scrabble-rack',
    title: 'Scrabble Rack + Blank',
    subtitle: 'Q U A R T E ? · 7 tiles',
    gameMode: 'scrabble',
    letters: 'QUARTE?',
    grid: [['Q', 'U', 'A', 'R', 'T', 'E', '?']],
    rows: 1,
    cols: 7,
  },
  {
    id: 'sample-boggle-4x4',
    title: '4×4 Boggle Board',
    subtitle: 'Adjacent paths with QU',
    gameMode: 'boggle',
    letters: 'STARLONEPIDEQUST',
    grid: [
      ['S', 'T', 'A', 'R'],
      ['L', 'O', 'N', 'E'],
      ['P', 'I', 'D', 'G'],
      ['QU', 'E', 'S', 'T'],
    ],
    rows: 4,
    cols: 4,
  },
  {
    id: 'sample-word-search',
    title: '8×8 Word Search',
    subtitle: 'Hidden words in all directions',
    gameMode: 'word-search',
    letters: 'PXAWORDKLUYHTGRNZYZMLPEASLEASTOOBARCSNIGELTRABITDAEWQTESPLHGRION',
    grid: [
      ['P', 'U', 'Z', 'Z', 'L', 'E', 'K', 'T'],
      ['L', 'S', 'E', 'A', 'R', 'C', 'H', 'I'],
      ['A', 'W', 'O', 'R', 'D', 'B', 'A', 'L'],
      ['N', 'G', 'A', 'M', 'E', 'O', 'R', 'E'],
      ['E', 'R', 'S', 'T', 'O', 'N', 'E', 'S'],
      ['T', 'I', 'M', 'E', 'R', 'D', 'A', 'M'],
      ['S', 'D', 'I', 'R', 'G', 'R', 'A', 'C'],
      ['B', 'R', 'A', 'I', 'N', 'W', 'A', 'Y'],
    ],
    rows: 8,
    cols: 8,
  },
];
