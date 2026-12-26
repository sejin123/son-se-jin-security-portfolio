// Local runner for the exact compiled Worker. No database or cookies on disk.
import { DatabaseSync } from 'node:sqlite';
import { createServer } from 'node:http';
import { readdirSync, readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import worker from '../dist/server/index.js';

export function localD1(db) {
  function prepare(sql, values = []) {
    const stmt = db.prepare(sql);
    return {
      bind: (...args) => prepare(sql, args),
      async first(column) {
        const row = stmt.get(...values);
        return (column ? row?.[column] : row) ?? null;
      },
      execute() {
        let changes = 0;
        let results = [];
        if (stmt.columns().length) {
          results = stmt.all(...values);
          if (!/^\s*SELECT/i.test(sql)) changes = db.prepare('SELECT changes() n').get().n;
        } else {
          changes = stmt.run(...values).changes;
        }
        return {success:true, results, meta:{changes}};
      },
      async all() { return this.execute() },
      async run() { return this.execute() },
    };
  }
  return {prepare, async batch(statements) {
    db.exec('BEGIN IMMEDIATE');
    try {
      const results = statements.map(s=>s.execute());
      db.exec('COMMIT');
      return results;
    } catch(error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }};
}

export async function start(port = 0) {
  const db = new DatabaseSync(':memory:');
  const migrations = new URL('../dist/drizzle/', import.meta.url);
  for (const file of readdirSync(migrations).filter(f=>f.endsWith('.sql')).sort()) {
    db.exec(readFileSync(new URL(file,migrations),'utf8'));
  }
  const env = {DB:localD1(db)};
  const server = createServer(async (req, res) => {
    try {
      if (req.headers.host !== new URL(env.LOCAL_ORIGIN).host) { res.writeHead(400).end(); return }
      const data = [];
      for await (const chunk of req) data.push(chunk);
      const reqURL = new URL(req.url, env.LOCAL_ORIGIN);
      const response = await worker.fetch(new Request(reqURL, {
        method:req.method, headers:req.headers, body:data.length ? Buffer.concat(data) : undefined,
      }), env);
      response.headers.forEach((v,k)=>{ if (k!=='set-cookie') res.setHeader(k,v) });
      const cookies = response.headers.getSetCookie();
      if (cookies.length) res.setHeader('Set-Cookie',cookies);
      res.writeHead(response.status);
      res.end(Buffer.from(await response.arrayBuffer()));
    } catch {
      res.writeHead(500).end();
    }
  });
  await new Promise((resolve,reject)=>server.once('error',reject).listen(port,'127.0.0.1',resolve));
  env.LOCAL_ORIGIN = 'http://localhost:'+server.address().port;
  return {origin:env.LOCAL_ORIGIN, db, async close() {
    await new Promise(resolve=>server.close(resolve));
    db.close();
  }};
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const app = await start(Number(process.env.PORT || 4188));
  console.log(app.origin);
}

