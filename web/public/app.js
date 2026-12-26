import {
  HAS_FIELDS, RANGES, SORTS, applyFilters, countOptions, emptyFilters, fromParams, prepare, toParams,
} from './filters.js';

const $ = (id) => document.getElementById(id);
const PAGE = 60; // cards added at a time

let user = null;
let companies = [];
let filters = fromParams(location.hash.slice(1));
let results = [];
let shown = 0;

/** Creates an element. Text always goes in as text, never as HTML. */
function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (key.startsWith('on')) el.addEventListener(key.slice(2), value);
    else if (key in el) el[key] = value;
    else el.setAttribute(key, value);
  }
  el.append(...children.filter((c) => c !== null && c !== undefined && c !== ''));
  return el;
}

async function api(method, url, body) {
  const isText = typeof body === 'string';
  let res;
  try {
    res = await fetch(url, {
      method,
      headers: body === undefined ? {} : { 'Content-Type': isText ? 'text/csv' : 'application/json' },
      body: body === undefined || isText ? body : JSON.stringify(body),
    });
  } catch {
    throw new Error('Cannot reach the server. Is it still running?');
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (res.status === 401 && user) showGate(false); // session ended
    throw new Error(data.error ?? 'Something went wrong.');
  }
  return data;
}

function message(el, text, isError = false) {
  el.textContent = text;
  el.classList.toggle('error', isError);
}

/** Runs a form's action on submit, with the button disabled meanwhile. */
function onSubmit(form, messageEl, action) {
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const button = form.querySelector('[type=submit]');
    button.disabled = true;
    message(messageEl, '');
    try {
      await action(new FormData(form));
    } catch (e) {
      message(messageEl, e.message, true);
    } finally {
      button.disabled = false;
    }
  });
}

// ---------- login ----------

let setupNeeded = false;

function showGate(setup) {
  user = null;
  setupNeeded = setup;
  document.querySelectorAll('dialog[open]').forEach((d) => d.close());
  $('directory').hidden = true;
  $('gate').hidden = false;
  $('gate-title').textContent = setup ? 'Create the administrator account' : 'Company Directory';
  $('gate-hint').textContent = setup
    ? 'This is the first start. This account can add other accounts and administrators later.'
    : 'Log in to browse the companies.';
  const form = $('gate-form');
  form.reset();
  $('gate-repeat').hidden = !setup;
  form.repeat.required = setup;
  form.password.autocomplete = setup ? 'new-password' : 'current-password';
  form.password.minLength = setup ? 8 : 0;
  form.querySelector('[type=submit]').textContent = setup ? 'Create administrator' : 'Log in';
  form.username.focus();
}

onSubmit($('gate-form'), $('gate-form').querySelector('.error'), async (data) => {
  if (setupNeeded && data.get('password') !== data.get('repeat')) throw new Error('The passwords do not match.');
  const body = { username: data.get('username'), password: data.get('password') };
  ({ user } = await api('POST', setupNeeded ? '/api/setup' : '/api/login', body));
  $('gate-form').reset();
  await showDirectory();
});

$('logout').addEventListener('click', async () => {
  await api('POST', '/api/logout').catch(() => {});
  showGate(false);
});

async function showDirectory() {
  $('gate').hidden = true;
  $('directory').hidden = false;
  $('who').textContent = user.username;
  $('open-admin').hidden = user.role !== 'admin';
  await loadCompanies();
}

async function loadCompanies() {
  try {
    const data = await api('GET', '/api/companies');
    companies = data.companies.map(prepare);
    $('data-info').textContent = `${companies.length} companies, last updated ${new Date(data.updatedAt).toLocaleString()}. Replacing keeps one backup of the current file.`;
    buildFilters();
    update();
  } catch (e) {
    companies = [];
    update();
    if (!user) return;
    $('empty').textContent = e.message;
  }
}

// ---------- filter panel ----------

let refreshPanel = [];

function buildFilters() {
  refreshPanel = [];
  $('filter-groups').replaceChildren(
    optionGroup('Prefecture', 'area', 'prefecture', 'Unclear or not given'),
    optionGroup('Tokyo ward', 'area', 'ward', null),
    rangeGroup('employees'),
    rangeGroup('year'),
    rangeGroup('followers'),
    optionGroup('Company type', 'type', 'type', 'Other'),
    hasGroup(),
  );
}

