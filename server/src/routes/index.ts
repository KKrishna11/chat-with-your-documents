import { Router, type Request, type Response } from 'express';
import fs from 'node:fs/promises';
import path from 'node:path';
import multer from 'multer';
import { z } from 'zod';
import {
  clearSessionCookie,
  createSession,
  destroySession,
  hashPassword,
  requireUser,
  SESSION_COOKIE,
  setSessionCookie,
  verifyPassword,
} from '../auth.js';
import { db, newId, nowIso } from '../db.js';
import { env } from '../env.js';
import { ingestVersion, purgeVersionData } from '../ingest/pipeline.js';
import { providerInfo } from '../llm/provider.js';

export const router = Router();

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: env.ingest.maxUploadBytes, files: 1 },
});

const credentials = z.object({
  email: z.string().trim().toLowerCase().email().max(200),
  password: z.string().min(8).max(200),
});

type UserRow = { id: string; email: string; created_at: string };

/* ---------------------------------------------------------------- auth ---- */

router.post('/auth/signup', async (req: Request, res: Response) => {
  const parsed = credentials.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'invalid_credentials', detail: 'Email must be valid and password at least 8 characters.' });
    return;
  }
  const { email, password } = parsed.data;
  const existing = db.prepare('SELECT id FROM users WHERE email = ?').get(email);
  if (existing) {
    res.status(409).json({ error: 'email_taken' });
    return;
  }
  const id = newId();
  db.prepare('INSERT INTO users (id, email, password_hash, created_at) VALUES (?, ?, ?, ?)').run(
    id,
    email,
    await hashPassword(password),
    nowIso(),
  );
  const session = createSession(id);
  setSessionCookie(res, session.id, session.expiresAt);
  res.status(201).json({ user: { id, email } });
});

router.post('/auth/login', async (req: Request, res: Response) => {
  const parsed = credentials.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'invalid_credentials' });
    return;
  }
  const row = db
    .prepare('SELECT id, email, password_hash FROM users WHERE email = ?')
    .get(parsed.data.email) as (UserRow & { password_hash: string }) | undefined;
  if (!row || !(await verifyPassword(parsed.data.password, row.password_hash))) {
    res.status(401).json({ error: 'wrong_email_or_password' });
    return;
  }
  const session = createSession(row.id);
  setSessionCookie(res, session.id, session.expiresAt);
  res.json({ user: { id: row.id, email: row.email } });
});

router.post('/auth/logout', (req: Request, res: Response) => {
  const raw = (req.cookies as Record<string, string> | undefined)?.[SESSION_COOKIE];
  if (raw) destroySession(raw);
  clearSessionCookie(res);
  res.json({ ok: true });
});

router.get('/auth/me', requireUser, (req: Request, res: Response) => {
  res.json({ user: { id: req.user!.id, email: req.user!.email } });
});

router.get('/provider', requireUser, (_req: Request, res: Response) => {
  const info = providerInfo();
  res.json({
    provider: info.name,
    model: info.model,
    mode: info.chat ? 'model' : 'extractive',
    embeddings: info.embeddings,
    description: info.description,
  });
});

/* ----------------------------------------------------------- documents ---- */

const docListSql = `
  SELECT d.id, d.title, d.created_at, d.updated_at,
         v.id AS active_version_id, v.version, v.status, v.page_count, v.chunk_count,
         v.original_filename, v.byte_size, v.error, v.superseded_at,
         (SELECT COUNT(*) FROM document_versions dv WHERE dv.document_id = d.id) AS version_count
    FROM documents d
    LEFT JOIN document_versions v ON v.id = d.active_version_id
   WHERE d.user_id = ?
   ORDER BY d.updated_at DESC`;

router.get('/documents', requireUser, (req: Request, res: Response) => {
  const rows = db.prepare(docListSql).all(req.user!.id);
  res.json({ documents: rows });
});

const ownsDocument = (userId: string, documentId: string) =>
  db.prepare('SELECT id, title FROM documents WHERE id = ? AND user_id = ?').get(documentId, userId) as
    | { id: string; title: string }
    | undefined;

