import type { LinkItem } from '../types';

function escapeCsv(value: string | number) {
  const text = String(value ?? '');
  return `"${text.replace(/"/g, '""')}"`;
}

export function downloadFile(filename: string, content: string, type: string) {
  const blob = new Blob([content], { type });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  URL.revokeObjectURL(url);
}

export function itemsToCsv(items: LinkItem[]) {
  const header = [
    'url',
    'domain',
    'status',
    'tags',
    'title',
    'memo',
    'count',
    'latestSender',
    'latestSeen',
    'context',
  ];

  const rows = items.map((item) => {
    const latest = item.occurrences[0];
    return [
      escapeCsv(item.url),
      escapeCsv(item.domain),
      escapeCsv(item.status),
      escapeCsv(item.tags.join(', ')),
      escapeCsv(item.title),
      escapeCsv(item.memo),
      escapeCsv(item.count),
      escapeCsv(latest?.sender ?? ''),
      escapeCsv(latest ? `${latest.dateLabel} ${latest.timeLabel}` : ''),
      escapeCsv(latest?.context ?? ''),
    ].join(',');
  });

  return [header.join(','), ...rows].join('\n');
}

