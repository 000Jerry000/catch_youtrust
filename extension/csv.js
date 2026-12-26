export const COLUMNS = [
  ['name', 'Company Name'],
  ['title', 'Title'],
  ['website', 'Website Link'],
  ['address', 'Address'],
  ['followers', 'Number of Followers'],
  ['representative', "Representative's Name"],
  ['employees', 'Number of Employees'],
  ['established', 'Date of Establishment'],
  ['x', 'X (Twitter)'],
  ['facebook', 'Facebook'],
  ['note', 'note'],
  ['otherSocial', 'Other Social Links'],
  ['logo', 'Logo Image'],
  ['url', 'YOUTRUST Page'],
];

function cell(value) {
  let s = String(value ?? '');
  // Page text starting with = + - @ would be run as a formula by Excel, so make it plain text.
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function toCsv(rows) {
  const lines = [COLUMNS.map(([, label]) => cell(label)), ...rows.map((r) => COLUMNS.map(([key]) => cell(r[key])))];
  // The BOM makes Excel read the file as UTF-8, otherwise Japanese text is garbled.
  return '\uFEFF' + lines.map((l) => l.join(',')).join('\r\n') + '\r\n';
}

export function downloadCsv(rows, prefix) {
  const d = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  const stamp = `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}_${pad(d.getHours())}${pad(d.getMinutes())}`;
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([toCsv(rows)], { type: 'text/csv;charset=utf-8' }));
  a.download = `${prefix}_${stamp}.csv`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 60_000);
}
