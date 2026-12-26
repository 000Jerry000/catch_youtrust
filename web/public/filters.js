// Filter logic, free of any page code so it can be tested on its own.

export const HAS_FIELDS = [
  ['website', 'Website'],
  ['x', 'X'],
  ['facebook', 'Facebook'],
  ['note', 'note'],
  ['address', 'Address'],
  ['representative', 'Representative'],
  ['employees', 'Employee count'],
  ['established', 'Founding date'],
];

export const RANGES = {
  employees: { label: 'Employees', presets: [['1–10', 1, 10], ['11–50', 11, 50], ['51–100', 51, 100], ['101–300', 101, 300], ['301–1,000', 301, 1000], ['1,001+', 1001, null]] },
  year: { label: 'Founded (year)', presets: [['Before 2000', null, 1999], ['2000–09', 2000, 2009], ['2010–14', 2010, 2014], ['2015–19', 2015, 2019], ['2020+', 2020, null]] },
  followers: { label: 'Followers', presets: [['0–49', 0, 49], ['50–99', 50, 99], ['100–299', 100, 299], ['300–999', 300, 999], ['1,000+', 1000, null]] },
};

export const SORTS = {
  default: ['YOUTRUST order', null],
  followers: ['Most followers', (a, b) => compare(b.followers, a.followers)],
  employeesDesc: ['Most employees', (a, b) => compare(b.employees, a.employees)],
  employeesAsc: ['Fewest employees', (a, b) => compare(a.employees, b.employees), 'employees'],
  newest: ['Newest founded', (a, b) => compare(b.established, a.established)],
  oldest: ['Oldest founded', (a, b) => compare(a.established, b.established), 'established'],
  name: ['Name', (a, b) => a.name.localeCompare(b.name, 'ja')],
};
const compare = (a, b) => (a === b ? 0 : a > b ? 1 : -1);

export const emptyFilters = () => ({
  q: '',
  prefecture: [],
  ward: [],
  type: [],
  has: {}, // field -> 'yes' | 'no'
  employees: [null, null],
  year: [null, null],
  followers: [null, null],
  sort: 'default',
});

export const normalize = (s) => s.normalize('NFKC').toLowerCase();

/** Adds the fields the filters work on. */
export function prepare(company) {
  return {
    ...company,
    year: company.established ? Number(company.established.slice(0, 4)) : null,
    search: normalize([company.name, company.title, company.representative, company.address, company.website].join('\n')),
  };
}

const isPresent = (value) => value !== '' && value !== null;

function inRange(value, [min, max]) {
  if (min === null && max === null) return true;
  return value !== null && (min === null || value >= min) && (max === null || value <= max);
}

// Prefectures and Tokyo wards add up: "大阪府 + 渋谷区" means companies in either place.
// Choosing wards narrows Tokyo down to those wards.
function inArea(c, { prefecture, ward }) {
  if (!prefecture.length && !ward.length) return true;
  if (c.prefecture === '東京都' && ward.length) return ward.includes(c.ward);
  return prefecture.includes(c.prefecture);
}

/** One check per filter group. */
const CHECKS = {
  q: (c, f) => normalize(f.q).split(/\s+/).every((term) => c.search.includes(term)),
  area: inArea,
  type: (c, f) => !f.type.length || f.type.includes(c.type),
  has: (c, f) => Object.entries(f.has).every(([field, want]) => isPresent(c[field]) === (want === 'yes')),
  employees: (c, f) => inRange(c.employees, f.employees),
  year: (c, f) => inRange(c.year, f.year),
  followers: (c, f) => inRange(c.followers, f.followers),
};

function filterExcept(companies, filters, skipped) {
  const checks = Object.entries(CHECKS).filter(([group]) => group !== skipped).map(([, check]) => check);
  return companies.filter((c) => checks.every((check) => check(c, filters)));
}

export function applyFilters(companies, filters) {
  const result = filterExcept(companies, filters, null);
  const [, order, needs] = SORTS[filters.sort] ?? SORTS.default;
  if (!order) return result;
  if (!needs) return result.sort(order);
  // Smallest first: companies without the value still go last.
  return [...result.filter((c) => isPresent(c[needs])).sort(order), ...result.filter((c) => !isPresent(c[needs]))];
}

/** How many companies each option would give, with all other filter groups applied. */
export function countOptions(companies, filters, group, key) {
  const counts = new Map();
  for (const c of filterExcept(companies, filters, group)) counts.set(c[key], (counts.get(c[key]) ?? 0) + 1);
  return counts;
}

// ---------- filters <-> address bar, so a filtered view can be bookmarked ----------

export function toParams(f) {
  const p = new URLSearchParams();
  if (f.q.trim()) p.set('q', f.q.trim());
  for (const key of ['prefecture', 'ward', 'type']) for (const v of f[key]) p.append(key, v);
  for (const [field, want] of Object.entries(f.has)) p.append(want === 'yes' ? 'has' : 'hasnt', field);
  for (const key of Object.keys(RANGES)) if (f[key].some((v) => v !== null)) p.set(key, f[key].map((v) => v ?? '').join('-'));
  if (f.sort !== 'default') p.set('sort', f.sort);
  return p.toString();
}

export function fromParams(text) {
  const p = new URLSearchParams(text);
  const f = emptyFilters();
  f.q = p.get('q') ?? '';
  for (const key of ['prefecture', 'ward', 'type']) f[key] = p.getAll(key);
  const known = new Set(HAS_FIELDS.map(([field]) => field));
  for (const [param, want] of [['has', 'yes'], ['hasnt', 'no']]) for (const field of p.getAll(param)) if (known.has(field)) f.has[field] = want;
  for (const key of Object.keys(RANGES)) {
    const m = (p.get(key) ?? '').match(/^(\d*)-(\d*)$/);
    if (m) f[key] = [m[1], m[2]].map((v) => (v === '' ? null : Number(v)));
  }
  if (Object.hasOwn(SORTS, p.get('sort') ?? '')) f.sort = p.get('sort');
  return f;
}
