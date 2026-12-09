export function registerPackingRoutes(context) {
  const {
    PackingPhoto,
    Product,
    PushSubscription,
    app,
    backblazeConfigured,
    deleteBackblazeMedia,
    downloadBackblazeMedia,
    express,
    findAccessibleOrder,
    getActivePhotos,
    maximumVideoBytes,
    mongoose,
    photoImageBuffer,
    photoMetadata,
    photoRetentionMs,
    pushConfigured,
    randomBytes,
    requireAuth,
    requireManager,
    uploadBackblazeMedia,
    validateMediaSignature
  } = context;

  app.get('/api/push/public-key', requireAuth, (request, response) => {
    if (request.user.role !== 'Packer') return response.status(403).json({ error: 'Packer access required.' });
    return response.json({ configured: pushConfigured, publicKey: pushConfigured ? process.env.VAPID_PUBLIC_KEY : '' });
  });
  
  app.post('/api/push/subscribe', requireAuth, async (request, response, next) => {
    try {
      if (request.user.role !== 'Packer') return response.status(403).json({ error: 'Packer access required.' });
      if (!pushConfigured) return response.status(503).json({ error: 'Push notifications are not configured on this server.' });
      const { endpoint, keys } = request.body || {};
      if (typeof endpoint !== 'string' || !endpoint.startsWith('https://') || typeof keys?.p256dh !== 'string' || typeof keys?.auth !== 'string') return response.status(400).json({ error: 'A valid browser push subscription is required.' });
      if (context.dataSource === 'mongodb') await PushSubscription.findOneAndUpdate({ endpoint }, { userId: request.user.id, endpoint, keys }, { upsert: true, new: true, runValidators: true, setDefaultsOnInsert: true });
      else {
        const existing = context.demoPushSubscriptions.find((entry) => entry.endpoint === endpoint);
        if (existing) { existing.userId = request.user.id; existing.keys = keys; }
        else context.demoPushSubscriptions.push({ userId: request.user.id, endpoint, keys });
      }
      return response.status(201).json({ enabled: true });
    } catch (error) { return next(error); }
  });
  
  app.delete('/api/push/subscribe', requireAuth, async (request, response, next) => {
    try {
      if (request.user.role !== 'Packer') return response.status(403).json({ error: 'Packer access required.' });
      const endpoint = String(request.body?.endpoint || '');
      if (context.dataSource === 'mongodb') await PushSubscription.deleteOne({ userId: request.user.id, endpoint });
      else context.demoPushSubscriptions = context.demoPushSubscriptions.filter((entry) => !(entry.userId === request.user.id && entry.endpoint === endpoint));
      return response.status(204).end();
    } catch (error) { return next(error); }
  });
  
  app.get('/api/orders/:id/photos', requireAuth, async (request, response, next) => {
    try {
      const order = await findAccessibleOrder(request.params.id, request.user);
      if (!order) return response.status(404).json({ error: 'Order not found.' });
      const photos = await getActivePhotos({ orderId: request.params.id });
      return response.json({ items: photos.map(photoMetadata) });
    } catch (error) { return next(error); }
  });
  
  app.post('/api/orders/:id/photos', requireAuth, express.raw({ type: ['image/*', 'video/*', 'application/octet-stream'], limit: '32mb' }), async (request, response, next) => {
    try {
      if (request.user.role !== 'Packer') return response.status(403).json({ error: 'Only the assigned packer can upload packing photos.' });
      const order = await findAccessibleOrder(request.params.id, request.user);
      if (!order) return response.status(404).json({ error: 'Order not found.' });
      if (!['accepted', 'packing'].includes(order.status)) return response.status(409).json({ error: 'Packing photos can only be added while this order is being packed.' });
      const binaryUpload = Buffer.isBuffer(request.body);
      const sku = String(binaryUpload ? request.get('x-product-sku') || '' : request.body?.sku || '').trim().toUpperCase();
      const item = (order.items || []).find((line) => line.sku === sku);
      if (!item) return response.status(400).json({ error: 'Choose a product from this order.' });
      const dataUrl = String(binaryUpload ? '' : request.body?.imageData || '');
      const match = dataUrl.match(/^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/);
      const mimeType = binaryUpload ? String(request.get('content-type') || '').split(';')[0].toLowerCase() : match?.[1];
      const mediaType = mimeType?.startsWith('video/') ? 'video' : 'image';
      const supportedTypes = ['image/jpeg', 'image/png', 'image/webp', 'video/mp4', 'video/webm', 'video/quicktime'];
      if (!binaryUpload && !match) return response.status(400).json({ error: 'Upload a JPEG, PNG, WebP, MP4, WebM, or QuickTime video.' });
      if (!supportedTypes.includes(mimeType)) return response.status(400).json({ error: 'Upload a supported JPEG, PNG, WebP, MP4, WebM, or QuickTime media file.' });
      const image = binaryUpload ? request.body : Buffer.from(match[2], 'base64');
      const maximumBytes = mediaType === 'video' ? maximumVideoBytes : 1_500_000;
      if (!image.length || image.length > maximumBytes) return response.status(413).json({ error: mediaType === 'video' ? 'Packing videos must be smaller than 30 MB.' : 'Packing photos must be smaller than 1.5 MB after compression.' });
      if (!validateMediaSignature(mediaType, mimeType, image)) return response.status(400).json({ error: 'The uploaded file does not match its media type.' });
      const productId = String(item.productId || item.sku);
      const filter = { orderId: request.params.id, productId };
      const count = context.dataSource === 'mongodb'
        ? await PackingPhoto.countDocuments({ ...filter, $or: [{ keep: true }, { expiresAt: { $gt: new Date() } }] })
        : (await getActivePhotos(filter)).length;
      if (count >= 10) return response.status(409).json({ error: 'This product already has 10 packing photos for this order.' });
      const savedProduct = context.dataSource === 'mongodb' ? await Product.findById(productId).select('keepPackingPhotos').lean() : context.demoProductStore.find((product) => String(product.id) === productId);
      const keep = Boolean(savedProduct?.keepPackingPhotos);
      const values = { ...filter, sku, productName: item.name, warehouse: order.warehouse, packerId: request.user.id, packerName: request.user.name, mimeType, mediaType, image, keep, expiresAt: keep ? null : new Date(Date.now() + photoRetentionMs) };
      let photo = context.dataSource === 'mongodb' ? await PackingPhoto.create(values) : (() => { const created = { ...values, id: `photo-${Date.now()}-${randomBytes(3).toString('hex')}`, imageData: `data:${mimeType};base64,${image.toString('base64')}`, createdAt: new Date() }; context.demoPackingPhotos.push(created); return created; })();
      if (context.dataSource === 'mongodb' && backblazeConfigured()) {
        const extension = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'video/mp4': 'mp4', 'video/webm': 'webm', 'video/quicktime': 'mov' }[mimeType];
        const storageFileName = `packing-media/${String(photo._id)}.${extension}`;
        try {
          const uploaded = await uploadBackblazeMedia({ body: image, contentType: mimeType, fileName: storageFileName });
          await PackingPhoto.updateOne({ _id: photo._id }, { $set: { storageProvider: 'backblaze', storageFileId: uploaded.fileId, storageFileName }, $unset: { image: 1 } });
          photo = await PackingPhoto.findById(photo._id).lean();
        } catch (error) {
          await PackingPhoto.deleteOne({ _id: photo._id }).catch(() => {});
          throw Object.assign(new Error('Upload to Backblaze failed. The media was not saved; check the server B2 settings and retry.'), { status: 502, cause: error });
        }
      }
      return response.status(201).json({ photo: photoMetadata(photo) });
    } catch (error) { return next(error); }
  });
  
  const getPackingMedia = async (request, response, next) => {
    try {
      const photo = context.dataSource === 'mongodb' && mongoose.isValidObjectId(request.params.id)
        ? await PackingPhoto.findOne({ _id: request.params.id, $or: [{ keep: true }, { expiresAt: { $gt: new Date() } }] }).lean()
        : context.dataSource === 'demo' ? (await getActivePhotos()).find((entry) => entry.id === request.params.id) : null;
      if (!photo) return response.status(404).json({ error: 'Packing photo not found or expired.' });
      const order = await findAccessibleOrder(photo.orderId, request.user);
      if (!order) return response.status(404).json({ error: 'Packing photo not found.' });
      response.setHeader('Content-Type', photo.mimeType); response.setHeader('Cache-Control', 'private, no-store'); response.setHeader('X-Content-Type-Options', 'nosniff');
      response.setHeader('Content-Disposition', 'inline');
      let image;
      if (context.dataSource === 'mongodb' && photo.storageProvider === 'backblaze' && photo.storageFileId) {
        const mediaResponse = await downloadBackblazeMedia(photo.storageFileId, request.get('range') || '');
        if (mediaResponse.status === 206) {
          response.status(206);
          for (const header of ['content-range', 'accept-ranges']) { const value = mediaResponse.headers.get(header); if (value) response.setHeader(header, value); }
        }
        const length = mediaResponse.headers.get('content-length'); if (length) response.setHeader('Content-Length', length);
        image = Buffer.from(await mediaResponse.arrayBuffer());
      } else image = context.dataSource === 'mongodb' ? photoImageBuffer(photo.image) : Buffer.from(photo.imageData.split(',')[1], 'base64');
      if (!image.length) return response.status(500).json({ error: 'Packing photo data is empty or unreadable.' });
      return response.send(image);
    } catch (error) { return next(error); }
  };
  app.get('/api/packing-photos/:id/media', requireAuth, getPackingMedia);
  app.get('/api/packing-photos/:id/image', requireAuth, getPackingMedia);
  
  app.patch('/api/products/:productId/packing-photos/keep', requireAuth, requireManager, async (request, response, next) => {
    try {
      const productId = String(request.params.productId || '').trim();
      if (!productId) return response.status(400).json({ error: 'Product ID is required.' });
      if (context.dataSource === 'mongodb') await Product.updateOne({ _id: productId }, { $set: { keepPackingPhotos: true } });
      else { const product = context.demoProductStore.find((entry) => String(entry.id) === productId); if (product) product.keepPackingPhotos = true; }
      const result = context.dataSource === 'mongodb'
        ? await PackingPhoto.updateMany({ productId }, { $set: { keep: true, expiresAt: null } })
        : (() => { let modifiedCount = 0; for (const photo of context.demoPackingPhotos) if (photo.productId === productId) { photo.keep = true; photo.expiresAt = null; modifiedCount += 1; } return { modifiedCount }; })();
      return response.json({ kept: result.modifiedCount });
    } catch (error) { return next(error); }
  });
  
  app.delete('/api/packing-photos/:id', requireAuth, requireManager, async (request, response, next) => {
    try {
      let deleted;
      if (context.dataSource === 'mongodb') {
        if (!mongoose.isValidObjectId(request.params.id)) return response.status(404).json({ error: 'Packing photo not found.' });
        const photo = await PackingPhoto.findById(request.params.id).select('storageProvider storageFileId storageFileName').lean();
        if (!photo) return response.status(404).json({ error: 'Packing photo not found.' });
        if (photo.storageProvider === 'backblaze') await deleteBackblazeMedia(photo.storageFileId, photo.storageFileName);
        deleted = (await PackingPhoto.deleteOne({ _id: request.params.id })).deletedCount;
      } else { const previousLength = context.demoPackingPhotos.length; context.demoPackingPhotos = context.demoPackingPhotos.filter((photo) => photo.id !== request.params.id); deleted = previousLength - context.demoPackingPhotos.length; }
      if (!deleted) return response.status(404).json({ error: 'Packing photo not found.' });
      return response.status(204).end();
    } catch (error) { return next(error); }
  });
  
}
