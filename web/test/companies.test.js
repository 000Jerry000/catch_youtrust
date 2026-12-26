import assert from 'node:assert/strict';
import test from 'node:test';
import { parseCompanies, parseCsv } from '../companies.js';

const HEADER = "Company Name,Title,Website Link,Address,Number of Followers,Representative's Name,Number of Employees,Date of Establishment,X (Twitter),YOUTRUST Page";
const one = (line) => parseCompanies(`\uFEFF${HEADER}\r\n${line}\r\n`)[0];

test('CSV: quotes, commas and line breaks inside cells', () => {
  assert.deepEqual(parseCsv('a,"b ""x"", y"\r\n"1\n2",\n'), [['a', 'b "x", y'], ['1\n2', '']]);
  assert.throws(() => parseCsv('a,"b'), /never closed/);
});

test('missing values become empty or null, not 0', () => {
  const c = one('株式会社A,,,,0,,,,,');
  assert.equal(c.followers, 0);
  assert.equal(c.employees, null);
  assert.equal(c.established, '');
  assert.equal(c.type, '株式会社');
});

test('location: full address, ward without prefecture, unclear', () => {
  const at = (address) => { const { prefecture, ward } = one(`A,,,${address},1,,,,,`); return [prefecture, ward]; };
  assert.deepEqual(at('東京都新宿区西新宿3-7-30'), ['東京都', '新宿区']);
  assert.deepEqual(at('千代田区麹町2丁目'), ['東京都', '千代田区']);
  assert.deepEqual(at('東京都東京都中央区築地1-13-1'), ['東京都', '中央区']);
  assert.deepEqual(at('東京都三鷹市井の頭'), ['東京都', '']);
  assert.deepEqual(at('大阪府大阪市中央区1'), ['大阪府', '']);
  assert.deepEqual(at('神奈川県横浜市'), ['神奈川県', '']);
  assert.deepEqual(at('恵比寿4-20-3'), ['', '']);
});

test('only web links are accepted, and the Excel apostrophe is removed', () => {
  const c = one("A,'-世界,javascript:alert(1),,1,,,, https://x.com/a,");
  assert.equal(c.website, '');
  assert.equal(c.x, 'https://x.com/a');
  assert.equal(c.title, '-世界');
});

test('files that are not company exports are refused', () => {
  assert.throws(() => parseCompanies('a,b\n1,2'), /Company Name/);
  assert.throws(() => parseCompanies(HEADER), /no companies/);
  assert.throws(() => parseCompanies(''), /Company Name/);
});
