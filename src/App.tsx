import { useEffect, useMemo, useRef, useState } from 'react';
import type { ChangeEvent } from 'react';
import { downloadFile, itemsToCsv } from './lib/export';
import { mergeLinkItems, parseKakaoText } from './lib/parser';
import { buildExportPayload, clearArchive, loadArchive, parseImportPayload, saveArchive } from './lib/storage';
import { SAMPLE_CHAT_TEXT } from './sample';
import type { LinkItem, LinkStatus, SortOption } from './types';

const STATUS_OPTIONS: Array<{ value: 'all' | LinkStatus; label: string }> = [
  { value: 'all', label: '전체 상태' },
  { value: 'unread', label: '읽기 전' },
  { value: 'reading', label: '읽는 중' },
  { value: 'done', label: '완료' },
  { value: 'archived', label: '보관' },
];

const SORT_OPTIONS: Array<{ value: SortOption; label: string }> = [
  { value: 'latest', label: '최신순' },
  { value: 'oldest', label: '오래된순' },
  { value: 'count', label: '발견많은순' },
  { value: 'domain', label: '도메인순' },
];

const PAGE_SIZE = 100;
const LARGE_TEXT_PREVIEW_LIMIT = 200_000;

const dateFormatter = new Intl.DateTimeFormat('ko-KR', {
  dateStyle: 'medium',
  timeStyle: 'short',
});

function statusLabel(status: LinkStatus) {
  return STATUS_OPTIONS.find((option) => option.value === status)?.label ?? status;
}