function group(title, ...content) {
  return h('fieldset', {}, h('legend', {}, title), ...content);
}

/** Checkboxes with live counts. Shows the most common options first and the rest on request. */
function optionGroup(title, countGroup, key, emptyLabel) {
  const totals = new Map();
  for (const c of companies) totals.set(c[key], (totals.get(c[key]) ?? 0) + 1);
  const values = [...totals.keys()].filter((v) => v !== '').sort((a, b) => totals.get(b) - totals.get(a));
  if (emptyLabel && totals.has('')) values.push('');

  const VISIBLE = 6;
  let expanded = false;
  const items = values.map((value) => {
    const count = h('span', { className: 'n' });
    const box = h('input', {
      type: 'checkbox',
      onchange: () => {
        filters[key] = box.checked ? [...filters[key], value] : filters[key].filter((v) => v !== value);
        update();
      },
    });
    return { value, box, count, el: h('label', { className: 'option' }, box, h('span', {}, value || emptyLabel), count) };
  });
  const more = h('button', {
    type: 'button',
    className: 'link',
    onclick: () => {
      expanded = !expanded;
      refresh();
    },
  });
  function refresh() {
    const counts = countOptions(companies, filters, countGroup, key);
    items.forEach(({ value, box, count, el }, i) => {
      const n = counts.get(value) ?? 0;
      box.checked = filters[key].includes(value);
      count.textContent = n;
      el.classList.toggle('none', n === 0);
      el.hidden = !expanded && i >= VISIBLE && !box.checked;
    });
    more.hidden = items.length <= VISIBLE;
    more.textContent = expanded ? 'Show fewer' : `Show all ${items.length}`;
  }
  refreshPanel.push(refresh);
  return group(title, ...items.map((i) => i.el), more);
}

function rangeGroup(key) {
  const { label, presets } = RANGES[key];
  const set = (range) => {
    filters[key] = range;
    update();
  };
  const input = (index, name) =>
    h('input', {
      type: 'number', min: 0, placeholder: name, 'aria-label': `${label}: ${name}`,
      oninput: (e) => {
        const range = [...filters[key]];
        range[index] = e.target.value === '' ? null : Math.max(0, Math.floor(Number(e.target.value)));
        set(range);
      },
    });
  const inputs = [input(0, 'From'), input(1, 'To')];
  const buttons = presets.map(([text, min, max]) => {
    const isOn = () => filters[key][0] === min && filters[key][1] === max;
    const el = h('button', { type: 'button', onclick: () => set(isOn() ? [null, null] : [min, max]) }, text);
    return { el, isOn };
  });
  refreshPanel.push(() => {
    inputs.forEach((el, i) => {
      if (document.activeElement !== el) el.value = filters[key][i] ?? '';
    });
    buttons.forEach(({ el, isOn }) => el.setAttribute('aria-pressed', isOn()));
  });
  return group(label, h('div', { className: 'presets' }, ...buttons.map((b) => b.el)), h('div', { className: 'range' }, inputs[0], '–', inputs[1]));
}

function hasGroup() {
  const rows = HAS_FIELDS.map(([field, label]) => {
    const select = h(
      'select',
      {
        onchange: () => {
          if (select.value) filters.has[field] = select.value;
          else delete filters.has[field];
          update();
        },
      },
      h('option', { value: '' }, 'Any'),
      h('option', { value: 'yes' }, 'Yes'),
      h('option', { value: 'no' }, 'No'),
    );
    refreshPanel.push(() => {
      select.value = filters.has[field] ?? '';
      select.classList.toggle('on', field in filters.has);
    });
    return h('label', { className: 'has' }, label, select);
  });
  return group('Information available', ...rows);
}

// ---------- results ----------

function rangeText(key) {
  const [min, max] = filters[key];
  const name = { employees: 'Employees', year: 'Founded', followers: 'Followers' }[key];
  const n = (v) => (key === 'year' ? String(v) : v.toLocaleString('en'));
  if (min === null) return `${name} up to ${n(max)}`;
  if (max === null) return `${name} ${n(min)}+`;
  return `${name} ${n(min)}–${n(max)}`;
}

