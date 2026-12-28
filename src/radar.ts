export {};

interface Item {
  title: string;
  url: string;
}

interface Snapshot {
  date: string;
  updated: string;
  boards: { id: string; name: string; items: Item[] }[];
  topics: { title: string; sources: Record<string, string> }[];
  tech: (Item & { source: string; tag: string; time: string })[];
  missing: string[];
}

const byId = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const keyword = byId<HTMLInputElement>('keyword');
const day = byId<HTMLSelectElement>('day');
const platform = byId<HTMLSelectElement>('platform');
const tabs = [...document.querySelectorAll<HTMLButtonElement>('.channel-bar [role=tab]')];
const panels = [...document.querySelectorAll<HTMLElement>('.radar [role=tabpanel]')];
const previous = byId<HTMLButtonElement>('prev');
const next = byId<HTMLButtonElement>('next');
const more = byId<HTMLButtonElement>('more');
const empty = byId('empty');
const notice = byId('notice');
const retry = byId('retry');
const pageSize = 7;
const batch = 6;

let latest: Snapshot & { dates: string[] };
let current: Snapshot | undefined;
let channel = 'topics';
let page = 1;
let limit = batch;
let expanded = '';

function clone<T extends HTMLElement>(id: string) {
  return byId<HTMLTemplateElement>(id).content.firstElementChild!.cloneNode(true) as T;
}

function linkRow(id: string, item: Item) {
  const link = clone<HTMLAnchorElement>(id);
  link.href = item.url;
  link.title = item.title;
  link.querySelector('strong')!.textContent = item.title;
  return link;
}

function matches(...values: string[]) {
  const term = keyword.value.trim().toLowerCase();
  return values.some(value => value.toLowerCase().includes(term));
}

function rank(link: HTMLElement, index: number) {
  const number = link.querySelector('.rank')!;
  number.textContent = String(index + 1).padStart(2, '0');
  number.classList.toggle('top', index < 3);
}

function goTo(number: number) {
  page = number;
  render();
  byId('topics').scrollIntoView({ block: 'nearest' });
}

function showTopics(data: Snapshot) {
  const topics = data.topics.filter(item =>
    (!platform.value || item.sources[platform.value]) && matches(item.title, ...Object.keys(item.sources))
  );
  const start = (page - 1) * pageSize;
  const rows = topics.slice(start, start + pageSize).map((item, i) => {
    const sources = Object.keys(item.sources);
    const row = linkRow('topic-row', { title: item.title, url: item.sources[platform.value || sources[0]] });
    rank(row, start + i);
    const source = row.querySelector<HTMLElement>('.source')!;
    source.textContent = sources.slice(0, 2).join(' · ');
    source.title = sources.join(' · ');
    const meter = row.querySelector('meter')!;
    meter.max = data.boards.length;
    meter.value = sources.length;
    row.querySelector('.heat span')!.textContent = String(sources.length);
    return row;
  });
  byId('ranking').replaceChildren(...rows);
  byId('board-label').textContent = platform.value || '全部平台';

  const count = Math.ceil(topics.length / pageSize);
  byId('pagination').hidden = count < 2;
  previous.disabled = page === 1;
  next.disabled = page >= count;
  const pages = byId('pages');
  pages.replaceChildren();
  const first = Math.max(1, Math.min(page - 1, count - 2));
  for (let i = first; i <= Math.min(first + 2, count); i++) {
    const button = document.createElement('button');
    button.textContent = String(i);
    button.setAttribute('aria-label', `第 ${i} 页`);
    if (i === page) button.setAttribute('aria-current', 'page');
    button.onclick = () => {
      goTo(i);
      pages.querySelector<HTMLButtonElement>('button[aria-current]')?.focus({ preventScroll: true });
    };
    pages.append(button);
  }
  return topics.length;
}

function showBoards(data: Snapshot) {
  const container = byId('boards');
  container.replaceChildren();
  container.classList.toggle('expanded', !!expanded);
  for (const board of data.boards) {
    if (expanded && expanded !== board.id) continue;
    const entries = board.items.map((item, index) => ({ item, index }))
      .filter(({ item }) => matches(item.title, board.name));
    if (!entries.length && keyword.value.trim()) continue;
    const card = clone<HTMLElement>('board-card');
    card.querySelector('use')!.setAttribute('href', '#' + board.id);
    card.querySelector('h2')!.textContent = board.name;
    const button = card.querySelector('button')!;
    button.hidden = !expanded && entries.length <= 4;
    button.setAttribute('aria-expanded', String(!!expanded));
    if (expanded) button.querySelector('span')!.textContent = '返回全部平台';
    button.onclick = () => {
      expanded = expanded ? '' : board.id;
      render();
      const toggle = container.querySelector(`use[href="#${board.id}"]`)?.closest('header')?.querySelector('button');
      toggle?.focus({ preventScroll: true });
      container.scrollIntoView({ block: 'start' });
    };
    const list = card.querySelector('div')!;
    for (const { item, index } of expanded ? entries : entries.slice(0, 4)) {
      const link = linkRow('board-row', item);
      rank(link, index);
      list.append(link);
    }
    if (!entries.length) list.textContent = '暂无榜单数据';
    container.append(card);
  }
  return container.childElementCount;
}

