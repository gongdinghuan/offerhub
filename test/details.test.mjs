import test from 'node:test';
import assert from 'node:assert/strict';
import { groupJobReviews, sourceAction, reviewFacts } from '../public/details.js';

test('interview facts become short labels and tolerate partial or missing values', () => {
  assert.deepEqual(reviewFacts({ rounds: 2, takeHome: '约 2 小时', responseDays: 0 }), ['2 轮面试', '作业耗时 约 2 小时', '当天有反馈']);
  assert.deepEqual(reviewFacts({ rounds: 3, responseDays: 7 }), ['3 轮面试', '7 天后有反馈']);
  assert.deepEqual(reviewFacts({ type: '在职', takeHome: '' }), []);
  assert.deepEqual(reviewFacts({ rounds: '两轮', responseDays: -1 }), []);
});

test('only the same company, city and known job category count as relevant experience', () => {
  const job = { company: '青山科技杭州有限公司', city: '杭州', category: '数据分析' };
  const samples = [
    { ...job, id: 1 }, { ...job, id: 2, city: '深圳' },
    { ...job, id: 3, category: '' }, { ...job, id: 4, company: '青山科技集团' },
  ];
  const { same, other } = groupJobReviews(job, samples);
  assert.deepEqual(same.map(item => item.id), [1]);
  assert.deepEqual(other.map(item => item.id), [2, 3]);
  assert.deepEqual(groupJobReviews({ ...job, category: '' }, samples).same, []);
});

test('demo and closed postings never offer a live application, and unknown sources are labelled', () => {
  const source = { url: 'https://example.org/jobs/7', status: 'open' };
  assert.equal(sourceAction({ demo: true }, source).apply, false);
  assert.equal(sourceAction({ deadline: '2001-01-01' }, source).apply, false);
  assert.equal(sourceAction({}, { ...source, status: 'closed' }).apply, false);
  assert.equal(sourceAction({}, { ...source, status: 'unknown' }).label, '查看来源并核实');
  assert.equal(sourceAction({}, { ...source, url: 'javascript:alert(1)' }).url, '');
  assert.equal(sourceAction({}, source).apply, true);
});
