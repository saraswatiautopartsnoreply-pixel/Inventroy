import { PartyAccount, PartyPosting } from './models/PartyAccount.js';
import { UpiRequest } from './models/UpiRequest.js';
import { AdminDeletion } from './models/AdminDeletion.js';
import { backfillPartyAccountIdentity } from './services/party-account-indexes.js';
import { InvoiceArchive } from './models/InvoiceArchive.js';
import { StockTransfer } from './models/StockTransfer.js';
import { sweepExpiredInvoiceArchives } from './services/invoice-archive.js';

export function createServerLifecycle(dependencies, state, services) {
  const { app, mongoose, PackingPhoto, Product, ProductCounter, PurchaseEntry, User, Order, PaymentLink, TransactionNote, Rack, SystemSetting, PushSubscription, ActivityEvent, UserSession, PasskeyCredential, PasskeyChallenge, bcrypt, createClient, production, port, host } = dependencies;
  const { sweepExpiredPackingMedia, sweepLostSessions } = services;

  let server;
  let sessionSweepTimer;
  let mediaSweepTimer;
  async function start() {
    if (!process.env.MONGODB_URI) throw new Error('MONGODB_URI is required. Demo inventory is disabled.');
    if (process.env.MONGODB_URI) {
      await mongoose.connect(process.env.MONGODB_URI, { serverSelectionTimeoutMS: 8000, autoIndex: !production }); state.dataSource = 'mongodb';
      const mediaCollection = mongoose.connection.collection(PackingPhoto.collection.collectionName);
      const mediaIndexes = await mediaCollection.indexes().catch((error) => error.codeName === 'NamespaceNotFound' ? [] : Promise.reject(error));
      const oldTtlIndex = mediaIndexes.find((index) => index.key?.expiresAt === 1 && index.expireAfterSeconds !== undefined);
      if (oldTtlIndex) await mediaCollection.dropIndex(oldTtlIndex.name);
      await backfillPartyAccountIdentity(PartyAccount);
      await StockTransfer.createIndexes();
      await Promise.all([Product.createIndexes(), ProductCounter.createIndexes(), PurchaseEntry.createIndexes(), User.createIndexes(), Order.createIndexes(), PaymentLink.createIndexes(), UpiRequest.createIndexes(), AdminDeletion.createIndexes(), TransactionNote.createIndexes(), PartyAccount.createIndexes(), PartyPosting.createIndexes(), Rack.createIndexes(), SystemSetting.createIndexes(), PackingPhoto.createIndexes(), PushSubscription.createIndexes(), ActivityEvent.createIndexes(), UserSession.createIndexes(), PasskeyCredential.createIndexes(), PasskeyChallenge.createIndexes(), InvoiceArchive.createIndexes()]);
      if (process.env.BOOTSTRAP_ADMIN_EMAIL && process.env.BOOTSTRAP_ADMIN_PASSWORD) {
        const email = process.env.BOOTSTRAP_ADMIN_EMAIL.toLowerCase();
        if (!(await User.exists({ email }))) {
          if (process.env.BOOTSTRAP_ADMIN_PASSWORD.length < 12) throw new Error('The bootstrap admin password must be at least 12 characters when creating the initial admin.');
          await User.create({ name: process.env.BOOTSTRAP_ADMIN_NAME || 'System Admin', email, role: 'Admin', passwordHash: await bcrypt.hash(process.env.BOOTSTRAP_ADMIN_PASSWORD, 12) });
        }
      }
      console.info('Connected to MongoDB.');
    }
    const sweepStorage = async () => {
      await sweepExpiredPackingMedia().catch((error) => console.warn('Packing media cleanup failed; will retry:', error.message));
      if (state.dataSource === 'mongodb') await sweepExpiredInvoiceArchives({ deleteFile: dependencies.deleteInvoiceFile })
        .catch(error => console.warn('Invoice archive cleanup failed; will retry:', error.message));
    };
    await sweepStorage();
    mediaSweepTimer = setInterval(sweepStorage, 60_000);
    mediaSweepTimer.unref();
    await sweepLostSessions();
    sessionSweepTimer = setInterval(() => sweepLostSessions().catch((error) => console.warn('Session cleanup failed:', error.message)), 60_000);
    sessionSweepTimer.unref();
    if (process.env.REDIS_URL) {
      state.redisClient = createClient({ url: process.env.REDIS_URL }); state.redisClient.on('error', (error) => console.error('Redis connection error:', error.message)); await state.redisClient.connect(); console.info('Connected to Redis.');
    }
    if (state.dataSource === 'demo') console.info('MONGODB_URI is unset; demo records are held in server memory.');
    server = app.listen(port, host, () => console.info(`Stockroom API listening on http://${host}:${port}`));
  }

  async function shutdown(signal) {
    console.info(`Received ${signal}; shutting down.`);
    if (sessionSweepTimer) clearInterval(sessionSweepTimer);
    if (mediaSweepTimer) clearInterval(mediaSweepTimer);
    if (server) await new Promise((resolve) => server.close(resolve));
    if (state.redisClient?.isOpen) await state.redisClient.quit(); if (mongoose.connection.readyState) await mongoose.disconnect(); process.exit(0);
  }

  return { start, shutdown };
}