function App() {
  const [items, setItems] = useState<LinkItem[]>(() => loadArchive());
  const [inputText, setInputText] = useState('');
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | LinkStatus>('all');
  const [domainFilter, setDomainFilter] = useState('all');
  const [tagFilter, setTagFilter] = useState('all');
  const [sortBy, setSortBy] = useState<SortOption>('latest');
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);
  const [notice, setNotice] = useState('카카오톡 txt를 업로드하거나 붙여넣어 링크를 추출하세요.');
  const importRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    const result = saveArchive(items);
    if (!result.ok) {
      setNotice(`링크는 화면에 반영됐지만 브라우저 저장소 저장에 실패했습니다: ${result.message}`);
    }
  }, [items]);

  useEffect(() => {
    setVisibleCount(PAGE_SIZE);
  }, [domainFilter, search, sortBy, statusFilter, tagFilter]);

  const domains = useMemo(
    () => ['all', ...Array.from(new Set(items.map((item) => item.domain))).sort()],
    [items],
  );

  const tags = useMemo(
    () => ['all', ...Array.from(new Set(items.flatMap((item) => item.tags))).sort((a, b) => a.localeCompare(b, 'ko'))],
    [items],
  );

  const filteredItems = useMemo(() => {
    const searchTerm = search.trim().toLowerCase();
    const searched = items.filter((item) => {
      const latest = item.occurrences[0];
      const haystack = [
        item.url,
        item.domain,
        item.title,
        item.memo,
        item.tags.join(' '),
        latest?.sender ?? '',
        latest?.context ?? '',
      ]
        .join(' ')
        .toLowerCase();

      return (
        (!searchTerm || haystack.includes(searchTerm)) &&
        (statusFilter === 'all' || item.status === statusFilter) &&
        (domainFilter === 'all' || item.domain === domainFilter) &&
        (tagFilter === 'all' || item.tags.includes(tagFilter))
      );
    });

    return searched.sort((left, right) => {
      if (sortBy === 'oldest') {
        return left.lastSeen - right.lastSeen;
      }

      if (sortBy === 'count') {
        return right.count - left.count || right.lastSeen - left.lastSeen;
      }

      if (sortBy === 'domain') {
        return left.domain.localeCompare(right.domain, 'ko') || right.lastSeen - left.lastSeen;
      }

      return right.lastSeen - left.lastSeen;
    });
  }, [domainFilter, items, search, sortBy, statusFilter, tagFilter]);

  const stats = useMemo(
    () => ({
      totalLinks: items.length,
      totalOccurrences: items.reduce((sum, item) => sum + item.count, 0),
      domainCount: new Set(items.map((item) => item.domain)).size,
      doneCount: items.filter((item) => item.status === 'done').length,
    }),
    [items],
  );

  const visibleItems = useMemo(() => filteredItems.slice(0, visibleCount), [filteredItems, visibleCount]);

  const updateItem = (url: string, patch: Partial<LinkItem>) => {
    setItems((currentItems) =>
      currentItems.map((item) =>
        item.url === url
          ? {
              ...item,
              ...patch,
              updatedAt: new Date().toISOString(),
            }
          : item,
      ),
    );
  };

  const ingestText = (rawText: string, sourceLabel: string) => {
    try {
      const parsedItems = parseKakaoText(rawText);
      if (!parsedItems.length) {
        setNotice(`${sourceLabel}에서 추출된 링크가 없습니다.`);
        return;
      }

      setItems((currentItems) => mergeLinkItems(currentItems, parsedItems));
      setVisibleCount(PAGE_SIZE);
      setNotice(`${sourceLabel}에서 고유 링크 ${parsedItems.length}개를 반영했습니다. 화면은 ${PAGE_SIZE}개씩 나눠 표시합니다.`);
    } catch (error) {
      setNotice(error instanceof Error ? `링크 추출 중 오류: ${error.message}` : '링크 추출 중 오류가 발생했습니다.');
    }
  };

  const handleFileUpload = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) {
      return;
    }

    try {
      const text = await file.text();
      if (text.length > LARGE_TEXT_PREVIEW_LIMIT) {
        setInputText('');
        ingestText(text, `파일 ${file.name}`);
      } else {
        setInputText(text);
        setNotice(`파일을 불러왔습니다: ${file.name}`);
      }
    } catch (error) {
      setNotice(error instanceof Error ? `파일 읽기 실패: ${error.message}` : '파일 읽기에 실패했습니다.');
    } finally {
      event.target.value = '';
    }
  };

  const handleParseClick = () => {
    if (!inputText.trim()) {
      setNotice('붙여넣은 대화 텍스트가 없습니다.');
      return;
    }

    ingestText(inputText, '입력 텍스트');
  };

  const handleSampleLoad = () => {
    setInputText(SAMPLE_CHAT_TEXT);
    ingestText(SAMPLE_CHAT_TEXT, '샘플 데이터');
  };

  const handleJsonExport = () => {
    downloadFile(
      `kakao-link-archive-${new Date().toISOString().slice(0, 10)}.json`,
      JSON.stringify(buildExportPayload(items), null, 2),
      'application/json',
    );
  };

  const handleCsvExport = () => {
    downloadFile(
      `kakao-link-archive-${new Date().toISOString().slice(0, 10)}.csv`,
      itemsToCsv(items),
      'text/csv;charset=utf-8',
    );
  };

  const handleJsonImport = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) {
      return;
    }

    try {
      const text = await file.text();
      const importedItems = parseImportPayload(text);
      setItems(importedItems);
      setNotice(`JSON 데이터를 ${importedItems.length}개 항목으로 가져왔습니다.`);
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'JSON 가져오기에 실패했습니다.');
    } finally {
      event.target.value = '';
    }
  };

  const handleClear = () => {
    if (!window.confirm('로컬에 저장된 링크를 모두 삭제할까요?')) {
      return;
    }

    clearArchive();
    setItems([]);
    setNotice('저장된 링크를 모두 삭제했습니다.');
  };

  return (
    <div className="app-shell">
      <header className="hero card">
        <div>
          <p className="eyebrow">로컬 전용 MVP</p>
          <h1>카톡 링크 아카이브</h1>
          <p className="hero-copy">
            카카오톡 <strong>나와의 채팅</strong> txt에서 링크를 추출해 브라우저에 저장하고, 메모와 태그를 붙여 다시 찾기 쉽게 정리하세요.
          </p>
        </div>
        <div className="stats-grid">
          <article className="stat-card">
            <strong>{stats.totalLinks}</strong>
            <span>저장된 링크</span>
          </article>
          <article className="stat-card">
            <strong>{stats.totalOccurrences}</strong>
            <span>발견 횟수</span>
          </article>
          <article className="stat-card">
            <strong>{stats.domainCount}</strong>
            <span>도메인 수</span>
          </article>
          <article className="stat-card">
            <strong>{stats.doneCount}</strong>
            <span>완료한 링크</span>
          </article>
        </div>
      </header>

      <main className="layout-grid">
        <section className="card panel">
          <div className="panel-header">
            <h2>입력</h2>
            <span className="notice">{notice}</span>
          </div>
          <div className="input-actions">
            <label className="button secondary">
              txt 파일 업로드
              <input type="file" accept=".txt,text/plain" hidden onChange={handleFileUpload} />
            </label>
            <button className="button secondary" type="button" onClick={handleSampleLoad}>
              샘플 데이터 불러오기
            </button>
          </div>
          <textarea
            className="chat-input"
            value={inputText}
            onChange={(event) => setInputText(event.target.value)}
            placeholder="카카오톡 내보내기 txt 내용을 붙여넣으세요."
          />
          <button className="button primary" type="button" onClick={handleParseClick}>
            링크 추출하기
          </button>
        </section>

        <section className="card panel">
          <div className="panel-header">
            <h2>필터</h2>
            <span>
              {filteredItems.length}개 중 {Math.min(visibleItems.length, filteredItems.length)}개 표시
            </span>
          </div>
          <div className="filter-grid">
            <label>
              검색어
              <input
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder="URL, 메모, 태그, 발신자 검색"
              />
            </label>
            <label>
              상태
              <select value={statusFilter} onChange={(event) => setStatusFilter(event.target.value as 'all' | LinkStatus)}>
                {STATUS_OPTIONS.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </select>
            </label>
            <label>
              도메인
              <select value={domainFilter} onChange={(event) => setDomainFilter(event.target.value)}>
                {domains.map((domain) => (
                  <option key={domain} value={domain}>
                    {domain === 'all' ? '전체 도메인' : domain}
                  </option>
                ))}
              </select>
            </label>
            <label>
              태그
              <select value={tagFilter} onChange={(event) => setTagFilter(event.target.value)}>
                {tags.map((tag) => (
                  <option key={tag} value={tag}>
                    {tag === 'all' ? '전체 태그' : tag}
                  </option>
                ))}
              </select>
            </label>
            <label>
              정렬
              <select value={sortBy} onChange={(event) => setSortBy(event.target.value as SortOption)}>
                {SORT_OPTIONS.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </select>
            </label>
          </div>
        </section>

        <section className="card panel">
          <div className="panel-header">
            <h2>데이터 관리</h2>
          </div>
          <div className="data-actions">
            <button className="button secondary" type="button" onClick={handleJsonExport} disabled={!items.length}>
              JSON 내보내기
            </button>
            <button className="button secondary" type="button" onClick={handleCsvExport} disabled={!items.length}>
              CSV 내보내기
            </button>
            <button className="button secondary" type="button" onClick={() => importRef.current?.click()}>
              JSON 가져오기
            </button>
            <button className="button danger" type="button" onClick={handleClear} disabled={!items.length}>
              전체 삭제
            </button>
            <input ref={importRef} type="file" accept="application/json,.json" hidden onChange={handleJsonImport} />
          </div>
        </section>

        <section className="list-panel">
          {filteredItems.length > PAGE_SIZE ? (
            <div className="card list-summary">
              <strong>대량 링크 보호 모드</strong>
              <span>
                총 {filteredItems.length}개 결과를 한 번에 렌더링하지 않고 {PAGE_SIZE}개씩 표시합니다. 검색/도메인/태그 필터를 쓰면 더 빠르게 찾을 수 있습니다.
              </span>
            </div>
          ) : null}
          {filteredItems.length ? (
            visibleItems.map((item) => {
              const latest = item.occurrences[0];
              return (
                <article className="card link-card" key={item.url}>
                  <div className="link-head">
                    <div>
                      <span className={`status-badge status-${item.status}`}>{statusLabel(item.status)}</span>
                      <h3>{item.title || item.url}</h3>
                      <a href={item.url} target="_blank" rel="noreferrer">
                        {item.url}
                      </a>
                    </div>
                    <a className="button primary small" href={item.url} target="_blank" rel="noreferrer">
                      새 탭 열기
                    </a>
                  </div>

                  <div className="meta-grid">
                    <span>도메인: {item.domain}</span>
                    <span>발견: {item.count}회</span>
                    <span>최신 발신자: {latest?.sender ?? '-'}</span>
                    <span>최신 시각: {dateFormatter.format(item.lastSeen)}</span>
                  </div>

                  <p className="snippet">{latest?.context || '문맥 정보 없음'}</p>

                  <div className="edit-grid">
                    <label>
                      제목
                      <input value={item.title} onChange={(event) => updateItem(item.url, { title: event.target.value })} />
                    </label>
                    <label>
                      상태
                      <select
                        value={item.status}
                        onChange={(event) => updateItem(item.url, { status: event.target.value as LinkStatus })}
                      >
                        {STATUS_OPTIONS.filter((option) => option.value !== 'all').map((option) => (
                          <option key={option.value} value={option.value}>
                            {option.label}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="full-width">
                      태그
                      <input
                        value={item.tags.join(', ')}
                        onChange={(event) =>
                          updateItem(item.url, {
                            tags: event.target.value
                              .split(',')
                              .map((tag) => tag.trim())
                              .filter(Boolean),
                          })
                        }
                        placeholder="예: 읽을거리, 개발, 저장"
                      />
                    </label>
                    <label className="full-width">
                      메모
                      <textarea value={item.memo} onChange={(event) => updateItem(item.url, { memo: event.target.value })} />
                    </label>
                  </div>

                  <details>
                    <summary>발견 기록 {item.count}건 보기</summary>
                    <ul className="occurrence-list">
                      {item.occurrences.slice(0, 50).map((occurrence) => (
                        <li key={occurrence.id}>
                          <strong>
                            {occurrence.sender} · {occurrence.dateLabel} {occurrence.timeLabel}
                          </strong>
                          <p>{occurrence.context}</p>
                        </li>
                      ))}
                      {item.occurrences.length > 50 ? (
                        <li className="muted">나머지 {item.occurrences.length - 50}건은 JSON/CSV 내보내기에서 확인할 수 있습니다.</li>
                      ) : null}
                    </ul>
                  </details>
                </article>
              );
            })
          ) : (
            <section className="card empty-state">
              <h2>아직 링크가 없습니다</h2>
              <p>샘플 데이터를 불러오거나 카카오톡 txt를 넣고 링크를 추출해보세요.</p>
            </section>
          )}
          {visibleItems.length < filteredItems.length ? (
            <button className="button secondary load-more" type="button" onClick={() => setVisibleCount((count) => count + PAGE_SIZE)}>
              더 보기 ({visibleItems.length}/{filteredItems.length})
            </button>
          ) : null}
        </section>
      </main>
    </div>
  );
}

export default App;
