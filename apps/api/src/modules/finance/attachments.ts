import type { FastifyInstance } from 'fastify';
import '@fastify/multipart';
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import type { Db } from '../../db/client';
import { attachments } from '../../db/schema';
import { auditCtx, WRITE_ROLES } from '../../plugins/auth';
import { insertAudited } from '../../lib/audited';
import { getOr404 } from '../../lib/scope';
import { badRequest } from '../../lib/errors';

/** Receipts and invoices. Stored on local disk outside the web root; served only to the owning org. */
export const STORAGE_DIR = resolve(fileURLToPath(new URL('../../../storage', import.meta.url)));
const MAX_BYTES = 10 * 1024 * 1024;
const ALLOWED = new Map([
  ['application/pdf', 'pdf'], ['image/png', 'png'], ['image/jpeg', 'jpg'], ['image/webp', 'webp'], ['image/heic', 'heic'],
]);

export default async function attachmentRoutes(app: FastifyInstance, { db }: { db: Db }) {
  app.addHook('preHandler', app.requireAuth);

  app.post('/', { preHandler: app.requireRole(...WRITE_ROLES) }, async (req, reply) => {
    const file = await req.file({ limits: { fileSize: MAX_BYTES, files: 1 } });
    if (!file) throw badRequest('No file uploaded');
    const ext = ALLOWED.get(file.mimetype);
    if (!ext) throw badRequest('Only PDF, PNG, JPEG, WEBP or HEIC files are allowed');
    const buf = await file.toBuffer();
    if (file.file.truncated) throw badRequest('File is larger than 10 MB');
    const org = req.auth!.organizationId;
    const storageKey = join(org, `${randomUUID()}.${ext}`);
    const path = join(STORAGE_DIR, storageKey);
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, buf, { flag: 'wx' });
    const row = await db.transaction((tx) =>
      insertAudited<typeof attachments.$inferSelect>(tx, attachments, {
        organizationId: org,
        fileName: file.filename.replace(/[^\w.\- ()]/g, '_').slice(0, 200) || `receipt.${ext}`,
        mimeType: file.mimetype,
        sizeBytes: buf.length,
        storageKey,
        sha256: createHash('sha256').update(buf).digest('hex'),
        uploadedBy: req.auth!.userId,
      }, auditCtx(req), 'attachment'),
    );
    return reply.code(201).send({ id: row.id, fileName: row.fileName, mimeType: row.mimeType, sizeBytes: row.sizeBytes });
  });

  app.get('/:id', async (req, reply) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
    const a = await getOr404<typeof attachments.$inferSelect>(db, attachments, id, req.auth!.organizationId, 'File');
    const data = await readFile(join(STORAGE_DIR, a.storageKey));
    return reply
      .header('content-type', a.mimeType)
      .header('content-disposition', `inline; filename="${a.fileName.replace(/"/g, '')}"`)
      .header('x-content-type-options', 'nosniff')
      .send(data);
  });
}