function showTech(data: Snapshot) {
  const items = data.tech.filter(item => matches(item.title, item.tag, item.source));
  const timeline = byId('timeline');
  timeline.replaceChildren();
  let last = '';
  let list: HTMLElement;
  for (const item of items.slice(0, limit)) {
    if (item.time !== last) {
      const group = clone<HTMLElement>('time-group');
      group.querySelector('h2')!.textContent = item.time;
      list = group.querySelector('div')!;
      timeline.append(group);
      last = item.time;
    }
    const link = linkRow('tech-row', item);
    link.querySelector('.tag')!.textContent = item.tag;
    link.querySelector('.source')!.textContent = item.source;
    list!.append(link);
  }
  more.hidden = limit >= items.length;
  return items.length;
}

function render() {
  for (const panel of panels) panel.hidden = !current || panel.id !== channel;
  empty.hidden = true;
  if (!current) return;
  const count = channel === 'topics' ? showTopics(current)
    : channel === 'boards' ? showBoards(current) : showTech(current);
  empty.hidden = count > 0;
  empty.textContent = keyword.value.trim() ? '没有匹配的热点，试试其他关键词。' : '该日期暂无相关内容。';
}

function resetView() {
  page = 1;
  limit = batch;
  expanded = '';
  render();
}

async function readDay(selected: string): Promise<Snapshot> {
  if (latest && selected === latest.date) return latest;
  // Pages 会缓存 JSON 十分钟，刷新页面时向服务器确认最新榜单是否已变更。
  const response = await fetch('/radar/data/' + (selected || 'latest') + '.json', {
    cache: selected ? 'default' : 'no-cache',
  });
  if (!response.ok) throw new Error(response.statusText);
  const data = await response.json();
  if (!selected) {
    latest = data;
    const today = new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Shanghai' });
    day.replaceChildren(...latest.dates.map(date => new Option(date === today ? '今天' : date, date)));
  }
  return data;
}

async function loadDay() {
  const selected = day.value;
  current = undefined;
  day.disabled = true;
  retry.hidden = true;
  notice.textContent = '正在加载热点…';
  byId('updated').textContent = '获取更新中';
  byId('day-label').textContent = day.selectedOptions[0]?.text ?? '今天';
  render();
  try {
    current = await readDay(selected);
    byId('day-label').textContent = day.selectedOptions[0].text;
    byId('updated').textContent = '更新于 ' + current.updated;
    const filter = platform.value;
    platform.replaceChildren(new Option('全部平台', ''), ...current.boards.map(b => new Option(b.name, b.name)));
    if (current.boards.some(b => b.name === filter)) platform.value = filter;
    notice.textContent = current.missing.length
      ? current.missing.join('、') + ' 本次未更新，仅显示当日已采集的内容。' : '';
    resetView();
  } catch {
    current = undefined;
    render();
    byId('updated').textContent = '暂无更新';
    notice.textContent = '暂时无法读取这一天的热点。';
    retry.hidden = false;
  } finally {
    day.disabled = !day.options.length;
  }
}

tabs.forEach((tab, index) => {
  tab.onclick = () => {
    channel = tab.getAttribute('aria-controls')!;
    for (const other of tabs) {
      other.setAttribute('aria-selected', String(tab === other));
      other.tabIndex = tab === other ? 0 : -1;
    }
    resetView();
  };
  tab.onkeydown = event => {
    const keys: Record<string, number> = {
      ArrowLeft: (index + tabs.length - 1) % tabs.length,
      ArrowRight: (index + 1) % tabs.length,
      Home: 0,
      End: tabs.length - 1,
    };
    const target = tabs[keys[event.key]];
    if (target) {
      event.preventDefault();
      target.focus();
      target.click();
    }
  };
});
keyword.oninput = resetView;
document.addEventListener('keydown', event => {
  if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
    event.preventDefault();
    keyword.focus();
    keyword.select();
  }
});
day.onchange = loadDay;
retry.onclick = loadDay;
platform.onchange = resetView;
previous.onclick = () => goTo(page - 1);
next.onclick = () => goTo(page + 1);
more.onclick = () => {
  limit += batch;
  render();
};
loadDay();
