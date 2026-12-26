import { COLUMNS, downloadCsv } from './csv.js';
import { StoppedError, WorkTab, closeLeftoverTabs, collectLinks, extractAll, extractCompany, parseCompanyUrl } from './scraper.js';

const $ = (id) => document.getElementById(id);

const DATA_VERSION = 2; // format of the saved results

const emptyBulk = () => ({ links: [], linksComplete: false, total: null, rows: {}, failed: {} });
let single = []; // rows, newest last
let bulk = emptyBulk(); // rows and failed are keyed by company URL
let running = null; // null | 'single' | 'bulk'
let abort = null;

// ---------- storage: results survive closing the panel ----------

let saveTimer = null;
function save() {
  saveTimer ??= setTimeout(flush, 1000);
}
function flush() {
  clearTimeout(saveTimer);
  saveTimer = null;
  return chrome.storage.local.set({ single, bulk, version: DATA_VERSION });
}
async function load() {
  const saved = await chrome.storage.local.get(['single', 'bulk', 'version']);
  single = saved.single ?? [];
  bulk = saved.bulk ?? emptyBulk();
  if (saved.version !== DATA_VERSION) {
    // Version 1.0.0 missed the 会社概要 section when logged in. Visit the affected companies again.
    const overview = ['representative', 'employees', 'established', 'x', 'facebook', 'note', 'otherSocial'];
    for (const [url, row] of Object.entries(bulk.rows)) {
      if (overview.every((key) => !row[key])) delete bulk.rows[url];
    }
  }
}

// ---------- rendering ----------

function setStatus(id, message, isError = false) {
  $(id).textContent = message;
  $(id).classList.toggle('error', isError);
}

function element(tag, content) {
  const el = document.createElement(tag);
  el.append(content);
  return el;
}

const limitValue = () => Math.max(0, Math.floor(Number($('limit').value)) || 0);
const targetLinks = () => (limitValue() ? bulk.links.slice(0, limitValue()) : bulk.links);
const pendingLinks = () => targetLinks().filter((url) => !bulk.rows[url]);
const needsLinks = () => !bulk.linksComplete && !(limitValue() && bulk.links.length >= limitValue());

function render() {
  const rows = Object.values(bulk.rows);
  const failed = Object.entries(bulk.failed);
  const busy = running !== null;

  $('single-run').disabled = busy;
  $('single-export').disabled = single.length === 0;
  $('single-export').textContent = single.length > 1 ? `Export CSV (${single.length})` : 'Export CSV';
  $('single-clear').disabled = busy || single.length === 0;
  const last = single.at(-1);
  $('single-result').hidden = !last;
  $('single-result').replaceChildren(
    ...(last ? COLUMNS.filter(([key]) => last[key]).flatMap(([key, label]) => [element('dt', label), element('dd', last[key])]) : []),
  );

  $('bulk-run').hidden = running === 'bulk';
  $('bulk-run').disabled = busy || (!needsLinks() && pendingLinks().length === 0);
  $('bulk-run').textContent = bulk.links.length ? 'Resume' : 'Start';
  $('bulk-stop').hidden = running !== 'bulk';
  $('bulk-export').disabled = rows.length === 0;
  $('bulk-clear').disabled = busy || bulk.links.length === 0;
  $('parallel').disabled = $('limit').disabled = busy;
  $('count-links').textContent = bulk.total ? `${bulk.links.length} / ${bulk.total}` : bulk.links.length;
  $('count-rows').textContent = rows.length;
  $('count-failed').textContent = failed.length;

  $('failed-box').hidden = failed.length === 0;
  $('failed-list').replaceChildren(
    ...failed.map(([url, message]) => {
      const a = element('a', url);
      a.href = url;
      a.target = '_blank';
      const li = element('li', a);
      li.append(` – ${message}`);
      return li;
    }),
  );
  $('recent').replaceChildren(...rows.slice(-5).reverse().map((r) => element('li', r.name)));
}

function showProgress(done, total) {
  $('bulk-progress').hidden = false;
  if (total) {
    $('bulk-progress').max = total;
    $('bulk-progress').value = done;
  } else {
    $('bulk-progress').removeAttribute('value');
  }
}

/** Runs one job at a time, also across panels open in several windows. */
async function exclusive(kind, statusId, job) {
  if (running) return;
  await navigator.locks.request('youtrust-exporter-run', { ifAvailable: true }, async (lock) => {
    if (!lock) return setStatus(statusId, 'Already running in another window.', true);
    running = kind;
    abort = new AbortController();
    try {
      await closeLeftoverTabs();
      await load();
      render();
      await job(abort.signal);
    } catch (e) {
      if (e instanceof StoppedError || e.name === 'AbortError') setStatus(statusId, 'Stopped. Results so far are kept.');
      else setStatus(statusId, e.message, true);
    } finally {
      running = null;
      $('bulk-progress').hidden = true;
      await flush();
      render();
    }
  });
}