function activeChips() {
  const chips = [];
  if (filters.q.trim()) chips.push([`“${filters.q.trim()}”`, () => (filters.q = '')]);
  const names = { prefecture: 'Unclear location', ward: '', type: 'Other type' };
  for (const key of Object.keys(names)) {
    for (const v of filters[key]) chips.push([v || names[key], () => (filters[key] = filters[key].filter((x) => x !== v))]);
  }
  for (const key of Object.keys(RANGES)) {
    if (filters[key].some((v) => v !== null)) chips.push([rangeText(key), () => (filters[key] = [null, null])]);
  }
  for (const [field, label] of HAS_FIELDS) {
    if (filters.has[field]) chips.push([`${filters.has[field] === 'yes' ? 'Has' : 'No'} ${label === 'X' || label === 'note' ? label : label.toLowerCase()}`, () => delete filters.has[field]]);
  }
  return chips;
}

function update() {
  results = applyFilters(companies, filters);
  shown = 0;
  $('cards').replaceChildren();
  showMore();

  $('count').textContent =
    results.length === companies.length ? `${companies.length} companies` : `${results.length} of ${companies.length} companies`;
  $('close-filters').textContent = `Show ${results.length} results`;
  $('empty').hidden = results.length > 0;
  $('empty').textContent = 'No company matches these filters. Remove one above, or reset them all.';

  const chips = activeChips();
  $('chips').replaceChildren(
    ...chips.map(([text, remove]) =>
      h('li', {}, h('button', { type: 'button', title: 'Remove this filter', onclick: () => { remove(); update(); } }, text, h('span', { 'aria-hidden': 'true' }, ' ×'))),
    ),
  );
  $('open-filters').textContent = chips.length ? `Filters (${chips.length})` : 'Filters';
  $('reset').disabled = chips.length === 0;
  if (document.activeElement !== $('q')) $('q').value = filters.q;
  $('sort').value = filters.sort;
  refreshPanel.forEach((refresh) => refresh());

  const params = toParams(filters);
  history.replaceState(null, '', params ? `#${params}` : location.pathname);
}

function showMore() {
  if (shown >= results.length) return;
  $('cards').append(...results.slice(shown, shown + PAGE).map(card));
  shown += PAGE;
}

const LEGAL_FORM = /株式会社|合同会社|有限会社|(一般|公益)(社団|財団)法人|\s/g;

function logo(c) {
  const letter = () => h('span', { className: 'logo letter', 'aria-hidden': 'true' }, [...c.name.replace(LEGAL_FORM, '')][0] ?? '');
  if (!c.logo) return letter();
  const img = h('img', { className: 'logo', alt: '', loading: 'lazy', width: 56, height: 56 });
  img.addEventListener('error', () => img.replaceWith(letter()), { once: true });
  img.src = c.logo;
  return img;
}

function card(c) {
  const external = (href, text) => (href ? h('a', { href, target: '_blank', rel: 'noopener noreferrer', title: `${text}: ${c.name}` }, text) : null);
  const fact = (label, value) => h('div', {}, h('dt', {}, label), h('dd', { className: value === null ? 'unknown' : '' }, value ?? '–'));
  const number = (n) => (n === null ? null : n.toLocaleString('en'));
  return h(
    'li',
    { className: 'card' },
    h('div', { className: 'card-head' }, logo(c), h('h2', {}, c.name)),
    c.title ? h('p', { className: 'title', title: c.title }, c.title) : null,
    h('dl', { className: 'facts' }, fact('Employees', number(c.employees)), fact('Founded', c.established || null), fact('Followers', number(c.followers))),
    h('dl', { className: 'details' }, fact('Representative', c.representative || null), fact('Address', c.address || null)),
    h('div', { className: 'links' }, external(c.website, 'Website'), external(c.x, 'X'), external(c.facebook, 'Facebook'), external(c.note, 'note'), external(c.page, 'YOUTRUST')),
  );
}

new IntersectionObserver((entries) => entries.some((e) => e.isIntersecting) && showMore(), { rootMargin: '800px' }).observe($('more'));

