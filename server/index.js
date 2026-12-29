import { createRouteContext } from './routes/context.js';
import { registerApplicationRoutes } from './routes/index.js';
import { createServerLifecycle } from './lifecycle.js';
import { configureHttpMiddleware, registerErrorHandler } from './middleware/http.js';
import { roleRank, canManage, canManageWarehouse, canInquire, isAdmin, cleanUser } from './middleware/roles.js';
import { createAuthentication } from './middleware/authentication.js';
import { createPermissions } from './middleware/permissions.js';
import { createPasskeyServices } from './services/auth/passkeys.js';
import { createSessionServices } from './services/auth/sessions.js';
import { createActivityServices } from './services/activity-recording.js';
import { createProductServices } from './services/inventory/products.js';
import { createCacheServices } from './services/inventory/cache.js';
import { createOrderServices } from './services/orders.js';
import { createPackingMediaServices } from './services/packing-media.js';
import { createWooCommerceServices } from './services/integrations/woocommerce.js';
import { createSettingsServices } from './services/system-settings.js';
import { createFitmentSourceServices } from './services/fitment-sources.js';
import { isGstRate, productGstRate } from '../shared/gst.js';
import 'dotenv/config';
import { invalidateFitmentSearchCache } from './services/fitment-search.js';
import { findSparetoImage as findSparetoProductImage } from './services/spareto-image.js';
import { BoundedCache } from './services/search-cache.js';

import express from 'express';
import helmet from 'helmet';
import cookieParser from 'cookie-parser';
import mongoose from 'mongoose';
import { createClient } from 'redis';
import { ipKeyGenerator, rateLimit } from 'express-rate-limit';
import bcrypt from 'bcryptjs';
import { SignJWT, jwtVerify } from 'jose';
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { demoProducts, demoUsers } from '../src/data.js';
import { Product } from './models/Product.js';
import { ProductCounter } from './models/ProductCounter.js';
import { PurchaseEntry } from './models/PurchaseEntry.js';
import { User } from './models/User.js';
import { Order } from './models/Order.js';
import { PaymentLink } from './models/PaymentLink.js';
import { TransactionNote } from './models/TransactionNote.js';
import { Rack } from './models/Rack.js';
import { SystemSetting } from './models/SystemSetting.js';
import { PackingPhoto } from './models/PackingPhoto.js';
import { backblazeConfigured, deleteBackblazeMedia, downloadBackblazeMedia, uploadBackblazeMedia, invoiceStorageLocation, resolveInvoiceFileName, uploadInvoiceFile, downloadInvoiceFile, deleteInvoiceFile } from './storage/backblaze.js';
import { PushSubscription } from './models/PushSubscription.js';
import { ActivityEvent } from './models/ActivityEvent.js';
import { UserSession } from './models/UserSession.js';
import { PasskeyCredential } from './models/PasskeyCredential.js';
import { PasskeyChallenge } from './models/PasskeyChallenge.js';
import { normalizeProductSearchValue, productSearchQueryTerms, productSearchTerms } from './utils/productSearch.js';
import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
} from '@simplewebauthn/server';

const app = express();
const webpush = createRequire(import.meta.url)('web-push');
const production = process.env.NODE_ENV === 'production';
const port = Number(process.env.PORT || process.env.API_PORT || 4000);
const host = process.env.API_HOST || (production ? '0.0.0.0' : '127.0.0.1');
const appDirectory = path.dirname(fileURLToPath(import.meta.url));
const cacheTtlSeconds = Number(process.env.SEARCH_CACHE_TTL_SECONDS || 15);
const productCacheVersionKey = 'stockroom:cache:products:version';
const productQueryCacheSeconds = Math.max(5, Number(process.env.PRODUCT_CACHE_TTL_SECONDS || 15));
const sessionSecret = process.env.SESSION_SECRET || 'local-demo-session-secret-change-before-deploy';
const sessionKey = new TextEncoder().encode(sessionSecret);
const sessionCookie = 'stockroom_session';
const passkeyFlowCookie = 'stockroom_passkey_flow';
const passkeyChallengeTtlMs = 5 * 60_000;
const demoPasskeyChallenges = new Map();
let dataSource = 'demo';
let redisClient = null;
let demoProductStore = structuredClone(demoProducts).map((product, index) => ({ ...product, productNumber: index + 1, locations: product.locations.map((location) => ({ ...location, reserved: 0 })) }));
const demoPurchases = [];
let demoUserStore = structuredClone(demoUsers);
let demoOrders = [];
let demoPaymentLinks = [];
let demoRackStore = [];
let demoPackingPhotos = [];
let demoPushSubscriptions = [];
let demoActivityEvents = [];
let demoUserSessions = [];
let demoSystemSettings = { allowZeroStockSales: true };
const cacheFlights = new Map();
const localSearchCache = new BoundedCache({ maxEntries: 128, maxBytes: 4 * 1024 * 1024 });
const fitmentResearchCache = new Map();
const vinPartResearchCache = new Map();
const preferredPartSearchDomains = ['boodmo.com', 'spareto.com', 'autodoc.com', 'autodoc.co.uk', 'autodoc.de', 'mann-filter.com', 'teknorot.com'];
let productSequenceReady;
const photoRetentionMs = 7 * 24 * 60 * 60 * 1000;
const maximumVideoBytes = 30 * 1024 * 1024;
const auditRetentionDays = 210;
const auditRetentionMs = auditRetentionDays * 24 * 60 * 60 * 1000;
const gstRate = 18;
const money = (value) => Math.round((Number(value || 0) + Number.EPSILON) * 100) / 100;
const sessionLostAfterMs = 5 * 60 * 1000;
const sessionLifetimeMs = 12 * 60 * 60 * 1000;
const pushConfigured = Boolean(process.env.VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY);
if (pushConfigured) webpush.setVapidDetails(process.env.VAPID_SUBJECT || 'mailto:admin@saraswati-inventory.local', process.env.VAPID_PUBLIC_KEY, process.env.VAPID_PRIVATE_KEY);

