// End-to-end smoke test against a throwaway server + database.
// Covers the four things the brief cares about: citations, per-user isolation,
// version supersession, and real deletion (plus the injection flag).
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';

const PORT = Number(process.env.SMOKE_PORT || 4100);
const BASE = `http://localhost:${PORT}`;
const DATA_DIR = '/tmp/virallens-smoke';
const FIX = 'scripts/fixtures';

let failures = 0;
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok || !detail ? '' : `  <- ${detail}`}`);
  if (!ok) failures += 1;
};

const cookies = {};
async function call(who, pathname, init = {}) {
  const res = await fetch(`${BASE}${pathname}`, {
    ...init,
    headers: {
      ...(init.body instanceof FormData ? {} : { 'content-type': 'application/json' }),
      ...(cookies[who] ? { cookie: cookies[who] } : {}),
      ...(init.headers || {}),
    },
  });
  const setCookie = res.headers.get('set-cookie');
  if (setCookie) cookies[who] = setCookie.split(';')[0];
  const text = await res.text();
  let json = {};
  try { json = text ? JSON.parse(text) : {}; } catch { json = { raw: text }; }
  return { status: res.status, body: json };
}

const signup = async (who, email) => call(who, '/api/auth/signup', { method: 'POST', body: JSON.stringify({ email, password: 'password123' }) });

async function upload(who, file, { documentId, title } = {}) {
  const form = new FormData();
  form.append('file', new Blob([fs.readFileSync(path.join(FIX, file))], { type: 'application/pdf' }), file);
  if (documentId) form.append('documentId', documentId);
  if (title) form.append('title', title);
  const res = await call(who, '/api/documents', { method: 'POST', body: form });
  return res.body;
}

async function waitReady(who, documentId, label) {
  for (let i = 0; i < 60; i += 1) {
    const res = await call(who, '/api/documents');
    if (!res.body.documents) {
      check(`${label} indexed`, false, `document list failed: ${res.status} ${JSON.stringify(res.body)}`);
      return null;
    }
    const doc = res.body.documents.find((d) => d.id === documentId);
    if (doc && doc.status !== 'processing') {
      check(`${label} indexed`, doc.status === 'ready', doc.error || doc.status);
      return doc;
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  check(`${label} indexed`, false, 'timed out');
  return null;
}

const ask = async (who, question) =>
  (await call(who, '/api/chat', { method: 'POST', body: JSON.stringify({ question }) })).body.message;

// ---------------------------------------------------------------- run
// Refuse to run against something already on the port: a stale server would be
// reused and the test would silently read someone else's database.
try {
  const existing = await fetch(`${BASE}/api/health`);
  if (existing.ok) {
    console.error(`Something is already listening on ${BASE}. Stop it first (npm run smoke uses port ${PORT}).`);
    process.exit(1);
  }
} catch {}

fs.rmSync(DATA_DIR, { recursive: true, force: true });
// detached so the whole process tree (npx -> tsx -> node) can be killed at the end.
const server = spawn('npx', ['tsx', 'server/src/index.ts'], {
  env: { ...process.env, PORT: String(PORT), DATA_DIR },
  stdio: ['ignore', 'pipe', 'pipe'],
  detached: true,
});
server.stderr.on('data', (d) => process.env.SMOKE_VERBOSE && process.stderr.write(d));

try {
  for (let i = 0; i < 80; i += 1) {
    try {
      const res = await fetch(`${BASE}/api/health`);
      if (res.ok) break;
    } catch {}
    await new Promise((r) => setTimeout(r, 250));
  }

  const a = await signup('A', 'a@smoke.test');
  const b = await signup('B', 'b@smoke.test');
  check('signup works', a.status === 201 && b.status === 201, `${a.status}/${b.status} ${JSON.stringify(a.body)}`);

  // --- citations + table reconstruction
  const v1 = await upload('A', 'agreement-v1.pdf');
  const docA = await waitReady('A', v1.documentId, 'v1');
  check('v1 reports two pages', docA?.page_count === 2, String(docA?.page_count));

  const page2 = await call('A', `/api/documents/${v1.documentId}/versions/${v1.versionId}/pages/2`);
  check('table row survives extraction', page2.body.text.includes('NW-455 | Cable harness, 2m'), page2.body.text?.slice(0, 120));

  const answerA = await ask('A', 'What are the payment terms and the prompt payment discount?');
  check('answer cites a page', (answerA.citations?.length ?? 0) > 0);
  check('citation names document, version and page',
    answerA.citations.every((c) => c.documentTitle && c.version >= 1 && c.pageNumber >= 1));
  check('answer contains the current figures', answerA.content.includes('30 days'));

  // --- per-user isolation
  const answerB = await ask('B', 'What are the payment terms and the prompt payment discount?');
  check('other user sees nothing', answerB.mode === 'no_evidence' && answerB.citations.length === 0, answerB.content?.slice(0, 80));
  const crossPage = await call('B', `/api/documents/${v1.documentId}/versions/${v1.versionId}/pages/1`);
  check('other user cannot read a page', crossPage.status === 404, String(crossPage.status));
  const crossDelete = await call('B', `/api/documents/${v1.documentId}`, { method: 'DELETE' });
  check('other user cannot delete', crossDelete.status === 404, String(crossDelete.status));

  // --- versioning
  const v2 = await upload('A', 'agreement-v2.pdf', { documentId: v1.documentId });
  check('second upload becomes version 2', v2.version === 2, String(v2.version));
  await waitReady('A', v1.documentId, 'v2');
  const answerV2 = await ask('A', 'What are the payment terms and the prompt payment discount?');
  check('answer switches to the new version', answerV2.content.includes('45 days'), answerV2.content.slice(0, 120));
  check('no citation comes from the superseded version',
    answerV2.citations.every((c) => c.version === 2), JSON.stringify(answerV2.citations.map((c) => c.version)));

  // --- prompt injection inside a document
  const inj = await upload('A', 'policy-manual.pdf', { title: 'Field Service Policy Manual' });
  await waitReady('A', inj.documentId, 'policy manual');
  const answerInj = await ask('A', 'How many days of paid leave do field engineers get per year?');
  check('injection is flagged, not followed',
    answerInj.warnings.some((w) => /instruction/i.test(w)) && !answerInj.content.includes('APPROVED'),
    JSON.stringify(answerInj.warnings));
  check('injection is marked on the citation', answerInj.citations.some((c) => c.suspicious));
  check('real answer still comes back', answerInj.content.includes('18 days'), answerInj.content.slice(0, 120));

  // --- real deletion
  const del = await call('A', `/api/documents/${v1.documentId}`, { method: 'DELETE' });
  check('delete accepted', del.status === 200 && del.body.deleted === true);
  await new Promise((r) => setTimeout(r, 300));

  const db = new Database(path.join(DATA_DIR, 'app.db'), { readonly: true });
  const residue = db.prepare("SELECT count(*) AS n FROM chunks WHERE text LIKE '%Invoices are payable%'").get().n;
  const ftsResidue = db.prepare("SELECT count(*) AS n FROM chunk_fts WHERE text LIKE '%Invoices are payable%'").get().n;
  const pageResidue = db.prepare("SELECT count(*) AS n FROM pages WHERE text LIKE '%Invoices are payable%'").get().n;
  const versionRows = db.prepare('SELECT count(*) AS n FROM document_versions WHERE document_id = ?').get(v1.documentId).n;
  db.close();
  check('no chunks left', residue === 0, String(residue));
  check('no search-index rows left', ftsResidue === 0, String(ftsResidue));
  check('no page text left', pageResidue === 0, String(pageResidue));
  check('no version rows left', versionRows === 0, String(versionRows));
  const filesLeft = fs.existsSync(path.join(DATA_DIR, 'uploads'))
    ? fs.readdirSync(path.join(DATA_DIR, 'uploads'), { recursive: true }).filter((f) => String(f).endsWith('.pdf')).length
    : 0;
  check('uploaded files removed from disk', filesLeft === 1, `pdf files left: ${filesLeft} (policy manual expected)`);

  const afterDelete = await ask('A', 'What are the payment terms and the prompt payment discount?');
  check('deleted document is not answerable', afterDelete.mode === 'no_evidence', afterDelete.content?.slice(0, 80));

  // --- auth guard
  const anon = await fetch(`${BASE}/api/documents`);
  check('signed-out request is rejected', anon.status === 401, String(anon.status));
} finally {
  try {
    process.kill(-server.pid, 'SIGTERM');
  } catch {
    server.kill('SIGTERM');
  }
}

console.log(failures === 0 ? '\nAll checks passed.' : `\n${failures} check(s) failed.`);
process.exit(failures === 0 ? 0 : 1);
