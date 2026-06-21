import type { ArchiveExport, LinkItem } from '../types';

const STORAGE_KEY = 'kakao-link-archive:v1';

export function loadArchive() {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (!saved) {
      return [] as LinkItem[];
    }

    const parsed = JSON.parse(saved) as LinkItem[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [] as LinkItem[];
  }
}

export function saveArchive(items: LinkItem[]) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(items));
    return { ok: true as const };
  } catch (error) {
    return {
      ok: false as const,
      message: error instanceof Error ? error.message : '브라우저 저장소에 저장하지 못했습니다.',
    };
  }
}

export function clearArchive() {
  localStorage.removeItem(STORAGE_KEY);
}

export function buildExportPayload(items: LinkItem[]): ArchiveExport {
  return {
    version: 1,
    exportedAt: new Date().toISOString(),
    items,
  };
}

export function parseImportPayload(rawText: string) {
  const parsed = JSON.parse(rawText) as LinkItem[] | ArchiveExport;
  if (Array.isArray(parsed)) {
    return parsed;
  }

  if ('items' in parsed && Array.isArray(parsed.items)) {
    return parsed.items;
  }

  throw new Error('지원하지 않는 JSON 형식입니다.');
}

