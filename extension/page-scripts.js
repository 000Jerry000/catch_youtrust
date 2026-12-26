// These functions are injected into youtrust.jp pages with chrome.scripting.executeScript.
// Each must be self-contained: nothing outside the function body is available in the page.

/** Marks the current document so that, after navigating, we can tell it from the new one. */
export function markStale() {
  globalThis.__ytExporterStale = true;
}

/** One step on /companies: returns the company links loaded so far and scrolls to the bottom. */
export function scrollStep(nudge) {
  const links = [];
  for (const a of document.querySelectorAll('a[href*="/companies/"]')) {
    const url = new URL(a.href, location.href);
    const match = url.origin === location.origin && url.pathname.match(/^\/companies\/([^/]+)\/?$/);
    // Company cards always contain the cover image; this skips plain navigation links.
    if (match && a.querySelector('img')) links.push(`${url.origin}/companies/${match[1]}`);
  }
  const root = document.scrollingElement;
  // Moving away from the bottom first makes the page's "load more" trigger fire again.
  if (nudge) root.scrollTop = Math.max(0, root.scrollHeight - root.clientHeight * 2.5);
  else root.scrollTop = root.scrollHeight;
  return { links, visible: document.visibilityState === 'visible', path: location.pathname };
}

/**
 * Reads the company page. Returns { state: 'loading' | 'redirected' | 'ready', ... }.
 * Fields the company has not filled in come back as ''.
 * Logged-in and logged-out visitors get slightly different markup; this must work with both.
 */
export function readCompany() {
  if (globalThis.__ytExporterStale) return { state: 'loading' };
  if (!location.pathname.startsWith('/companies/')) return { state: 'redirected', path: location.pathname };

  const text = (el) => (el ? el.textContent.replace(/\s+/g, ' ').trim() : '');
  const digits = (s) => s.replace(/[^\d]/g, '');

  // Header block. The heading exists before the data arrives, the follower count does not.
  // When logged in, the count is a button and may share its row with "N人のつながりが所属".
  let header = null;
  let followerLine = null;
  for (const h1 of document.querySelectorAll('h1')) {
    followerLine = [...h1.parentElement.querySelectorAll('p')].find((p) => /^[\d,]*\s*フォロワー$/.test(text(p)));
    if (followerLine) {
      header = h1;
      break;
    }
  }
  // 会社概要 (overview) section. It is an <h2> when logged out and an <h3> when logged in, and it is
  // shown even if the company left everything empty, so if it is missing the page is not ready yet.
  const heading = [...document.querySelectorAll('h1, h2, h3, h4, h5, h6')].find((h) => text(h) === '会社概要');
  if (!header || !heading) return { state: 'loading' };

  const next = header.nextElementSibling;
  const title = next && next.tagName === 'P' && next !== followerLine ? text(next) : '';

  // Each item is a label <p> followed by its value.
  const section = heading.parentElement.parentElement;
  const valueOf = (label) => {
    const p = [...section.querySelectorAll('p')].find((el) => text(el) === label && el.nextElementSibling);
    return p ? p.nextElementSibling : null;
  };

  const social = { x: '', facebook: '', note: '', other: [] };
  const socialBox = valueOf('SNS');
  for (const a of socialBox ? socialBox.querySelectorAll('a[href]') : []) {
    const kind = a.querySelector('img')?.alt.toLowerCase();
    const key = { twitter: 'x', x: 'x', facebook: 'facebook', note: 'note' }[kind];
    if (key && !social[key]) social[key] = a.getAttribute('href');
    else social.other.push(a.getAttribute('href'));
  }

  // The logo sits beside the header block; other companies' logos can appear further down the page.
  const logo = header.parentElement.parentElement.querySelector('img[src*="/logo_images/"]');

  return {
    state: 'ready',
    data: {
      name: text(header),
      title,
      website: valueOf('ホームページ')?.getAttribute('href') || '',
      address: text(valueOf('所在地')),
      followers: digits(text(followerLine)),
      representative: text(valueOf('代表者')),
      employees: digits(text(valueOf('従業員数'))),
      established: text(valueOf('設立日')),
      x: social.x,
      facebook: social.facebook,
      note: social.note,
      otherSocial: social.other.join(' '),
      logo: logo ? logo.src.split('?')[0] : '', // without the thumbnail-size suffix
    },
  };
}