if (production && (!process.env.MONGODB_URI || !process.env.SESSION_SECRET || !process.env.BOOTSTRAP_ADMIN_EMAIL || !process.env.BOOTSTRAP_ADMIN_PASSWORD)) {
  throw new Error('Production requires MongoDB, SESSION_SECRET, and bootstrap admin credentials. Redis and web push keys are optional.');
}
if (production && Buffer.byteLength(sessionSecret) < 32) {
  throw new Error('Production requires a SESSION_SECRET of at least 32 bytes.');
}

configureHttpMiddleware(app, { express, helmet, cookieParser, rateLimit, ipKeyGenerator, createHash, sessionCookie });

const asDate = (value) => value ? new Date(value) : new Date();

const state = {
  get dataSource() { return dataSource; }, set dataSource(value) { dataSource = value; },
  get redisClient() { return redisClient; }, set redisClient(value) { redisClient = value; },
  get demoProductStore() { return demoProductStore; }, set demoProductStore(value) { demoProductStore = value; },
  get demoUserStore() { return demoUserStore; }, set demoUserStore(value) { demoUserStore = value; },
  get demoOrders() { return demoOrders; }, set demoOrders(value) { demoOrders = value; },
  get demoPaymentLinks() { return demoPaymentLinks; }, set demoPaymentLinks(value) { demoPaymentLinks = value; },
  get demoRackStore() { return demoRackStore; }, set demoRackStore(value) { demoRackStore = value; },
  get demoPackingPhotos() { return demoPackingPhotos; }, set demoPackingPhotos(value) { demoPackingPhotos = value; },
  get demoPushSubscriptions() { return demoPushSubscriptions; }, set demoPushSubscriptions(value) { demoPushSubscriptions = value; },
  get demoActivityEvents() { return demoActivityEvents; }, set demoActivityEvents(value) { demoActivityEvents = value; },
  get demoUserSessions() { return demoUserSessions; }, set demoUserSessions(value) { demoUserSessions = value; },
  get demoSystemSettings() { return demoSystemSettings; }, set demoSystemSettings(value) { demoSystemSettings = value; },
  get productSequenceReady() { return productSequenceReady; }, set productSequenceReady(value) { productSequenceReady = value; },
};
const dependencies = {
  findSparetoProductImage,
  isGstRate,
  productGstRate,
  express,
  helmet,
  cookieParser,
  mongoose,
  createClient,
  ipKeyGenerator,
  rateLimit,
  bcrypt,
  SignJWT,
  jwtVerify,
  createHash,
  createHmac,
  randomBytes,
  timingSafeEqual,
  createRequire,
  path,
  fileURLToPath,
  Product,
  ProductCounter,
  PurchaseEntry,
  User,
  Order,
  PaymentLink,
  TransactionNote,
  Rack,
  SystemSetting,
  PackingPhoto,
  backblazeConfigured,
  deleteBackblazeMedia,
  downloadBackblazeMedia,
  uploadBackblazeMedia,
  invoiceStorageLocation, resolveInvoiceFileName, uploadInvoiceFile, downloadInvoiceFile, deleteInvoiceFile,
  PushSubscription,
  ActivityEvent,
  UserSession,
  PasskeyCredential,
  PasskeyChallenge,
  normalizeProductSearchValue,
  productSearchQueryTerms,
  productSearchTerms,
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
  app,
  webpush,
  production,
  port,
  host,
  appDirectory,
  cacheTtlSeconds,
  productCacheVersionKey,
  productQueryCacheSeconds,
  sessionSecret,
  sessionKey,
  sessionCookie,
  passkeyFlowCookie,
  passkeyChallengeTtlMs,
  demoPasskeyChallenges,
  demoPurchases,
  cacheFlights,
  localSearchCache,
  fitmentResearchCache,
  vinPartResearchCache,
  preferredPartSearchDomains,
  photoRetentionMs,
  maximumVideoBytes,
  auditRetentionDays,
  auditRetentionMs,
  gstRate,
  money,
  sessionLostAfterMs,
  sessionLifetimeMs,
  pushConfigured,
  roleRank,
  canManage,
  canManageWarehouse,
  canInquire,
  isAdmin,
  cleanUser,
  asDate,
  invalidateFitmentSearchCache,
};
const services = {};
Object.assign(services, createAuthentication(dependencies, state, services));
Object.assign(services, createPermissions(dependencies, state, services));
Object.assign(services, createPasskeyServices(dependencies, state, services));
Object.assign(services, createSessionServices(dependencies, state, services));
Object.assign(services, createActivityServices(dependencies, state, services));
Object.assign(services, createProductServices(dependencies, state, services));
Object.assign(services, createCacheServices(dependencies, state, services));
Object.assign(services, createOrderServices(dependencies, state, services));
Object.assign(services, createPackingMediaServices(dependencies, state, services));
Object.assign(services, createWooCommerceServices(dependencies, state, services));
Object.assign(services, createSettingsServices(dependencies, state, services));
Object.assign(services, createFitmentSourceServices(dependencies, state, services));
const routeContext = createRouteContext(dependencies, services, state);

registerApplicationRoutes(routeContext);

registerErrorHandler(app);

const { start, shutdown } = createServerLifecycle(dependencies, state, services);
process.on('SIGINT', () => shutdown('SIGINT')); process.on('SIGTERM', () => shutdown('SIGTERM'));
start().catch((error) => { console.error('Stockroom API failed to start:', error.message); process.exit(1); });
