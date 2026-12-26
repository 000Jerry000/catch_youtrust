import { markStale, readCompany, scrollStep } from './page-scripts.js';

export const LIST_URL = 'https://youtrust.jp/companies';
// The list page loads this itself; it contains the id of every company, so it tells us the true total.
const ALL_IDS_URL = 'https://youtrust.jp/api/v2/public/company_pages';

const PAGE_TIMEOUT_MS = 40_000;
const MAX_ATTEMPTS = 3;
const MAX_FAILURES_IN_A_ROW = 8;

export class StoppedError extends Error {}
/** An error that trying again will not fix. */
class PermanentError extends Error {}

export function sleep(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(new StoppedError('Stopped'));
    const onAbort = () => {
      clearTimeout(timer);
      reject(new StoppedError('Stopped'));
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

/** Returns the canonical https://youtrust.jp/companies/<id> URL, or null if it is not a company page. */
export function parseCompanyUrl(input) {
  let s = input.trim();
  if (/^(www\.)?youtrust\.jp\//i.test(s)) s = `https://${s}`;
  try {
    const url = new URL(s);
    const match = url.pathname.match(/^\/companies\/([^/]+)/);
    if (!/^(www\.)?youtrust\.jp$/.test(url.hostname) || !match) return null;
    return `${LIST_URL}/${match[1]}`;
  } catch {
    return null;
  }
}

/** A browser tab this extension opened for itself. Reopens it if the user closes it. */
export class WorkTab {
  id = null;

  async open(url, active) {
    if (this.id !== null) {
      await this.run(markStale).catch(() => {});
      try {
        await chrome.tabs.update(this.id, { url });
        return;
      } catch {
        await this.close();
      }
    }
    const tab = await chrome.tabs.create({ url, active });
    this.id = tab.id;
    await rememberTab(tab.id, true);
  }

  async exists() {
    return this.id !== null && (await chrome.tabs.get(this.id).then(() => true, () => false));
  }

  async run(func, ...args) {
    const [{ result }] = await chrome.scripting.executeScript({
      target: { tabId: this.id },
      func,
      args,
      injectImmediately: true, // otherwise this waits for the page to finish loading, which delays Stop
    });
    return result;
  }

  async close() {
    const id = this.id;
    this.id = null;
    if (id === null) return;
    await chrome.tabs.remove(id).catch(() => {});
    await rememberTab(id, false);
  }
}

// Our open tabs are recorded so they can be cleaned up if the panel is closed mid-run.
let tabWrites = Promise.resolve();
function rememberTab(id, open) {
  tabWrites = tabWrites.then(async () => {
    const { workTabs = [] } = await chrome.storage.session.get('workTabs');
    const rest = workTabs.filter((t) => t !== id);
    await chrome.storage.session.set({ workTabs: open ? [...rest, id] : rest });
  });
  return tabWrites;
}

export async function closeLeftoverTabs() {
  const { workTabs = [] } = await chrome.storage.session.get('workTabs');
  for (const id of workTabs) await chrome.tabs.remove(id).catch(() => {});
  await chrome.storage.session.remove('workTabs');
}

async function loadCompany(tab, url, signal) {
  await tab.open(url, false);
  const deadline = Date.now() + PAGE_TIMEOUT_MS;
  let readyAt = 0;
  while (Date.now() < deadline) {
    await sleep(250, signal);
    let page;
    try {
      page = await tab.run(readCompany);
    } catch {
      // Normal while the tab is navigating; only a problem if the tab is gone.
      if (!(await tab.exists())) throw new Error('The work tab was closed');
      continue;
    }
    if (page?.state === 'redirected') {
      throw new PermanentError(`Company page not available (redirected to ${page.path})`);
    }
    if (page?.state === 'ready') {
      readyAt ||= Date.now();
      // The overview renders together with the header; allow a moment in case it lags behind.
      if (page.hasOverview || Date.now() - readyAt > 2000) return { ...page.data, url };
    }
  }
  throw new Error('Timed out waiting for the page to load');
}

export async function extractCompany(tab, url, signal) {
  for (let attempt = 1; ; attempt++) {
    try {
      return await loadCompany(tab, url, signal);
    } catch (e) {
      if (e instanceof StoppedError || e instanceof PermanentError || attempt >= MAX_ATTEMPTS) throw e;
      await sleep(3000 * attempt, signal);
    }
  }
}

async function fetchTotal(signal) {
  try {
    const res = await fetch(ALL_IDS_URL, { signal });
    const total = (await res.json()).all_company_page_ids.length;
    return total > 0 ? total : null;
  } catch {
    return null; // Only used as a cross-check; scrolling works without it.
  }
}

/**
 * Scrolls /companies until every company is loaded (or `limit` links are found).
 * onProgress({ links, total, hidden }) is called on every step.
 */
export async function collectLinks({ limit, signal, onProgress }) {
  const total = await fetchTotal(signal);
  const found = new Set();
  const tab = new WorkTab();
  try {
    await tab.open(LIST_URL, true);
    let lastGrowth = Date.now();
    let lastNudge = Date.now();
    for (;;) {
      await sleep(250, signal);
      const quiet = Date.now() - lastGrowth;
      // The page loads 20 more each time its bottom scrolls into view, so keep leaving and returning.
      const nudge = quiet > 250 && Date.now() - lastNudge > 400;
      if (nudge) lastNudge = Date.now();

      let step;
      try {
        step = await tab.run(scrollStep, nudge);
      } catch {
        if (!(await tab.exists())) throw new Error('The company list tab was closed before all links were collected');
        if (quiet > PAGE_TIMEOUT_MS) throw new Error('The company list page did not load');
        continue;
      }
      if (step.path.replace(/\/$/, '') !== '/companies') {
        throw new Error('The company list tab was navigated to another page');
      }

      const before = found.size;
      step.links.forEach((l) => found.add(l));
      // Chrome suspends "load more" in tabs that are not on screen, so waiting there proves nothing.
      if (found.size > before || !step.visible) lastGrowth = Date.now();
      onProgress({ links: [...found], total, hidden: !step.visible });

      if (limit && found.size >= limit) return { links: [...found], total, complete: found.size >= total };
      if (total && found.size >= total) return { links: [...found], total, complete: true };
      if (Date.now() - lastGrowth > (total || !found.size ? 25_000 : 12_000)) {
        if (!found.size) throw new Error('No companies appeared on the list page');
        return { links: [...found], total, complete: true };
      }
    }
  } finally {
    await tab.close();
  }
}

/** Visits each URL using `parallel` background tabs. */
export async function extractAll({ urls, parallel, signal, onRow, onError }) {
  const queue = [...urls];
  let failuresInARow = 0;
  let fatal = null;
  const worker = async () => {
    const tab = new WorkTab();
    try {
      while (queue.length && !fatal) {
        const url = queue.shift();
        try {
          onRow(await extractCompany(tab, url, signal));
          failuresInARow = 0;
        } catch (e) {
          if (e instanceof StoppedError) throw e;
          onError(url, e.message);
          if (!(e instanceof PermanentError) && ++failuresInARow >= MAX_FAILURES_IN_A_ROW) {
            fatal = new Error(
              `Paused: ${failuresInARow} pages in a row failed. Check your connection or wait a while, then press Resume.`,
            );
          }
        }
        await sleep(300, signal);
      }
    } finally {
      await tab.close();
    }
  };
  const results = await Promise.allSettled(Array.from({ length: Math.min(parallel, urls.length) }, worker));
  if (fatal) throw fatal;
  const failed = results.find((r) => r.status === 'rejected');
  if (failed) throw failed.reason;
}
