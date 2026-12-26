import assert from 'node:assert/strict';
import test from 'node:test';
import { applyFilters, countOptions, emptyFilters, fromParams, prepare, toParams } from '../public/filters.js';

const make = (name, o = {}) =>
  prepare({ name, title: '', website: '', address: '', prefecture: '', ward: '', type: '株式会社', followers: 0, representative: '', employees: null, established: '', x: '', facebook: '', note: '', ...o });
const all = [
  make('Shibuya', { prefecture: '東京都', ward: '渋谷区', employees: 10, established: '2015/04/01', x: 'https://x.com/s', followers: 5 }),
  make('Minato', { prefecture: '東京都', ward: '港区', employees: 200, established: '1999/01/01', followers: 50 }),
  make('Osaka', { prefecture: '大阪府', employees: 50, title: 'ＡＩ カメラ', followers: 500 }),
  make('Unknown', { type: '' }),
];
const names = (change) => applyFilters(all, { ...emptyFilters(), ...change }).map((c) => c.name);

test('no filters returns everything in file order', () => assert.deepEqual(names({}), all.map((c) => c.name)));

test('search needs every word and ignores case and character width', () => {
  assert.deepEqual(names({ q: 'ai ｶﾒﾗ' }), ['Osaka']);
  assert.deepEqual(names({ q: 'ai shibuya' }), []);
});

test('areas add up; wards narrow Tokyo', () => {
  assert.deepEqual(names({ prefecture: ['東京都'] }), ['Shibuya', 'Minato']);
  assert.deepEqual(names({ ward: ['渋谷区'] }), ['Shibuya']);
  assert.deepEqual(names({ prefecture: ['東京都', '大阪府'], ward: ['港区'] }), ['Minato', 'Osaka']);
  assert.deepEqual(names({ prefecture: [''] }), ['Unknown']);
});

test('ranges include both ends and leave out unknown values', () => {
  assert.deepEqual(names({ employees: [10, 50] }), ['Shibuya', 'Osaka']);
  assert.deepEqual(names({ employees: [null, 50] }), ['Shibuya', 'Osaka']);
  assert.deepEqual(names({ year: [2000, null] }), ['Shibuya']);
  assert.deepEqual(names({ followers: [0, 0] }), ['Unknown']);
});

test('information available: yes, no, and combined', () => {
  assert.deepEqual(names({ has: { x: 'yes' } }), ['Shibuya']);
  assert.deepEqual(names({ has: { x: 'no', employees: 'yes' } }), ['Minato', 'Osaka']);
});

test('sorting puts unknown values last in both directions', () => {
  assert.deepEqual(names({ sort: 'employeesAsc' }), ['Shibuya', 'Osaka', 'Minato', 'Unknown']);
  assert.deepEqual(names({ sort: 'employeesDesc' }), ['Minato', 'Osaka', 'Shibuya', 'Unknown']);
  assert.deepEqual(names({ sort: 'oldest' }).slice(0, 2), ['Minato', 'Shibuya']);
  assert.deepEqual(names({ sort: 'newest' }).slice(0, 2), ['Shibuya', 'Minato']);
});

test('option counts ignore their own group but respect the others', () => {
  const f = { ...emptyFilters(), prefecture: ['大阪府'], employees: [1, 100] };
  assert.deepEqual(Object.fromEntries(countOptions(all, f, 'area', 'prefecture')), { 東京都: 1, 大阪府: 1 });
});

test('filters survive the round trip through the address bar', () => {
  const f = { ...emptyFilters(), q: 'a&b 日本', prefecture: ['東京都', ''], ward: ['港区'], has: { x: 'yes', note: 'no' }, employees: [null, 50], year: [2000, 2010], sort: 'newest' };
  assert.deepEqual(fromParams(toParams(f)), f);
  assert.equal(toParams(emptyFilters()), '');
  assert.deepEqual(fromParams('sort=constructor&employees=x&has=__proto__'), emptyFilters());
});
