export type LinkStatus = 'unread' | 'reading' | 'done' | 'archived';
export type SortOption = 'latest' | 'oldest' | 'count' | 'domain';

export interface Occurrence {
  id: string;
  sender: string;
  timestamp: number;
  dateLabel: string;
  timeLabel: string;
  message: string;
  context: string;
}

export interface LinkItem {
  id: string;
  url: string;
  domain: string;
  count: number;
  firstSeen: number;
  lastSeen: number;
  occurrences: Occurrence[];
  title: string;
  memo: string;
  tags: string[];
  status: LinkStatus;
  createdAt: string;
  updatedAt: string;
}

export interface ArchiveExport {
  version: 1;
  exportedAt: string;
  items: LinkItem[];
}