let typing;
$('q').addEventListener('input', () => {
  clearTimeout(typing);
  typing = setTimeout(() => {
    filters.q = $('q').value;
    update();
  }, 120);
});
$('sort').append(...Object.entries(SORTS).map(([value, [label]]) => h('option', { value }, label)));
$('sort').addEventListener('change', () => {
  filters.sort = $('sort').value;
  update();
});
$('reset').addEventListener('click', () => {
  filters = { ...emptyFilters(), sort: filters.sort };
  update();
});
$('open-filters').addEventListener('click', () => document.body.classList.add('filters-open'));
$('close-filters').addEventListener('click', () => document.body.classList.remove('filters-open'));
window.addEventListener('hashchange', () => {
  filters = fromParams(location.hash.slice(1));
  if (user) update();
});

// ---------- administration ----------

document.querySelectorAll('[data-close]').forEach((b) => b.addEventListener('click', () => b.closest('dialog').close()));

$('open-admin').addEventListener('click', async () => {
  message($('users-message'), '');
  message($('import-message'), '');
  $('admin').showModal();
  await loadUsers().catch((e) => message($('users-message'), e.message, true));
});

async function loadUsers() {
  const { users } = await api('GET', '/api/users');
  $('users').replaceChildren(...users.map(userRow));
}

function userRow(u) {
  const act = async (action, done) => {
    try {
      await action();
      message($('users-message'), done);
    } catch (e) {
      message($('users-message'), e.message, true);
    }
    if (user) await loadUsers().catch(() => {});
  };
  const self = u.id === user.id;
  const role = h(
    'select',
    {
      disabled: self, 'aria-label': `Role of ${u.username}`,
      onchange: () => act(() => api('PATCH', `/api/users/${u.id}`, { role: role.value }), `${u.username} is now ${role.value === 'admin' ? 'an administrator' : 'a user'}.`),
    },
    h('option', { value: 'user' }, 'User'),
    h('option', { value: 'admin' }, 'Administrator'),
  );
  role.value = u.role;
  const resetPassword = () => {
    const password = prompt(`New password for ${u.username} (at least 8 characters):`);
    if (password !== null) act(() => api('PATCH', `/api/users/${u.id}`, { password }), `Password of ${u.username} changed.`);
  };
  const remove = () => {
    if (confirm(`Delete the account ${u.username}?`)) act(() => api('DELETE', `/api/users/${u.id}`), `${u.username} deleted.`);
  };
  return h(
    'tr',
    {},
    h('td', {}, u.username, self ? ' (you)' : ''),
    h('td', {}, role),
    h('td', {}, new Date(u.createdAt).toLocaleDateString()),
    h('td', { className: 'actions' }, ...(self ? [] : [
      h('button', { type: 'button', onclick: resetPassword }, 'Reset password'),
      h('button', { type: 'button', className: 'danger', onclick: remove }, 'Delete'),
    ])),
  );
}

onSubmit($('create-user'), $('users-message'), async (data) => {
  await api('POST', '/api/users', Object.fromEntries(data));
  message($('users-message'), `Account ${data.get('username')} created.`);
  $('create-user').reset();
  await loadUsers();
});

onSubmit($('import'), $('import-message'), async (data) => {
  const { count } = await api('PUT', '/api/companies', await data.get('file').text());
  $('import').reset();
  await loadCompanies();
  message($('import-message'), `Done. ${count} companies loaded.`);
});

$('open-password').addEventListener('click', () => {
  $('password-form').reset();
  message($('password-form').querySelector('.message'), '');
  $('password').showModal();
});
onSubmit($('password-form'), $('password-form').querySelector('.message'), async (data) => {
  if (data.get('password') !== data.get('repeat')) throw new Error('The new passwords do not match.');
  await api('POST', '/api/password', { current: data.get('current'), password: data.get('password') });
  $('password-form').reset();
  message($('password-form').querySelector('.message'), 'Password changed.');
});

// ---------- start ----------

try {
  const state = await api('GET', '/api/state');
  user = state.user;
  if (user) await showDirectory();
  else showGate(state.setupNeeded);
} catch (e) {
  showGate(false);
  message($('gate-form').querySelector('.error'), e.message, true);
}
