import {
  DEFAULT_SETTINGS,
  type CachedDefinition,
  type FavouriteWord,
  type GameMode,
  type PuzzleHistoryRecord,
  type UserSettings,
} from '../types.ts';

const SETTINGS_KEY = 'wordfinder_settings_v1';
const RECENT_MODES_KEY = 'wordfinder_recent_modes_v1';

const DB_NAME = 'word-finder-ai-db';
const DB_VERSION = 1;
const STORE_HISTORY = 'history';
const STORE_FAVOURITES = 'favourites';
const STORE_DEFINITIONS = 'definitions';

export function loadSettings(): UserSettings {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (!raw) return { ...DEFAULT_SETTINGS };
    const parsed = JSON.parse(raw) as Partial<UserSettings>;
    return {
      ...DEFAULT_SETTINGS,
      ...parsed,
      minLength: Math.min(12, Math.max(2, Number(parsed.minLength ?? DEFAULT_SETTINGS.minLength))),
      maxLength: Math.min(20, Math.max(2, Number(parsed.maxLength ?? DEFAULT_SETTINGS.maxLength))),
    };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export function saveSettings(settings: UserSettings): void {
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
  } catch {
    // Ignore quota errors on restricted environments
  }
}

export function loadRecentModes(): GameMode[] {
  try {
    const raw = localStorage.getItem(RECENT_MODES_KEY);
    if (!raw) return ['hex-sliding', 'letter-wheel', 'boggle'];
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) return parsed.slice(0, 6) as GameMode[];
    return ['hex-sliding', 'letter-wheel', 'boggle'];
  } catch {
    return ['hex-sliding', 'letter-wheel', 'boggle'];
  }
}

export function pushRecentMode(mode: GameMode): GameMode[] {
  const current = loadRecentModes().filter((m) => m !== mode);
  const next = [mode, ...current].slice(0, 6);
  try {
    localStorage.setItem(RECENT_MODES_KEY, JSON.stringify(next));
  } catch {
    // Ignore
  }
  return next;
}

let dbPromise: Promise<IDBDatabase> | null = null;

function openDB(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    try {
      if (typeof indexedDB === 'undefined') {
        dbPromise = null;
        reject(new Error('IndexedDB unavailable'));
        return;
      }
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_HISTORY)) {
          const hist = db.createObjectStore(STORE_HISTORY, { keyPath: 'id' });
          hist.createIndex('createdAt', 'createdAt', { unique: false });
        }
        if (!db.objectStoreNames.contains(STORE_FAVOURITES)) {
          db.createObjectStore(STORE_FAVOURITES, { keyPath: 'word' });
        }
        if (!db.objectStoreNames.contains(STORE_DEFINITIONS)) {
          db.createObjectStore(STORE_DEFINITIONS, { keyPath: 'word' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => {
        dbPromise = null;
        reject(req.error || new Error('Failed to open IndexedDB'));
      };
      req.onblocked = () => {
        dbPromise = null;
        reject(new Error('IndexedDB open request was blocked'));
      };
    } catch (err) {
      dbPromise = null;
      reject(err instanceof Error ? err : new Error('IndexedDB unavailable'));
    }
  });
  return dbPromise;
}

export async function getPuzzleHistory(): Promise<PuzzleHistoryRecord[]> {
  try {
    const db = await openDB();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_HISTORY, 'readonly');
      const store = tx.objectStore(STORE_HISTORY);
      const req = store.getAll();
      req.onsuccess = () => {
        const rows = (req.result as PuzzleHistoryRecord[]) || [];
        rows.sort((a, b) => b.createdAt - a.createdAt);
        resolve(rows);
      };
      req.onerror = () => reject(req.error);
    });
  } catch {
    return [];
  }
}

export async function savePuzzleHistoryRecord(record: PuzzleHistoryRecord): Promise<void> {
  try {
    const db = await openDB();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_HISTORY, 'readwrite');
      tx.objectStore(STORE_HISTORY).put(record);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // Gracefully skip if storage is unavailable
  }
}

export async function deletePuzzleHistoryRecord(id: string): Promise<void> {
  try {
    const db = await openDB();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_HISTORY, 'readwrite');
      tx.objectStore(STORE_HISTORY).delete(id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // Ignore
  }
}

export async function clearPuzzleHistory(): Promise<void> {
  try {
    const db = await openDB();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_HISTORY, 'readwrite');
      tx.objectStore(STORE_HISTORY).clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // Ignore
  }
}

export async function getFavouriteWords(): Promise<FavouriteWord[]> {
  try {
    const db = await openDB();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_FAVOURITES, 'readonly');
      const req = tx.objectStore(STORE_FAVOURITES).getAll();
      req.onsuccess = () => {
        const rows = (req.result as FavouriteWord[]) || [];
        rows.sort((a, b) => b.savedAt - a.savedAt);
        resolve(rows);
      };
      req.onerror = () => reject(req.error);
    });
  } catch {
    return [];
  }
}

export async function saveFavouriteWord(fav: FavouriteWord): Promise<void> {
  try {
    const db = await openDB();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_FAVOURITES, 'readwrite');
      tx.objectStore(STORE_FAVOURITES).put({ ...fav, word: fav.word.toUpperCase() });
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // Ignore
  }
}

export async function removeFavouriteWord(word: string): Promise<void> {
  try {
    const db = await openDB();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_FAVOURITES, 'readwrite');
      tx.objectStore(STORE_FAVOURITES).delete(word.toUpperCase());
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // Ignore
  }
}

export async function getCachedDefinition(word: string): Promise<CachedDefinition | null> {
  try {
    const db = await openDB();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_DEFINITIONS, 'readonly');
      const req = tx.objectStore(STORE_DEFINITIONS).get(word.toUpperCase());
      req.onsuccess = () => resolve((req.result as CachedDefinition) || null);
      req.onerror = () => reject(req.error);
    });
  } catch {
    return null;
  }
}

export async function saveCachedDefinition(def: CachedDefinition): Promise<void> {
  try {
    const db = await openDB();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_DEFINITIONS, 'readwrite');
      tx.objectStore(STORE_DEFINITIONS).put({ ...def, word: def.word.toUpperCase() });
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // Ignore
  }
}