// ---------- 1. single company ----------

$('single-form').addEventListener('submit', (event) => {
  event.preventDefault();
  const url = parseCompanyUrl($('single-url').value);
  if (!url) {
    setStatus('single-status', 'Enter a company page URL such as https://youtrust.jp/companies/evem', true);
    return;
  }
  exclusive('single', 'single-status', async (signal) => {
    setStatus('single-status', 'Loading the page…');
    const tab = new WorkTab();
    try {
      const row = await extractCompany(tab, url, signal);
      single = [...single.filter((r) => r.url !== url), row];
      render();
      setStatus('single-status', 'Done.');
    } finally {
      await tab.close();
    }
  });
});

$('single-export').addEventListener('click', () => downloadCsv(single, 'youtrust_company'));
$('single-clear').addEventListener('click', () => {
  single = [];
  setStatus('single-status', '');
  flush();
  render();
});

// ---------- 2. all companies ----------

$('bulk-run').addEventListener('click', () =>
  exclusive('bulk', 'bulk-status', async (signal) => {
    if (needsLinks()) {
      const result = await collectLinks({
        limit: limitValue(),
        signal,
        onProgress: ({ links, total, hidden }) => {
          setStatus(
            'bulk-status',
            hidden ? 'Waiting: bring the YOUTRUST company list tab to the front so it can keep loading.' : 'Step 1 of 2: scrolling the company list…',
            hidden,
          );
          bulk.total = total;
          // On a re-run, keep what was found before until the new list has caught up.
          if (links.length > bulk.links.length) bulk.links = links;
          showProgress(links.length, limitValue() || total);
          save();
          render();
        },
      });
      bulk.links = [...new Set([...result.links, ...bulk.links])];
      bulk.linksComplete = result.complete;
    }

    const urls = pendingLinks();
    const target = targetLinks().length;
    const started = Date.now();
    let handled = 0;
    const update = () => {
      const left = urls.length - handled;
      const minutes = Math.ceil((((Date.now() - started) / handled) * left) / 60_000);
      const eta = handled >= 5 && left ? ` About ${minutes} min left.` : '';
      setStatus('bulk-status', `Step 2 of 2: visiting company pages…${eta}`);
      showProgress(target - left, target);
      save();
      render();
    };
    update();
    await extractAll({
      urls,
      parallel: Number($('parallel').value),
      signal,
      onRow: (row) => {
        bulk.rows[row.url] = row;
        delete bulk.failed[row.url];
        handled++;
        update();
      },
      onError: (url, message) => {
        bulk.failed[url] = message;
        handled++;
        update();
      },
    });

    const failed = pendingLinks().length;
    const missing = bulk.linksComplete && bulk.total ? bulk.total - bulk.links.length : 0;
    const notes = [];
    if (failed) notes.push(`${failed} failed; press Resume to try them again.`);
    if (missing > 0) notes.push(`The list showed ${bulk.links.length} of ${bulk.total} companies; to rescan, press Clear, then Start.`);
    setStatus('bulk-status', ['Finished.', ...notes].join(' '), notes.length > 0);
  }),
);

$('bulk-stop').addEventListener('click', () => {
  setStatus('bulk-status', 'Stopping…');
  abort?.abort();
});
$('limit').addEventListener('input', render);
$('bulk-export').addEventListener('click', () => {
  // Same order as on the site.
  downloadCsv(bulk.links.map((url) => bulk.rows[url]).filter(Boolean), 'youtrust_companies');
});
$('bulk-clear').addEventListener('click', () => {
  const count = Object.keys(bulk.rows).length;
  if (count && !confirm(`Delete the ${count} extracted companies from this panel?`)) return;
  bulk = emptyBulk();
  setStatus('bulk-status', '');
  flush();
  render();
});

// ---------- start-up ----------

// Keep an idle panel in another window in step with the one doing the work.
chrome.storage.local.onChanged.addListener(async () => {
  if (running || saveTimer) return;
  await load();
  render();
});

await load();
render();
// Tabs left over from a panel that was closed mid-run; skipped if another window is running.
navigator.locks.request('youtrust-exporter-run', { ifAvailable: true }, (lock) => lock && closeLeftoverTabs());
if (bulk.links.length && (needsLinks() || pendingLinks().length)) {
  setStatus('bulk-status', 'An earlier run is unfinished. Press Resume to continue.');
}
