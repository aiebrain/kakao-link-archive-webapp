import type { LinkItem, Occurrence } from '../types';

interface ChatDate {
  year: number;
  month: number;
  day: number;
}

interface ParsedMessage {
  sender: string;
  timestamp: number;
  dateLabel: string;
  timeLabel: string;
  body: string;
}

const DATE_HEADER_REGEX = /^-+\s*(\d{4})년\s*(\d{1,2})월\s*(\d{1,2})일(?:\s+.*)?\s*-+$/;
const MESSAGE_REGEX = /^\[([^\]]+)\]\s+\[(오전|오후)\s+(\d{1,2}):(\d{2})\]\s*(.*)$/;
const URL_REGEX = /(?:https?:\/\/|www\.)[^\s<>()]+/gi;
const MAX_STORED_MESSAGE_CHARS = 500;

function truncateText(text: string, limit: number) {
  return text.length > limit ? `${text.slice(0, limit - 3)}...` : text;
}

function hashText(text: string) {
  let hash = 2166136261;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(36);
}

function toTimestamp(date: ChatDate | null, meridiem: string, hourText: string, minuteText: string) {
  if (!date) {
    return Date.now();
  }

  let hour = Number(hourText);
  const minute = Number(minuteText);

  if (meridiem === '오전') {
    hour = hour === 12 ? 0 : hour;
  } else if (hour !== 12) {
    hour += 12;
  }

  return new Date(date.year, date.month - 1, date.day, hour, minute).getTime();
}

function formatDateLabel(date: ChatDate | null) {
  if (!date) {
    return '날짜 미상';
  }

  return `${date.year}년 ${date.month}월 ${date.day}일`;
}

function sanitizeUrl(rawUrl: string) {
  const trimmed = rawUrl.trim().replace(/[.,;:!?)】\]"']+$/g, '');
  const withProtocol = trimmed.startsWith('www.') ? `https://${trimmed}` : trimmed;

  try {
    return new URL(withProtocol).toString();
  } catch {
    return null;
  }
}

function getDomain(url: string) {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return '';
  }
}

function buildContext(messages: ParsedMessage[], index: number) {
  const segments = [messages[index - 1]?.body, messages[index]?.body, messages[index + 1]?.body]
    .filter(Boolean)
    .join(' / ');

  return segments.length > 220 ? `${segments.slice(0, 217)}...` : segments;
}

function buildOccurrenceId(url: string, message: ParsedMessage, occurrenceIndex: number) {
  return [url, message.sender, message.timestamp, occurrenceIndex, hashText(message.body)].join('::');
}

function finalizeLinkItem(item: LinkItem) {
  item.occurrences.sort((a, b) => b.timestamp - a.timestamp);
  item.count = item.occurrences.length;
  item.firstSeen = Math.min(...item.occurrences.map((occurrence) => occurrence.timestamp));
  item.lastSeen = Math.max(...item.occurrences.map((occurrence) => occurrence.timestamp));
  item.updatedAt = new Date().toISOString();
  return item;
}

export function parseKakaoText(rawText: string) {
  const lines = rawText.replace(/\r\n/g, '\n').split('\n');
  const messages: ParsedMessage[] = [];
  let currentDate: ChatDate | null = null;
  let currentMessage: {
    sender: string;
    timeLabel: string;
    timestamp: number;
    body: string;
  } | null = null;

  const flushMessage = () => {
    if (!currentMessage) {
      return;
    }

    messages.push({
      sender: currentMessage.sender,
      timestamp: currentMessage.timestamp,
      dateLabel: formatDateLabel(currentDate),
      timeLabel: currentMessage.timeLabel,
      body: currentMessage.body.trim(),
    });
    currentMessage = null;
  };

  lines.forEach((line) => {
    const dateMatch = line.match(DATE_HEADER_REGEX);
    if (dateMatch) {
      flushMessage();
      currentDate = {
        year: Number(dateMatch[1]),
        month: Number(dateMatch[2]),
        day: Number(dateMatch[3]),
      };
      return;
    }

    const messageMatch = line.match(MESSAGE_REGEX);
    if (messageMatch) {
      flushMessage();
      currentMessage = {
        sender: messageMatch[1].trim(),
        timeLabel: `${messageMatch[2]} ${messageMatch[3]}:${messageMatch[4]}`,
        timestamp: toTimestamp(currentDate, messageMatch[2], messageMatch[3], messageMatch[4]),
        body: messageMatch[5] ?? '',
      };
      return;
    }

    if (currentMessage) {
      const nextLine = line.trim();
      currentMessage.body = nextLine
        ? `${currentMessage.body}\n${nextLine}`.trim()
        : `${currentMessage.body}\n`;
    }
  });

  flushMessage();

  const byUrl = new Map<string, LinkItem>();

  messages.forEach((message, messageIndex) => {
    const matches = message.body.match(URL_REGEX) ?? [];
    matches.forEach((match, occurrenceIndex) => {
      const url = sanitizeUrl(match);
      if (!url) {
        return;
      }

      const occurrence: Occurrence = {
        id: buildOccurrenceId(url, message, occurrenceIndex),
        sender: message.sender,
        timestamp: message.timestamp,
        dateLabel: message.dateLabel,
        timeLabel: message.timeLabel,
        message: message.body,
        context: buildContext(messages, messageIndex),
      };

      const existing = byUrl.get(url);
      if (!existing) {
        byUrl.set(
          url,
          {
            id: url,
            url,
            domain: getDomain(url),
            count: 1,
            firstSeen: occurrence.timestamp,
            lastSeen: occurrence.timestamp,
            occurrences: [{ ...occurrence, message: truncateText(occurrence.message, MAX_STORED_MESSAGE_CHARS) }],
            title: '',
            memo: '',
            tags: [],
            status: 'unread',
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
          },
        );
        return;
      }

      existing.occurrences.push({ ...occurrence, message: truncateText(occurrence.message, MAX_STORED_MESSAGE_CHARS) });
    });
  });

  return Array.from(byUrl.values())
    .map(finalizeLinkItem)
    .sort((a, b) => b.lastSeen - a.lastSeen);
}

export function mergeLinkItems(existingItems: LinkItem[], incomingItems: LinkItem[]) {
  const merged = new Map(existingItems.map((item) => [item.url, structuredClone(item)]));

  incomingItems.forEach((incomingItem) => {
    const current = merged.get(incomingItem.url);
    if (!current) {
      merged.set(incomingItem.url, structuredClone(incomingItem));
      return;
    }

    const occurrenceMap = new Map(current.occurrences.map((occurrence) => [occurrence.id, occurrence]));
    incomingItem.occurrences.forEach((occurrence) => {
      occurrenceMap.set(occurrence.id, occurrence);
    });

    current.occurrences = Array.from(occurrenceMap.values());
    current.domain = incomingItem.domain;
    current.count = current.occurrences.length;
    current.firstSeen = Math.min(current.firstSeen, incomingItem.firstSeen);
    current.lastSeen = Math.max(current.lastSeen, incomingItem.lastSeen);
    current.updatedAt = new Date().toISOString();
    current.occurrences.sort((a, b) => b.timestamp - a.timestamp);
  });

  return Array.from(merged.values()).sort((a, b) => b.lastSeen - a.lastSeen);
}