router.post('/documents', requireUser, upload.single('file'), async (req: Request, res: Response) => {
  const userId = req.user!.id;
  const file = req.file;
  if (!file) {
    res.status(400).json({ error: 'no_file', detail: 'Attach a PDF as multipart field "file".' });
    return;
  }
  if (file.buffer.subarray(0, 5).toString('latin1') !== '%PDF-') {
    res.status(415).json({ error: 'not_a_pdf', detail: 'Only PDFs are accepted.' });
    return;
  }

  const requestedDocId = typeof req.body?.documentId === 'string' ? req.body.documentId : '';
  const originalName = path.basename(file.originalname || 'document.pdf').slice(0, 200);
  const fallbackTitle = originalName.replace(/\.pdf$/i, '').replace(/[_-]+/g, ' ').trim() || 'Untitled document';

  let documentId: string;
  let version: number;
  let title: string;

  if (requestedDocId) {
    const owned = ownsDocument(userId, requestedDocId);
    if (!owned) {
      res.status(404).json({ error: 'document_not_found' });
      return;
    }
    documentId = owned.id;
    title = owned.title;
    const maxRow = db
      .prepare('SELECT COALESCE(MAX(version), 0) AS maxVersion FROM document_versions WHERE document_id = ?')
      .get(documentId) as { maxVersion: number };
    version = maxRow.maxVersion + 1;
  } else {
    documentId = newId();
    title = (typeof req.body?.title === 'string' && req.body.title.trim()) || fallbackTitle;
    version = 1;
    db.prepare('INSERT INTO documents (id, user_id, title, created_at, updated_at) VALUES (?, ?, ?, ?, ?)').run(
      documentId,
      userId,
      title.slice(0, 200),
      nowIso(),
      nowIso(),
    );
  }

  const versionId = newId();
  const dir = path.join(env.dataDir, 'uploads', userId);
  await fs.mkdir(dir, { recursive: true });
  const storedPath = path.join(dir, `${versionId}.pdf`);
  await fs.writeFile(storedPath, file.buffer);

  const commit = db.transaction(() => {
    if (version > 1) {
      db.prepare(
        'UPDATE document_versions SET superseded_at = ? WHERE document_id = ? AND superseded_at IS NULL',
      ).run(nowIso(), documentId);
    }
    db.prepare(
      `INSERT INTO document_versions
         (id, document_id, user_id, version, original_filename, mime_type, byte_size, stored_path, status, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'processing', ?)`,
    ).run(versionId, documentId, userId, version, originalName, file.mimetype || 'application/pdf', file.size, storedPath, nowIso());
    db.prepare('UPDATE documents SET active_version_id = ?, updated_at = ? WHERE id = ?').run(versionId, nowIso(), documentId);
  });
  commit();

  // Ingest in the background so a 200-page upload does not hold the request open;
  // the client polls the document list for status.
  void ingestVersion(versionId);

  res.status(202).json({ documentId, versionId, version, title, status: 'processing' });
});

router.get('/documents/:id/versions', requireUser, (req: Request, res: Response) => {
  const owned = ownsDocument(req.user!.id, req.params.id);
  if (!owned) {
    res.status(404).json({ error: 'document_not_found' });
    return;
  }
  const versions = db
    .prepare(
      `SELECT v.id, v.version, v.original_filename, v.byte_size, v.page_count, v.chunk_count,
              v.status, v.error, v.created_at, v.superseded_at,
              (v.id = d.active_version_id) AS is_active
         FROM document_versions v JOIN documents d ON d.id = v.document_id
        WHERE v.document_id = ? AND v.user_id = ?
        ORDER BY v.version DESC`,
    )
    .all(req.params.id, req.user!.id);
  res.json({ document: owned, versions });
});

router.get('/documents/:id/versions/:versionId/pages/:pageNumber', requireUser, (req: Request, res: Response) => {
  const owned = ownsDocument(req.user!.id, req.params.id);
  if (!owned) {
    res.status(404).json({ error: 'document_not_found' });
    return;
  }
  const page = db
    .prepare(
      `SELECT p.page_number, p.text
         FROM pages p JOIN document_versions v ON v.id = p.version_id
        WHERE v.id = ? AND v.document_id = ? AND v.user_id = ? AND p.page_number = ?`,
    )
    .get(req.params.versionId, req.params.id, req.user!.id, Number(req.params.pageNumber)) as
    | { page_number: number; text: string }
    | undefined;
  if (!page) {
    res.status(404).json({ error: 'page_not_found' });
    return;
  }
  res.json({ pageNumber: page.page_number, text: page.text, document: owned });
});

/** Real deletion: derived data first, then the rows, then the bytes on disk. */
router.delete('/documents/:id', requireUser, (req: Request, res: Response) => {
  const userId = req.user!.id;
  const owned = ownsDocument(userId, req.params.id);
  if (!owned) {
    res.status(404).json({ error: 'document_not_found' });
    return;
  }
  const versions = db
    .prepare('SELECT id FROM document_versions WHERE document_id = ? AND user_id = ?')
    .all(req.params.id, userId) as { id: string }[];

  purgeVersionData(versions.map((v) => v.id));
  const remove = db.transaction(() => {
    db.prepare('DELETE FROM document_versions WHERE document_id = ? AND user_id = ?').run(req.params.id, userId);
    db.prepare('DELETE FROM documents WHERE id = ? AND user_id = ?').run(req.params.id, userId);
  });
  remove();

  res.json({ deleted: true, documentId: req.params.id, versionsRemoved: versions.length });
});

