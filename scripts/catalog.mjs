import { DatabaseSync } from 'node:sqlite';
import { mkdirSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { initCatalog, importCatalog, mergeCandidate, moderate } from '../lib/catalog.mjs';
import { initPersonal, setAdmin } from '../lib/personal.mjs';
import { boards, refresh } from '../lib/feeds.mjs';
import { importPartnerReviews } from '../lib/import-reviews.mjs';
import { importBoss } from '../lib/import-boss.mjs';
import { listPartitions, readHistory } from '../lib/history.mjs';

const path=process.env.OFFERHUB_DB||fileURLToPath(new URL('../runtime/offerhub.sqlite',import.meta.url));
if(path!==':memory:') mkdirSync(dirname(resolve(path)),{recursive:true});
const db=new DatabaseSync(path);
db.exec('PRAGMA foreign_keys=ON; PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000');
initPersonal(db);
initCatalog(db);
const [command,first,second,third]=process.argv.slice(2);
try {
  switch(command) {
    case 'import': {
      if(!first) throw new Error('请指定本地 JSON 文件');
      console.log(importCatalog(db,JSON.parse(readFileSync(first,'utf8').replace(/^\uFEFF/,''))));
      break;
    }
    case 'import-boss': {
      if(!first) throw new Error('请指定 boss-zp 快照 JSON 文件');
      console.log(importBoss(db,JSON.parse(readFileSync(first,'utf8').replace(/^\uFEFF/,''))));
      break;
    }
    case 'import-reviews': {
      if(!first) throw new Error('请指定合作来源的评价快照 JSON 文件');
      console.log(importPartnerReviews(db,JSON.parse(readFileSync(first,'utf8').replace(/^\uFEFF/,''))));
      break;
    }
    case 'admin': {
      // With a name only the account is listed; add on|off to grant or revoke the console.
      if(first && !second) {
        const account=db.prepare('SELECT name,is_admin FROM users WHERE name_key=?').get(first.normalize('NFKC').trim().toLowerCase());
        console.log(account?account.name+(account.is_admin?' 是管理员':' 不是管理员'):'没有该用户');
        if(!account) process.exitCode=1;
        break;
      }
      console.log(setAdmin(db,first||'',second==='on')?'已设为管理员':'已取消管理员'); break;
    }
    case 'sync': {
      for(const {board,error,...counts} of await refresh(db,first)) {
        if(error) { process.exitCode=1; console.error(board,error); }
        else console.log(board,counts);
      }
      break;
    }
    case 'partitions':
      console.table(listPartitions(db));
      break;
    case 'history':
      if (!first) throw new Error('请指定北京时间月份 YYYY-MM，可选来源和来源记录编号');
      console.log(JSON.stringify(readHistory(db,{month:first,feed:second,id:third,limit:100}), null, 2));
      break;
    case 'runs':
      console.table(db.prepare('SELECT feed,checked_at,result FROM catalog_runs ORDER BY id DESC LIMIT 50').all());
      break;
    case 'pending':
      console.table(db.prepare("SELECT id,job_id,json_extract(data,'$.type') AS type,json_extract(data,'$.body') AS body FROM reviews WHERE status='pending'").all());
      break;
    case 'review':
      moderate(db,first,second); console.log('审核结果已保存'); break;
    case 'duplicates':
      console.table(db.prepare('SELECT incoming,target FROM duplicate_candidates').all()); break;
    case 'match':
      mergeCandidate(db,first,second); console.log('已处理待核对岗位'); break;
    case 'reports':
      console.table(db.prepare('SELECT id,source_id,created_at,reason FROM source_reports WHERE resolved=0 ORDER BY id').all()); break;
    case 'resolve': {
      const result=db.prepare('UPDATE source_reports SET resolved=1 WHERE id=? AND resolved=0').run(Number(first));
      if(!result.changes) throw new Error('未找到该待处理反馈');
      console.log('已标记为处理完毕'); break;
    }
    default:
      console.log(`node scripts/catalog.mjs import <file.json>         导入经核对的岗位、评价或公招更正
node scripts/catalog.mjs import-boss <file.json>       导入 boss-zp 连接器采集的 BOSS 直聘职位快照
node scripts/catalog.mjs import-reviews <file.json>    导入合作来源的待审评价
node scripts/catalog.mjs admin <用户名> on|off          授予或撤销网页后台权限（不带 on|off 只查询）
node scripts/catalog.mjs sync [${boards().join('|')}]  刷新指定来源或全部自动来源
node scripts/catalog.mjs runs                        查看刷新记录
node scripts/catalog.mjs partitions                  列出已创建的月分片和观测数
node scripts/catalog.mjs history YYYY-MM [来源] [编号]  读取该月最近 100 条匹配观测
node scripts/catalog.mjs pending                     查看待审核投稿
node scripts/catalog.mjs review <id> published|rejected
node scripts/catalog.mjs duplicates                  查看同名同单位同城的疑似重复项
node scripts/catalog.mjs match <id> merge|separate
node scripts/catalog.mjs reports                     查看待核对的来源报错
node scripts/catalog.mjs resolve <id>`);
      if(command && command!=='help') process.exitCode=1;
  }
} catch(error) {console.error(error.message);process.exitCode=1;}
finally {db.close();}
