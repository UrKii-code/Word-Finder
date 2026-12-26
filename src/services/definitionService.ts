import type { CachedDefinition } from '../types.ts';
import { getCachedDefinition, saveCachedDefinition } from './storage.ts';

export interface DefinitionLookupResult {
  definition: CachedDefinition | null;
  status: 'found' | 'not-found' | 'offline' | 'error';
  message?: string;
}

export async function lookupWordDefinition(word: string): Promise<DefinitionLookupResult> {
  const clean = word.trim().toUpperCase().replace(/[^A-Z]/g, '');
  if (!clean) {
    return { definition: null, status: 'not-found', message: 'Invalid word.' };
  }

  const cached = await getCachedDefinition(clean);
  if (cached) {
    return {
      definition: cached,
      status: cached.found ? 'found' : 'not-found',
      message: cached.found ? undefined : 'No dictionary definition available for this word.',
    };
  }

  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    return {
      definition: null,
      status: 'offline',
      message: 'Connect to the internet to fetch definitions. Previously viewed words stay cached offline.',
    };
  }

  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), 6500);

  try {
    const res = await fetch(
      `https://api.dictionaryapi.dev/api/v2/entries/en/${encodeURIComponent(clean.toLowerCase())}`,
      { signal: controller.signal }
    );
    window.clearTimeout(timer);

    if (res.status === 404) {
      const empty: CachedDefinition = {
        word: clean,
        meanings: [],
        fetchedAt: Date.now(),
        found: false,
      };
      await saveCachedDefinition(empty);
      return {
        definition: empty,
        status: 'not-found',
        message: 'No definition entry found in the online English dictionary.',
      };
    }

    if (!res.ok) {
      return {
        definition: null,
        status: 'error',
        message: 'Definition service is temporarily unavailable.',
      };
    }

    const json = (await res.json()) as Array<{
      phonetic?: string;
      phonetics?: Array<{ text?: string }>;
      meanings?: Array<{
        partOfSpeech?: string;
        definitions?: Array<{ definition?: string; example?: string }>;
      }>;
    }>;

    const first = json?.[0];
    if (!first) {
      return { definition: null, status: 'not-found', message: 'No definition found.' };
    }

    const phonetic =
      first.phonetic || first.phonetics?.find((p) => p.text && p.text.trim())?.text;

    const meanings = (first.meanings ?? [])
      .map((m) => ({
        partOfSpeech: m.partOfSpeech || 'word',
        definitions: (m.definitions ?? [])
          .filter((d) => typeof d.definition === 'string' && d.definition.trim().length > 0)
          .slice(0, 2)
          .map((d) => ({
            definition: d.definition!,
            example: d.example,
          })),
      }))
      .filter((m) => m.definitions.length > 0)
      .slice(0, 3);

    const record: CachedDefinition = {
      word: clean,
      phonetic,
      meanings,
      fetchedAt: Date.now(),
      found: meanings.length > 0,
    };
    await saveCachedDefinition(record);
    return {
      definition: record,
      status: record.found ? 'found' : 'not-found',
    };
  } catch {
    window.clearTimeout(timer);
    return {
      definition: null,
      status: 'error',
      message: 'Could not reach the definition service right now.',
    };
  }
}
