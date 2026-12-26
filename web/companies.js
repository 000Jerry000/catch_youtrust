// Reads the CSV exported by the Chrome extension and turns it into company records.

const WARDS =
  '千代田区|中央区|港区|新宿区|文京区|台東区|墨田区|江東区|品川区|目黒区|大田区|世田谷区|渋谷区|中野区|杉並区|豊島区|北区|荒川区|板橋区|練馬区|足立区|葛飾区|江戸川区';
const PREFECTURE = /^[\s〒\d\-－]*(北海道|東京都|京都府|大阪府|神奈川県|和歌山県|鹿児島県|\p{Script=Han}{2}県)/u;
const TOKYO_WARD = new RegExp(`^(?:東京都\\s*)*(${WARDS})`); // some addresses repeat 東京都
const COMPANY_TYPES = [
  '株式会社', '合同会社', '有限会社', '一般社団法人', '一般財団法人', '公益社団法人', '公益財団法人',
  '社会福祉法人', '医療法人', '学校法人', '特定非営利活動法人', 'NPO法人',
];

/** Splits CSV text into rows of cells (RFC 4180: quotes, doubled quotes, line breaks in cells). */
export function parseCsv(text) {
  const rows = [];
  let row = [];
  let cell = '';
  let quoted = false;
  const s = text.replace(/^\uFEFF/, '');
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (quoted) {
      if (c !== '"') cell += c;
      else if (s[i + 1] === '"') cell += s[++i];
      else quoted = false;
    } else if (c === '"' && cell === '') quoted = true;
    else if (c === ',') {
      row.push(cell);
      cell = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && s[i + 1] === '\n') i++;
      rows.push([...row, cell]);
      row = [];
      cell = '';
    } else cell += c;
  }
  if (quoted) throw new Error('The CSV file is incomplete: a quoted cell is never closed.');
  if (cell || row.length) rows.push([...row, cell]);
  return rows.filter((r) => r.some(Boolean));
}

// The exporter puts ' before text that Excel would run as a formula; undo that here.
const clean = (value) => (value ?? '').trim().replace(/^'(?=[=+\-@])/, '');
const number = (value) => (/^\d+$/.test(value) ? Number(value) : null);
// Links go into href/src attributes, so only accept web addresses.
const link = (value) => (/^https?:\/\//i.test(value) ? value : '');

function locate(address) {
  const ward = address.match(TOKYO_WARD)?.[1] ?? '';
  // Many addresses leave out the prefecture and start with a Tokyo ward.
  const prefecture = ward ? '東京都' : (address.match(PREFECTURE)?.[1] ?? '');
  return { prefecture, ward };
}

export function parseCompanies(csvText) {
  const [header, ...rows] = parseCsv(csvText);
  if (!header?.includes('Company Name')) throw new Error('This CSV has no "Company Name" column.');
  const companies = rows
    .map((cells) => {
      const get = (label) => clean(cells[header.indexOf(label)]);
      const name = get('Company Name');
      const address = get('Address');
      return {
        name,
        title: get('Title'),
        website: link(get('Website Link')),
        address,
        ...locate(address),
        type: COMPANY_TYPES.find((t) => name.includes(t)) ?? '',
        followers: number(get('Number of Followers')),
        representative: get("Representative's Name"),
        employees: number(get('Number of Employees')),
        established: /^\d{4}\/\d{2}\/\d{2}$/.test(get('Date of Establishment')) ? get('Date of Establishment') : '',
        x: link(get('X (Twitter)')),
        facebook: link(get('Facebook')),
        note: link(get('note')),
        logo: link(get('Logo Image')),
        page: link(get('YOUTRUST Page')),
      };
    })
    .filter((c) => c.name);
  if (!companies.length) throw new Error('This CSV contains no companies.');
  return companies;
}
