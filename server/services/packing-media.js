export function createPackingMediaServices(dependencies, state, services) {
  const { PackingPhoto, deleteBackblazeMedia, PushSubscription, webpush, pushConfigured } = dependencies;

  function photoMetadata(photo) {
    const id = String(photo._id || photo.id);
    return { id, orderId: photo.orderId, productId: photo.productId, sku: photo.sku, productName: photo.productName, warehouse: photo.warehouse, packerId: photo.packerId, packerName: photo.packerName, mediaType: photo.mediaType || 'image', mimeType: photo.mimeType, keep: Boolean(photo.keep), expiresAt: photo.expiresAt ? new Date(photo.expiresAt).toISOString() : null, createdAt: photo.createdAt ? new Date(photo.createdAt).toISOString() : new Date().toISOString(), imageUrl: `/api/packing-photos/${encodeURIComponent(id)}/media` };
  }
  function validateMediaSignature(mediaType, mimeType, file) {
    if (mediaType === 'image') {
      if (mimeType === 'image/jpeg') return file[0] === 0xff && file[1] === 0xd8;
      if (mimeType === 'image/png') return file.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
      if (mimeType === 'image/webp') return file.subarray(0, 4).toString() === 'RIFF' && file.subarray(8, 12).toString() === 'WEBP';
      return false;
    }
    if (mimeType === 'video/webm') return file.subarray(0, 4).equals(Buffer.from([0x1a, 0x45, 0xdf, 0xa3]));
    if (mimeType === 'video/mp4' || mimeType === 'video/quicktime') return file.subarray(4, 8).toString() === 'ftyp';
    return false;
  }
  async function sweepExpiredPackingMedia() {
    if (state.dataSource !== 'mongodb') {
      state.demoPackingPhotos = state.demoPackingPhotos.filter((photo) => photo.keep || !photo.expiresAt || new Date(photo.expiresAt) > new Date());
      return;
    }
    const expired = await PackingPhoto.find({ keep: { $ne: true }, expiresAt: { $lte: new Date() } }).select('_id storageProvider storageFileId storageFileName').limit(100).lean();
    for (const photo of expired) {
      if (photo.storageProvider === 'backblaze') await deleteBackblazeMedia(photo.storageFileId, photo.storageFileName);
      await PackingPhoto.deleteOne({ _id: photo._id, keep: { $ne: true }, expiresAt: { $lte: new Date() } });
    }
  }
  function photoImageBuffer(image) {
    if (Buffer.isBuffer(image)) return image;
    if (Buffer.isBuffer(image?.buffer)) return Buffer.from(image.buffer.subarray(0, image.position ?? image.buffer.length));
    if (typeof image?.value === 'function') {
      const value = image.value(true);
      if (Buffer.isBuffer(value)) return value;
    }
    return Buffer.alloc(0);
  }
  async function getActivePhotos(filter = {}) {
    const now = new Date();
    if (state.dataSource === 'mongodb') return PackingPhoto.find({ ...filter, $or: [{ keep: true }, { expiresAt: { $gt: now } }] }).select('-image').sort({ createdAt: -1 }).lean();
    state.demoPackingPhotos = state.demoPackingPhotos.filter((photo) => photo.keep || new Date(photo.expiresAt) > now);
    return state.demoPackingPhotos.filter((photo) => Object.entries(filter).every(([key, value]) => String(photo[key]) === String(value))).sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
  }
  async function notifyPacker(user, order) {
    if (!pushConfigured) return;
    const subscriptions = state.dataSource === 'mongodb' ? await PushSubscription.find({ userId: user.id }).lean() : state.demoPushSubscriptions.filter((entry) => entry.userId === user.id);
    const payload = JSON.stringify({ title: 'New order to pack', body: `${order.orderNumber} · ${order.items.length} item${order.items.length === 1 ? '' : 's'} at ${order.warehouse}`, url: '/?page=Packing', orderId: order.id });
    await Promise.all(subscriptions.map(async (subscription) => {
      try { await webpush.sendNotification({ endpoint: subscription.endpoint, keys: subscription.keys }, payload, { TTL: 60, urgency: 'high' }); }
      catch (error) {
        if (error.statusCode === 404 || error.statusCode === 410) {
          if (state.dataSource === 'mongodb') await PushSubscription.deleteOne({ _id: subscription._id });
          else state.demoPushSubscriptions = state.demoPushSubscriptions.filter((entry) => entry.endpoint !== subscription.endpoint);
        } else console.warn('Packing push notification failed:', error.message);
      }
    }));
  }

  return { photoMetadata, validateMediaSignature, sweepExpiredPackingMedia, photoImageBuffer, getActivePhotos, notifyPacker };
}
