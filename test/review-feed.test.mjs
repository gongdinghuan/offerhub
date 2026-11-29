import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { initCatalog, getCatalog, moderate } from '../lib/catalog.mjs';
import { importPartnerReviews } from '../lib/import-reviews.mjs';

const review = {
  externalId: 'sample-1', sourceUrl: 'https://partner.example/reviews/sample-1',
  jobId: 'analyst', company: '云栖数科', city: '杭州', category: '数据分析',
  body: '这是用于验证采集功能的测试评价。', type: '面试', date: '2024-02-29',
};

function snapshot(reviews = [review], sourceId = 'test-partner') {
  return { sourceId, sourceName: '测试合作方', reviews };
}

function testDb(t) {
  const db = new DatabaseSync(':memory:');
  initCatalog(db);
  t.after(() => db.close());
  return db;
}

test('partner attribution is published only after review; retries keep moderation decisions', t => {
  const db = testDb(t);
  const payload = snapshot([{ ...review, rounds: 2, responseDays: 0 }]);
  assert.deepEqual(importPartnerReviews(db, payload), { added: 1, updated: 0, unchanged: 0, pending: 1 });
  const { id } = db.prepare("SELECT id FROM reviews WHERE status='pending'").get();
  assert.notEqual(id, review.externalId);
  assert.ok(!getCatalog(db).reviews.some(r => r.id === id));
  moderate(db, id, 'published');
  assert.deepEqual(importPartnerReviews(db, payload), { added: 0, updated: 0, unchanged: 1, pending: 0 });
  const result = getCatalog(db).reviews.find(r => r.id === id);
  assert.deepEqual([result.sourceUrl, result.source, result.date, result.rounds, result.responseDays, result.demo],
    [review.sourceUrl, payload.sourceName, review.date, 2, 0, true]);

  const correction = snapshot([{ ...review, body: '更正后的测试体验，须重新审核。' }]);
  assert.equal(importPartnerReviews(db, correction).updated, 1);
  assert.ok(!getCatalog(db).reviews.some(r => r.id === id));
  moderate(db, id, 'rejected');
  assert.equal(importPartnerReviews(db, correction).unchanged, 1);
  assert.equal(db.prepare('SELECT status FROM reviews WHERE id=?').get(id).status, 'rejected');
  assert.equal(importPartnerReviews(db, snapshot([review], 'another-partner')).added, 1);
});

test('scope and calendar validation roll back the entire rejected batch', t => {
  const db = testDb(t);
  const total = () => db.prepare('SELECT count(*) AS n FROM reviews').get().n;
  const before = total();
  for (const invalid of [
    { city: '深圳' }, { company: '别的单位' }, { category: '运营' },
    { date: '2025-02-29' }, { date: '2025-00' }, { date: '2099-04-02' },
    { sourceUrl: 'javascript:void(0)' }, { sourceUrl: 'https://user@partner.example' },
    { type: '转载' }, { jobId: 'missing' }, { rounds: -1 },
  ]) {
    assert.throws(() => importPartnerReviews(db, snapshot([review, { ...review, externalId: 'two', ...invalid }])),
      /第 2 条/);
    assert.equal(total(), before);
  }
  assert.throws(() => importPartnerReviews(db, snapshot([review, { ...review, body: '同批次相同编号内容冲突' }])), /重复|冲突/);
  assert.equal(total(), before);
  assert.equal(importPartnerReviews(db, snapshot([{ ...review, date: '2024-12' }])).added, 1);
});

test('an external identifier cannot overwrite another source or a candidate submission', t => {
  const db = testDb(t);
  db.prepare("UPDATE reviews SET owner=123 WHERE id=?").run(review.externalId);
  const before = db.prepare('SELECT * FROM reviews WHERE id=?').get(review.externalId);
  importPartnerReviews(db, snapshot([review]));
  assert.deepEqual(db.prepare('SELECT * FROM reviews WHERE id=?').get(review.externalId), before);
  assert.deepEqual(importPartnerReviews(db, snapshot([])), { added: 0, updated: 0, unchanged: 0, pending: 0 });
  assert.equal(db.prepare("SELECT count(*) AS n FROM reviews WHERE status='pending'").get().n,1);
});
