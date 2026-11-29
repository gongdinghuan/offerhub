import test from 'node:test';
import assert from 'node:assert/strict';
import { listJobs, isEnded } from '../public/discovery.js';

const corporate = { id:'a', type:'enterprise', title:'数据分析师', company:'样本单位', city:'杭州', district:'西湖区', category:'数据', education:'本科', experience:'1-3年', salaryMin:12000, salaryMax:18000, tags:['商业分析'], sources:[{status:'closed'},{status:'open'}], updatedAt:'2026-01-01' };
const publicJob = { id:'b', type:'public', title:'专技人员', company:'事业单位', city:'长沙', education:'硕士', publicInfo:{major:'统计学',audience:'应届生'}, deadline:'2099-01-02', sources:[{status:'unknown'}], updatedAt:'2026-01-02' };

test('同岗单个渠道关闭仍可检索，未知状态独立处理', () => {
  assert.equal(isEnded(corporate), false);
  assert.equal(isEnded(publicJob), false);
  assert.equal(isEnded({...corporate,sources:[{status:'closed'}]}), true);
});
test('搜索与筛选组合，公招可通过专业查询', () => {
  assert.deepEqual(listJobs([corporate,publicJob],{q:'统计学',type:'public',education:'硕士'}).map(j=>j.id),['b']);
  assert.equal(listJobs([corporate,publicJob],{city:'杭州',q:'商业分析'}).length,1);
  assert.equal(listJobs([corporate,publicJob],{city:'北京'}).length,0);
});
test('截止时间和复查时间独立，不把过期公告排在招机会内', () => {
  const expired = {...publicJob,deadline:'2020-06-01'};
  assert.equal(listJobs([expired],{}).length,0);
  assert.equal(listJobs([expired],{ended:true}).length,1);
  assert.equal(listJobs([corporate,publicJob],{sort:'deadline'})[0].id,'b');
});
test('默认排序先看标题和单位命中，其次最近更新；每个词都要出现', () => {
  const titled = { id:'t', type:'enterprise', title:'数据分析师', company:'甲公司', city:'上海', updatedAt:'2026-01-01', sources:[{status:'open'}] };
  const described = { id:'d', type:'enterprise', title:'运营专员', company:'乙公司', city:'上海', updatedAt:'2026-02-01', duties:['负责数据分析师提供的报表'], sources:[{status:'open'}] };
  const tagged = { id:'g', type:'enterprise', title:'产品经理', company:'丙公司', city:'上海', tags:['数据分析'], updatedAt:'2026-03-01', sources:[{status:'open'}] };
  const pool=[described,tagged,titled];
  assert.deepEqual(listJobs(pool,{q:'数据分析'}).map(j=>j.id),['t','g','d'],'标题命中优先于标签和描述');
  assert.deepEqual(listJobs(pool,{q:'数据分析',sort:'updated'}).map(j=>j.id),['g','d','t'],'显式排序时只看更新时间');
  assert.deepEqual(listJobs(pool,{}).map(j=>j.id),['g','d','t'],'无关键词时按更新时间');
  assert.deepEqual(listJobs(pool,{q:'数据分析 上海'}).map(j=>j.id),['t','g','d']);
  assert.deepEqual(listJobs(pool,{q:'数据分析 北京'}),[],'任一词缺失即排除');
});
