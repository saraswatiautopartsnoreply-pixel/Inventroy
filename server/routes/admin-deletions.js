import { canDeleteType } from '../middleware/roles.js';
import { AdminDeletion } from '../models/AdminDeletion.js';
import { createAdminDeletionService, deletionTypes } from '../services/admin-deletions.js';

export function registerAdminDeletionRoutes(context) {
  const { app, requireAuth, requireAdmin, mongoose, deleteBackblazeMedia } = context;
  const service = createAdminDeletionService(context);
  const requireDeletionType = (req, res, next) => canDeleteType(req.user, req.params.type) ? next() : res.status(403).json({ error: 'Deletion access denied.' });
  const persistent = res => {
    if (context.dataSource === 'mongodb') return true;
    res.status(503).json({ error: 'Deletion requires persistent MongoDB storage.' }); return false;
  };
  app.get('/api/admin/deletions', requireAuth, requireAdmin, async (req, res, next) => {
    try {
      if (!persistent(res)) return;
      const type = String(req.query.type || 'sales');
      if (!Object.hasOwn(deletionTypes, type)) return res.status(400).json({ error: 'Choose a record type.' });
      const page = Math.min(100000, Math.max(1, Math.floor(Number(req.query.page) || 1)));
      const search = String(req.query.search || '').trim().slice(0, 100);
      res.set('Cache-Control', 'private, no-store');
      return res.json({ ...await service.list(type, { search, page }), types: deletionTypes });
    } catch (error) { return next(error); }
  });
  app.get('/api/admin/deletion-preview/:type/:id', requireAuth, requireDeletionType, async (req, res, next) => {
    try {
      if (!persistent(res)) return;
      res.set('Cache-Control', 'private, no-store');
      return res.json(await service.preview(req.params.type, req.params.id));
    } catch (error) { return next(error); }
  });
  app.delete('/api/admin/deletions/:type/:id', requireAuth, requireDeletionType, async (req, res, next) => {
    try {
      if (!persistent(res)) return;
      return res.json(await service.confirmDeleteRecord(req.params.type, req.params.id, req.body || {}, req.user));
    } catch (error) { return next(error); }
  });
  app.post('/api/admin/deletions/cleanup/:id', requireAuth, requireAdmin, async (req, res, next) => {
    try {
      if (!mongoose.isValidObjectId(req.params.id)) return res.status(404).json({ error: 'Audit entry not found.' });
      const audit = await AdminDeletion.findOne({ _id: req.params.id, mediaCleanup: 'pending' }).lean();
      if (!audit) return res.status(404).json({ error: 'Pending cleanup not found.' });
      await deleteBackblazeMedia(audit.snapshot.storageFileId, audit.snapshot.storageFileName);
      await AdminDeletion.updateOne({ _id: audit._id }, { $set: { mediaCleanup: 'done' } });
      return res.json({ done: true });
    } catch (error) { return next(error); }
  });
  app.get('/api/admin/deletion-audit', requireAuth, requireAdmin, async (_req, res, next) => {
    try {
      if (!persistent(res)) return;
      const items = await AdminDeletion.find().select('type recordId reference reason actorName createdAt mediaCleanup')
        .sort({ createdAt: -1 }).limit(100).lean();
      res.set('Cache-Control', 'private, no-store');
      return res.json({ items: items.map(item => ({ ...item, id: String(item._id) })) });
    } catch (error) { return next(error); }
  });
}