/* ---------------------------------------------------------------- chat ---- */

const question = z.object({
  question: z.string().trim().min(2).max(2000),
  conversationId: z.string().uuid().optional(),
});

router.post('/chat', requireUser, async (req: Request, res: Response) => {
  const userId = req.user!.id;
  const parsed = question.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'invalid_question' });
    return;
  }
  const { question: asked, conversationId } = parsed.data;

  let conversation = conversationId
    ? (db
        .prepare('SELECT id, title FROM conversations WHERE id = ? AND user_id = ?')
        .get(conversationId, userId) as { id: string; title: string } | undefined)
    : undefined;

  if (!conversation) {
    const id = newId();
    db.prepare('INSERT INTO conversations (id, user_id, title, created_at) VALUES (?, ?, ?, ?)').run(
      id,
      userId,
      asked.slice(0, 80),
      nowIso(),
    );
    conversation = { id, title: asked.slice(0, 80) };
  }

  const userMessageId = newId();
  db.prepare(
    'INSERT INTO messages (id, conversation_id, user_id, role, content, citations, created_at) VALUES (?, ?, ?, ?, ?, NULL, ?)',
  ).run(userMessageId, conversation.id, userId, 'user', asked, nowIso());

  try {
    const { retrieve } = await import('../retrieval.js');
    const { answerQuestion } = await import('../answer.js');
    const hits = await retrieve(userId, asked);
    const result = await answerQuestion(asked, hits);

    const assistantId = newId();
    db.prepare(
      'INSERT INTO messages (id, conversation_id, user_id, role, content, citations, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
    ).run(
      assistantId,
      conversation.id,
      userId,
      'assistant',
      result.answer,
      JSON.stringify({ citations: result.citations, warnings: result.warnings, mode: result.mode }),
      nowIso(),
    );

    res.json({
      conversationId: conversation.id,
      message: {
        id: assistantId,
        role: 'assistant',
        content: result.answer,
        citations: result.citations,
        warnings: result.warnings,
        mode: result.mode,
        model: result.model,
        createdAt: nowIso(),
      },
    });
  } catch (err) {
    res.status(500).json({ error: 'chat_failed', detail: (err as Error).message });
  }
});

router.get('/conversations', requireUser, (req: Request, res: Response) => {
  const rows = db
    .prepare(
      `SELECT c.id, c.title, c.created_at,
              (SELECT COUNT(*) FROM messages m WHERE m.conversation_id = c.id) AS message_count
         FROM conversations c
        WHERE c.user_id = ?
        ORDER BY c.created_at DESC
        LIMIT 50`,
    )
    .all(req.user!.id);
  res.json({ conversations: rows });
});

router.get('/conversations/:id', requireUser, (req: Request, res: Response) => {
  const conversation = db
    .prepare('SELECT id, title, created_at FROM conversations WHERE id = ? AND user_id = ?')
    .get(req.params.id, req.user!.id) as { id: string; title: string; created_at: string } | undefined;
  if (!conversation) {
    res.status(404).json({ error: 'conversation_not_found' });
    return;
  }
  const messages = db
    .prepare(
      `SELECT id, role, content, citations, created_at
         FROM messages WHERE conversation_id = ? AND user_id = ? ORDER BY created_at ASC`,
    )
    .all(req.params.id, req.user!.id) as { id: string; role: string; content: string; citations: string | null; created_at: string }[];

  res.json({
    conversation,
    messages: messages.map((m) => {
      const meta = m.citations ? (JSON.parse(m.citations) as Record<string, unknown>) : {};
      return {
        id: m.id,
        role: m.role,
        content: m.content,
        createdAt: m.created_at,
        citations: (meta.citations as unknown[]) ?? [],
        warnings: (meta.warnings as string[]) ?? [],
        mode: (meta.mode as string) ?? null,
      };
    }),
  });
});

router.delete('/conversations/:id', requireUser, (req: Request, res: Response) => {
  const info = db
    .prepare('DELETE FROM conversations WHERE id = ? AND user_id = ?')
    .run(req.params.id, req.user!.id);
  if (info.changes === 0) {
    res.status(404).json({ error: 'conversation_not_found' });
    return;
  }
  db.prepare('DELETE FROM messages WHERE conversation_id = ? AND user_id = ?').run(req.params.id, req.user!.id);
  res.json({ deleted: true });
});
