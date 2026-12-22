import { isGstRate, productGstRate } from '../shared/gst.js';
import 'dotenv/config';
import { registerSystemRoutes } from './routes/system.js';
import { registerAuthRoutes } from './routes/auth.js';
import { registerInventoryRoutes } from './routes/inventory.js';
import { registerFitmentRoutes } from './routes/fitment.js';
import { registerLocalFitmentRoutes } from './routes/local-fitment.js';
import { invalidateFitmentSearchCache } from './services/fitment-search.js';
import { BoundedCache } from './services/search-cache.js';
import { registerProductManagementRoutes } from './routes/product-management.js';
import { registerSalesRoutes } from './routes/sales.js';
import { registerPackingRoutes } from './routes/packing.js';
import { registerIntegrationRoutes } from './routes/integrations.js';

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
import { User } from './models/User.js';
import { Order } from './models/Order.js';
import { PaymentLink } from './models/PaymentLink.js';
import { Rack } from './models/Rack.js';
import { SystemSetting } from './models/SystemSetting.js';
import { PackingPhoto } from './models/PackingPhoto.js';
import { backblazeConfigured, deleteBackblazeMedia, downloadBackblazeMedia, uploadBackblazeMedia } from './storage/backblaze.js';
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
function preferredPartSearchRank(url) {
  try {
    const host = new URL(url).hostname.toLocaleLowerCase().replace(/^www\./, '');
    if (host === 'boodmo.com' || host.endsWith('.boodmo.com')) return 0;
    if (host === 'spareto.com' || host.endsWith('.spareto.com')) return 1;
    if (/^(?:[^.]+\.)?autodoc\.[a-z.]+$/.test(host) || host.endsWith('.autodoc.com')) return 2;
    if (host === 'mann-filter.com' || host.endsWith('.mann-filter.com')) return 3;
    if (host === 'teknorot.com' || host.endsWith('.teknorot.com')) return 4;
  } catch { /* Invalid URLs rank as general web results. */ }
  return 5;
}
function prioritizePartSearchSources(sources) {
  return [...sources].sort((left, right) => preferredPartSearchRank(left.url) - preferredPartSearchRank(right.url));
}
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

app.disable('x-powered-by');
app.use(helmet({ contentSecurityPolicy: { directives: { imgSrc: ["'self'", 'data:', 'https:'] } } }));
app.use(express.json({ limit: '2mb', verify: (request, _response, buffer) => { request.rawBody = Buffer.from(buffer); } }));
app.use(cookieParser());
app.use('/api/', rateLimit({
  windowMs: 60_000,
  limit: 600,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  keyGenerator: (request) => {
    const token = request.cookies?.[sessionCookie];
    return token ? `session:${createHash('sha256').update(token).digest('hex')}` : `ip:${ipKeyGenerator(request.ip)}`;
  },
}));

const roleRank = { Packer: 1, 'Store Manager': 2, Admin: 3 };
const canManage = (user) => roleRank[user?.role] >= roleRank['Store Manager'];
const canManageWarehouse = (user, warehouse) => isAdmin(user) || (user?.role === 'Store Manager' && user.warehouse === warehouse);
const canInquire = (user) => canManage(user) || user?.role === 'Sales Person';
const isAdmin = (user) => user?.role === 'Admin';
const cleanUser = (user) => ({ id: String(user._id || user.id), name: user.name, phone: user.phone || '', email: user.email, role: user.role, warehouse: user.warehouse || '', approved: user.approved !== false, active: user.active !== false });
const asDate = (value) => value ? new Date(value) : new Date();

function passkeyRelyingParty(request) {
  const requestOrigin = String(request.get('origin') || '').trim();
  const configuredOrigin = String(process.env.PASSKEY_ORIGIN || '').trim().replace(/\/$/, '');
  const origin = configuredOrigin || requestOrigin || `${request.protocol}://${request.get('host')}`;
  const parsedOrigin = new URL(origin);
  const rpID = String(process.env.PASSKEY_RP_ID || parsedOrigin.hostname).trim().toLowerCase();
  if (parsedOrigin.protocol !== 'https:' && parsedOrigin.hostname !== 'localhost' && parsedOrigin.hostname !== '127.0.0.1') {
    throw Object.assign(new Error('Passkeys require HTTPS. Open the secure app URL and try again.'), { status: 400 });
  }
  if (requestOrigin && configuredOrigin && requestOrigin.replace(/\/$/, '') !== configuredOrigin) {
    throw Object.assign(new Error('This app address does not match the configured passkey domain.'), { status: 400 });
  }
  if (parsedOrigin.hostname !== rpID && !parsedOrigin.hostname.endsWith(`.${rpID}`)) {
    throw Object.assign(new Error('The configured passkey domain does not match this app address.'), { status: 500 });
  }
  return { rpID, origin };
}

function passkeyFlowId(request, response, create = false) {
  let value = request.cookies?.[passkeyFlowCookie];
  if (!value && create) {
    value = randomBytes(32).toString('base64url');
    response.cookie(passkeyFlowCookie, value, { httpOnly: true, secure: production, sameSite: 'strict', path: '/', maxAge: passkeyChallengeTtlMs });
  }
  return value ? createHash('sha256').update(value).digest('hex') : '';
}

async function storePasskeyChallenge(flowId, type, challenge, userId = '', userHandle = '') {
  const expiresAt = new Date(Date.now() + passkeyChallengeTtlMs);
  if (dataSource === 'mongodb') {
    await PasskeyChallenge.deleteOne({ flowId, type });
    await PasskeyChallenge.create({ flowId, type, challenge, userId, userHandle, expiresAt });
  } else demoPasskeyChallenges.set(`${flowId}:${type}`, { challenge, userId, userHandle, expiresAt });
}

async function consumePasskeyChallenge(flowId, type) {
  if (!flowId) return null;
  if (dataSource === 'mongodb') return PasskeyChallenge.findOneAndDelete({ flowId, type, expiresAt: { $gt: new Date() } }).lean();
  const key = `${flowId}:${type}`;
  const stored = demoPasskeyChallenges.get(key);
  demoPasskeyChallenges.delete(key);
  return stored && stored.expiresAt > new Date() ? stored : null;
}

async function listPasskeysForUser(userId) {
  if (dataSource === 'mongodb') return PasskeyCredential.find({ userId }).sort({ createdAt: -1 }).lean();
  return demoUserStore.find((user) => user.id === userId)?.passkeys || [];
}

async function findPasskeyByCredentialId(credentialId) {
  if (dataSource === 'mongodb') return PasskeyCredential.findOne({ credentialId }).lean();
  for (const user of demoUserStore) {
    const credential = (user.passkeys || []).find((item) => item.credentialId === credentialId);
    if (credential) return { ...credential, userId: user.id };
  }
  return null;
}

async function savePasskeyForUser(userId, passkey) {
  if (dataSource === 'mongodb') return PasskeyCredential.create({ userId, ...passkey });
  const user = demoUserStore.find((item) => item.id === userId);
  if (!user) throw Object.assign(new Error('Account was not found.'), { status: 404 });
  user.passkeys ||= [];
  if (user.passkeys.some((item) => item.credentialId === passkey.credentialId)) throw Object.assign(new Error('This passkey is already connected.'), { status: 409 });
  user.passkeys.push({ ...passkey, id: `passkey-${randomBytes(8).toString('hex')}`, createdAt: new Date() });
  return user.passkeys.at(-1);
}

async function removePasskeyForUser(userId, credentialId) {
  if (dataSource === 'mongodb') {
    const result = await PasskeyCredential.deleteOne({ userId, credentialId });
    return result.deletedCount > 0;
  }
  const user = demoUserStore.find((item) => item.id === userId);
  if (!user) return false;
  const before = (user.passkeys || []).length;
  user.passkeys = (user.passkeys || []).filter((item) => item.credentialId !== credentialId);
  return user.passkeys.length < before;
}

async function updatePasskeyCounter(passkey, counter) {
  const lastUsedAt = new Date();
  if (dataSource === 'mongodb') await PasskeyCredential.updateOne({ credentialId: passkey.credentialId }, { $set: { counter, lastUsedAt } });
  else {
    const user = demoUserStore.find((item) => item.id === passkey.userId);
    const credential = user?.passkeys?.find((item) => item.credentialId === passkey.credentialId);
    if (credential) { credential.counter = counter; credential.lastUsedAt = lastUsedAt; }
  }
}

async function loadSystemSettings() {
  if (dataSource !== 'mongodb') return { ...demoSystemSettings };
  try {
    const settings = await SystemSetting.findOneAndUpdate(
      { key: 'global' },
      { $setOnInsert: { allowZeroStockSales: true } },
      { upsert: true, new: true, setDefaultsOnInsert: true },
    ).lean();
    return { allowZeroStockSales: settings.allowZeroStockSales !== false };
  } catch (error) {
    if (error.code === 11000) {
      const settings = await SystemSetting.findOne({ key: 'global' }).lean();
      if (settings) return { allowZeroStockSales: settings.allowZeroStockSales !== false };
    }
    throw error;
  }
}

function getIntegrationConfig() {
  return {
    wooCommerce: {
      url: String(process.env.WOOCOMMERCE_URL || '').trim().replace(/\/$/, ''),
      consumerKey: process.env.WOOCOMMERCE_CONSUMER_KEY || '',
      consumerSecret: process.env.WOOCOMMERCE_CONSUMER_SECRET || '',
      defaultWarehouse: process.env.WOOCOMMERCE_DEFAULT_WAREHOUSE || 'KG',
      defaultRack: process.env.WOOCOMMERCE_DEFAULT_RACK || 'G-1A',
    },
    razorpay: {
      keyId: process.env.RAZORPAY_KEY_ID || '',
      keySecret: process.env.RAZORPAY_KEY_SECRET || '',
      webhookSecret: process.env.RAZORPAY_WEBHOOK_SECRET || '',
    },
  };
}

function publicIntegrationSettings(config) {
  return {
    wooCommerce: { configured: Boolean(config.wooCommerce.url && config.wooCommerce.consumerKey && config.wooCommerce.consumerSecret), url: config.wooCommerce.url, defaultWarehouse: config.wooCommerce.defaultWarehouse, defaultRack: config.wooCommerce.defaultRack },
    razorpay: { configured: Boolean(config.razorpay.keyId && config.razorpay.keySecret), webhookConfigured: Boolean(config.razorpay.webhookSecret), mode: config.razorpay.keyId.startsWith('rzp_live_') ? 'live' : 'test' },
  };
}

function escapeRegex(value) { return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }

// Treat spaces and common part-number separators as formatting, so e.g. AU-BS101
// and AUBS101 resolve to the same search term without changing stored SKUs/OEs.
function normalizeSearchValue(value) { return normalizeProductSearchValue(value); }
function inventoryAvailabilityExpression(warehouse) {
  const input = { $ifNull: ['$locations', []] };
  const locations = warehouse && warehouse !== 'ALL'
    ? { $filter: { input, as: 'loc', cond: { $eq: ['$$loc.warehouse', warehouse] } } }
    : input;
  return { $sum: { $map: { input: locations, as: 'loc', in: { $subtract: [{ $ifNull: ['$$loc.qty', 0] }, { $ifNull: ['$$loc.reserved', 0] }] } } } };
}
function addInventoryFilters(criteria, { warehouse = 'ALL', category = 'ALL', stock = 'ALL', carType = 'ALL' } = {}) {
  if (warehouse !== 'ALL') criteria.locations = { $elemMatch: { warehouse } };
  if (category !== 'ALL') criteria.category = new RegExp(`^${escapeRegex(category)}$`, 'i');
  if (carType !== 'ALL') criteria.carType = new RegExp(`^${escapeRegex(carType)}$`, 'i');
  if (stock !== 'ALL') {
    const available = inventoryAvailabilityExpression(warehouse);
    if (stock === 'IN') criteria.$expr = { $gt: [available, 0] };
    if (stock === 'OUT') criteria.$expr = { $lte: [available, 0] };
    if (stock === 'LOW') criteria.$expr = { $and: [{ $gt: [available, 0] }, { $lte: [available, { $ifNull: ['$reorderPoint', 5] }] }] };
  }
  return criteria;
}
function demoAvailable(product, warehouse = 'ALL') {
  return (product.locations || []).filter((location) => warehouse === 'ALL' || location.warehouse === warehouse).reduce((sum, location) => sum + Number(location.qty || 0) - Number(location.reserved || 0), 0);
}
function demoMatchesInventoryFilters(product, filters) {
  const categoryMatch = filters.category === 'ALL' || String(product.category || '').toLocaleLowerCase() === filters.category.toLocaleLowerCase();
  const carTypeMatch = filters.carType === 'ALL' || String(product.carType || '').toLocaleLowerCase() === filters.carType.toLocaleLowerCase();
  const quantity = demoAvailable(product, filters.warehouse);
  const reorderPoint = Number(product.reorderPoint || 5);
  const stockMatch = filters.stock === 'ALL' || (filters.stock === 'IN' && quantity > 0) || (filters.stock === 'OUT' && quantity <= 0) || (filters.stock === 'LOW' && quantity > 0 && quantity <= reorderPoint);
  return categoryMatch && carTypeMatch && stockMatch && (filters.warehouse === 'ALL' || (product.locations || []).some((location) => location.warehouse === filters.warehouse));
}
function flexibleSearchRegex(value, exact = false) {
  const characters = [...normalizeSearchValue(value)];
  if (!characters.length) return null;
  const pattern = characters.map(escapeRegex).join('[^A-Z0-9]*');
  return new RegExp(`${exact ? '^' : ''}${pattern}${exact ? '$' : ''}`, 'i');
}

function normalizeProduct(product) {
  const value = typeof product.toObject === 'function' ? product.toObject() : product;
  const oe = (Array.isArray(value.oe) ? value.oe : value.oe ? [value.oe] : [])
    .flatMap((item) => String(item || '').split(/[|;,]/).map((number) => number.trim()).filter(Boolean));
  return {
    id: String(value._id || value.id), productNumber: Number(value.productNumber || 0) || null, name: value.name || '', sku: value.sku, brand: value.brand,
    category: value.category || 'General', carType: value.carType || '', unit: value.unit || 'PCS', vehicleFitment: value.vehicleFitment || [],
    oe, price: Number(value.price || 0), priceIncludesGst: Boolean(value.priceIncludesGst), gstRate: productGstRate(value.gstRate),
    cost: Number(value.cost || 0), reorderPoint: Number(value.reorderPoint || 0), barcode: value.barcode || '',
    locations: Array.isArray(value.locations) ? value.locations.map((location) => ({ warehouse: location.warehouse, rack: location.rack, qty: Number(location.qty || 0), reserved: Number(location.reserved || 0) })) : [],
    wooCommerceId: value.wooCommerceId || null, updatedAt: value.updatedAt ? new Date(value.updatedAt).toISOString() : '',
  };
}

function productLabel(product) {
  return String(product?.name || '').trim() || [product?.brand, product?.sku].filter(Boolean).join(' ') || 'Unnamed product';
}

async function reserveProductNumbers(count = 1) {
  if (!Number.isInteger(count) || count < 1) return [];
  if (!productSequenceReady) {
    productSequenceReady = (async () => {
      const highest = await Product.findOne({ productNumber: { $type: 'number' } }).sort({ productNumber: -1 }).select('productNumber').lean();
      await ProductCounter.updateOne({ _id: 'products' }, { $max: { value: Number(highest?.productNumber || 0) } }, { upsert: true });
    })();
  }
  try { await productSequenceReady; }
  catch (error) { productSequenceReady = null; throw error; }
  const sequence = await ProductCounter.findOneAndUpdate({ _id: 'products' }, { $inc: { value: count } }, { new: true, upsert: true });
  return Array.from({ length: count }, (_unused, index) => sequence.value - count + index + 1);
}

function nextDemoProductNumber() {
  return demoProductStore.reduce((maximum, product) => Math.max(maximum, Number(product.productNumber || 0)), 0) + 1;
}

function normalizeOrder(order) {
  const value = typeof order.toObject === 'function' ? order.toObject() : order;
  return { ...value, id: String(value._id || value.id), _id: undefined, createdAt: asDate(value.createdAt).toISOString(), updatedAt: asDate(value.updatedAt).toISOString() };
}

async function signSession(user, sessionId, sessionExpiresAt = new Date(Date.now() + sessionLifetimeMs)) {
  return new SignJWT({ name: user.name, email: user.email, role: user.role })
    .setProtectedHeader({ alg: 'HS256' }).setSubject(String(user._id || user.id)).setJti(sessionId).setIssuedAt().setExpirationTime(Math.floor(sessionExpiresAt.getTime() / 1000)).sign(sessionKey);
}

async function claimUserSession(userId, sessionId, force = false) {
  const now = new Date();
  const sessionExpiresAt = new Date(now.getTime() + sessionLifetimeMs);
  if (dataSource !== 'mongodb') {
    const user = demoUserStore.find((item) => item.id === String(userId));
    if (!user || user.active === false || user.approved === false) return { status: 'inactive' };
    const active = user.activeSessionId && user.sessionExpiresAt && new Date(user.sessionExpiresAt) > now;
    if (active && !force) return { status: 'in-use' };
    user.activeSessionId = sessionId;
    user.sessionExpiresAt = sessionExpiresAt;
    await endOtherUserSessions(user.id, sessionId, force ? 'replaced' : 'expired');
    return { status: 'claimed', sessionExpiresAt };
  }
  const filter = { _id: userId, active: { $ne: false }, approved: { $ne: false } };
  if (!force) filter.$or = [
    { activeSessionId: { $exists: false } }, { activeSessionId: null }, { activeSessionId: '' },
    { sessionExpiresAt: { $lte: now } }, { sessionExpiresAt: null }, { sessionExpiresAt: { $exists: false } },
  ];
  const claimed = await User.findOneAndUpdate(filter, { $set: { activeSessionId: sessionId, sessionExpiresAt } }, { new: true }).select('_id').lean();
  if (!claimed) {
    const existing = await User.findById(userId).select('active approved activeSessionId sessionExpiresAt').lean();
    if (!existing || existing.active === false || existing.approved === false) return { status: 'inactive' };
    return { status: existing.activeSessionId && existing.sessionExpiresAt > now ? 'in-use' : 'conflict' };
  }
  await endOtherUserSessions(String(userId), sessionId, force ? 'replaced' : 'expired');
  return { status: 'claimed', sessionExpiresAt };
}

async function endOtherUserSessions(userId, newSessionId, reason) {
  const now = new Date();
  if (dataSource === 'mongodb') {
    const sessions = await UserSession.find({ userId: String(userId), sessionId: { $ne: newSessionId }, endedAt: null }).select('sessionId loginAt').lean();
    if (sessions.length) await UserSession.bulkWrite(sessions.map((session) => ({ updateOne: {
      filter: { sessionId: session.sessionId, endedAt: null },
      update: { $set: { endedAt: now, durationSeconds: Math.max(0, Math.floor((now.getTime() - new Date(session.loginAt).getTime()) / 1000)), endReason: reason, expiresAt: new Date(now.getTime() + auditRetentionMs) } },
    } })));
    return;
  }
  for (const session of demoUserSessions) if (session.userId === String(userId) && session.sessionId !== newSessionId && !session.endedAt) await endUserSession(session.sessionId, reason, now);
}

async function releaseUserSession(userId, sessionId) {
  if (!userId || !sessionId) return;
  if (dataSource === 'mongodb') await User.updateOne({ _id: userId, activeSessionId: sessionId }, { $set: { activeSessionId: null, sessionExpiresAt: null } });
  else {
    const user = demoUserStore.find((item) => item.id === String(userId));
    if (user?.activeSessionId === sessionId) { user.activeSessionId = null; user.sessionExpiresAt = null; }
  }
}

function activityEvent(type, order, actor) {
  const value = typeof order.toObject === 'function' ? order.toObject() : order;
  const orderId = String(value._id || value.id);
  return {
    eventKey: `${type}:${orderId}`, type, actorId: actor.id, actorName: actor.name, actorRole: actor.role,
    warehouse: value.warehouse, orderId, orderNumber: value.orderNumber, customerName: value.customer?.name || '',
    source: value.source || 'manual', items: (value.items || []).map((item) => ({ sku: item.sku, name: item.name, unit: item.unit || 'PCS', quantity: item.quantity, unitPrice: item.unitPrice, lineTotal: item.lineTotal, gstIncluded: Boolean(item.gstIncluded), complimentarySale: Boolean(item.complimentarySale), gstRate: item.gstRate, gstAmount: Number(item.gstAmount || 0) })),
    total: Number(value.total || 0), occurredAt: new Date(), expiresAt: new Date(Date.now() + auditRetentionMs),
  };
}

async function recordActivityEvent(type, order, actor, mongoSession) {
  const record = activityEvent(type, order, actor);
  if (dataSource === 'mongodb') {
    if (mongoSession) await ActivityEvent.create([record], { session: mongoSession });
    else await ActivityEvent.updateOne({ eventKey: record.eventKey }, { $setOnInsert: record }, { upsert: true });
    return;
  }
  if (!demoActivityEvents.some((event) => event.eventKey === record.eventKey)) demoActivityEvents.unshift({ ...record, id: `evt-${randomBytes(8).toString('hex')}` });
}

async function recordPartSearchEvent(actor, query, warehouse, resultCount) {
  const now = new Date();
  const eventKey = `part_search:${actor.id}:${now.toISOString().slice(0, 10)}`;
  const record = { eventKey, type: 'part_search', actorId: actor.id, actorName: actor.name, actorRole: actor.role, warehouse: warehouse === 'ALL' ? '' : warehouse, orderId: '', orderNumber: '', searchQuery: String(query).slice(0, 100), resultCount: Number(resultCount || 0), items: [], total: 0, occurredAt: now, expiresAt: new Date(now.getTime() + auditRetentionMs) };
  if (dataSource === 'mongodb') await ActivityEvent.updateOne({ eventKey }, { $set: { actorName: record.actorName, actorRole: record.actorRole, warehouse: record.warehouse, searchQuery: record.searchQuery, resultCount: record.resultCount, occurredAt: now, expiresAt: record.expiresAt }, $setOnInsert: { eventKey, type: record.type, actorId: record.actorId, orderId: '', orderNumber: '', items: [], total: 0 }, $inc: { searchCount: 1 } }, { upsert: true });
  else {
    const existing = demoActivityEvents.find((event) => event.eventKey === eventKey);
    if (existing) { Object.assign(existing, record); existing.searchCount = Number(existing.searchCount || 0) + 1; }
    else demoActivityEvents.unshift({ ...record, searchCount: 1, id: `evt-${randomBytes(8).toString('hex')}` });
  }
}

async function createUserSession(user, sessionId, sessionExpiresAt) {
  const now = new Date();
  const record = { sessionId, userId: user.id, userName: user.name, userEmail: user.email, userRole: user.role, warehouse: user.warehouse || '', loginAt: now, lastSeenAt: now, sessionExpiresAt, endedAt: null, durationSeconds: 0, endReason: null, expiresAt: null };
  if (dataSource === 'mongodb') await UserSession.create(record);
  else demoUserSessions.unshift(record);
}

async function updateUserSessionHeartbeat(sessionId) {
  if (!sessionId) return false;
  const now = new Date();
  if (dataSource === 'mongodb') {
    // Throttle writes while still treating any authenticated API request as
    // proof of life. This avoids relying on one client timer for presence.
    const heartbeatCutoff = new Date(now.getTime() - 30_000);
    const active = await UserSession.updateOne({ sessionId, endedAt: null, lastSeenAt: { $lt: heartbeatCutoff } }, { $set: { lastSeenAt: now } });
    if (active.matchedCount > 0) return true;
    if (await UserSession.exists({ sessionId, endedAt: null })) return true;
    const resumed = await UserSession.updateOne({ sessionId, endReason: 'connection_lost' }, { $set: { lastSeenAt: now, endedAt: null, durationSeconds: 0, endReason: null, expiresAt: null } });
    return resumed.matchedCount > 0;
  }
  const session = demoUserSessions.find((item) => item.sessionId === sessionId);
  if (session && (!session.endedAt || session.endReason === 'connection_lost')) { session.lastSeenAt = now; if (session.endReason === 'connection_lost') { session.endedAt = null; session.durationSeconds = 0; session.endReason = null; session.expiresAt = null; } return true; }
  return false;
}

async function ensureUserSessionPresence(user, sessionId, sessionExpiresAt, issuedAt) {
  if (await updateUserSessionHeartbeat(sessionId)) return;
  // Older valid sign-ins may predate session audit rows. Recreate only a
  // missing row; never reopen a session explicitly logged out or replaced.
  const existing = dataSource === 'mongodb'
    ? await UserSession.findOne({ sessionId }).select('sessionId').lean()
    : demoUserSessions.find((item) => item.sessionId === sessionId);
  if (existing) return;
  const now = new Date();
  const issued = Number(issuedAt);
  const loginAt = Number.isFinite(issued) && issued > 0 ? new Date(issued * 1000) : now;
  const record = {
    sessionId,
    userId: String(user.id),
    userName: user.name,
    userEmail: user.email,
    userRole: user.role,
    warehouse: user.warehouse || '',
    loginAt,
    lastSeenAt: now,
    sessionExpiresAt,
    endedAt: null,
    durationSeconds: 0,
    endReason: null,
    expiresAt: null,
  };
  if (dataSource === 'mongodb') {
    try { await UserSession.create(record); }
    catch (error) {
      if (error?.code !== 11000) throw error;
    }
  } else demoUserSessions.unshift(record);
}

async function endUserSession(sessionId, reason, endedAt = new Date()) {
  if (!sessionId) return;
  if (dataSource === 'mongodb') {
    const session = await UserSession.findOne({ sessionId, endedAt: null });
    if (!session) return;
    const closedAt = reason === 'connection_lost' ? new Date(session.lastSeenAt) : endedAt;
    session.endedAt = closedAt; session.durationSeconds = Math.max(0, Math.floor((closedAt.getTime() - session.loginAt.getTime()) / 1000));
    session.endReason = reason; session.expiresAt = new Date(endedAt.getTime() + auditRetentionMs); await session.save();
  } else {
    const session = demoUserSessions.find((item) => item.sessionId === sessionId && !item.endedAt);
    if (!session) return;
    const closedAt = reason === 'connection_lost' ? new Date(session.lastSeenAt) : endedAt;
    session.endedAt = closedAt; session.durationSeconds = Math.max(0, Math.floor((closedAt.getTime() - new Date(session.loginAt).getTime()) / 1000));
    session.endReason = reason; session.expiresAt = new Date(endedAt.getTime() + auditRetentionMs);
  }
}

async function sweepLostSessions() {
  const now = new Date(); const cutoff = new Date(now.getTime() - sessionLostAfterMs);
  if (dataSource === 'mongodb') {
    const stale = await UserSession.find({ endedAt: null, lastSeenAt: { $lt: cutoff } }).limit(500).lean();
    if (stale.length) await UserSession.bulkWrite(stale.map((session) => ({ updateOne: { filter: { sessionId: session.sessionId, endedAt: null, lastSeenAt: { $lt: cutoff } }, update: { $set: { endedAt: session.lastSeenAt, durationSeconds: Math.max(0, Math.floor((session.lastSeenAt.getTime() - session.loginAt.getTime()) / 1000)), endReason: 'connection_lost', expiresAt: new Date(now.getTime() + auditRetentionMs) } } } })));
  } else {
    for (const session of demoUserSessions) if (!session.endedAt && new Date(session.lastSeenAt) < cutoff) await endUserSession(session.sessionId, 'connection_lost', now);
    demoActivityEvents = demoActivityEvents.filter((event) => new Date(event.expiresAt) > now);
    demoUserSessions = demoUserSessions.filter((session) => !session.expiresAt || new Date(session.expiresAt) > now);
  }
}

async function requireAuth(request, response, next) {
  try {
    const token = request.cookies[sessionCookie];
    if (!token) return response.status(401).json({ code: 'AUTH_REQUIRED', error: 'Sign in required.' });
    const { payload } = await jwtVerify(token, sessionKey);
    request.sessionId = payload.jti || '';
    if (dataSource === 'mongodb') {
      const user = await User.findById(payload.sub).select('name phone email role warehouse approved active activeSessionId sessionExpiresAt').lean();
      if (!user?.active || user.approved === false) return response.status(401).json({ code: 'ACCOUNT_INACTIVE', error: 'Account is inactive or awaiting approval.' });
      // Adopt still-valid sessions created before server-side session ownership was introduced.
      if (user.activeSessionId === undefined && request.sessionId && Number(payload.exp) * 1000 > Date.now()) {
        const legacyExpiry = new Date(Number(payload.exp) * 1000);
        const adopted = await User.findOneAndUpdate({ _id: user._id, activeSessionId: { $exists: false } }, { $set: { activeSessionId: request.sessionId, sessionExpiresAt: legacyExpiry } }, { new: true }).select('activeSessionId sessionExpiresAt').lean();
        if (adopted) { user.activeSessionId = adopted.activeSessionId; user.sessionExpiresAt = adopted.sessionExpiresAt; }
        else {
          const latest = await User.findById(user._id).select('activeSessionId sessionExpiresAt').lean();
          user.activeSessionId = latest?.activeSessionId;
          user.sessionExpiresAt = latest?.sessionExpiresAt;
        }
      }
      if (user.activeSessionId !== request.sessionId) return response.status(401).json({ code: 'SESSION_REPLACED', error: 'This account was signed in on another device. Sign in again to continue.' });
      if (!user.sessionExpiresAt || new Date(user.sessionExpiresAt) <= new Date()) {
        await releaseUserSession(String(user._id), request.sessionId);
        await endUserSession(request.sessionId, 'expired');
        return response.status(401).json({ code: 'SESSION_EXPIRED', error: 'Your 12-hour session expired. Sign in again.' });
      }
      request.user = cleanUser(user);
    } else {
      const user = demoUserStore.find((item) => item.id === payload.sub);
      if (!user || user.approved === false || user.active === false) return response.status(401).json({ code: 'ACCOUNT_INACTIVE', error: 'Account is inactive or awaiting approval.' });
      if (user.activeSessionId !== request.sessionId) return response.status(401).json({ code: 'SESSION_REPLACED', error: 'This account was signed in on another device. Sign in again to continue.' });
      if (!user.sessionExpiresAt || new Date(user.sessionExpiresAt) <= new Date()) {
        await releaseUserSession(user.id, request.sessionId);
        await endUserSession(request.sessionId, 'expired');
        return response.status(401).json({ code: 'SESSION_EXPIRED', error: 'Your 12-hour session expired. Sign in again.' });
      }
      request.user = cleanUser(user);
    }
    try {
      await ensureUserSessionPresence(request.user, request.sessionId, new Date(Number(payload.exp) * 1000), payload.iat);
    } catch (presenceError) {
      // Presence is best-effort and must not turn an otherwise valid request
      // into an authentication failure.
      console.warn('Could not refresh user session presence:', presenceError.message);
    }
    return next();
  } catch (error) {
    return response.status(401).json({ code: error?.code === 'ERR_JWT_EXPIRED' ? 'SESSION_EXPIRED' : 'AUTH_REQUIRED', error: error?.code === 'ERR_JWT_EXPIRED' ? 'Your 12-hour session expired. Sign in again.' : 'Your session is invalid. Sign in again.' });
  }
}

function requireManager(request, response, next) {
  if (!canManage(request.user)) return response.status(403).json({ error: 'Store manager access required.' });
  return next();
}

function requireInquiry(request, response, next) {
  if (!canInquire(request.user)) return response.status(403).json({ error: 'Store manager or sales person access required.' });
  return next();
}

function requireAdmin(request, response, next) {
  if (!isAdmin(request.user)) return response.status(403).json({ error: 'Admin access required.' });
  return next();
}

async function getAllProducts() {
  return dataSource === 'mongodb' ? (await Product.find({ active: { $ne: false } }).sort({ sku: 1 }).lean()).map(normalizeProduct) : demoProductStore;
}

async function findProductBySku(sku, session) {
  const normalized = String(sku).trim().toUpperCase();
  if (dataSource === 'mongodb') {
    const query = Product.findOne({ sku: normalized });
    if (session) query.session(session);
    return query;
  }
  return demoProductStore.find((product) => product.sku === normalized);
}

async function invalidateSearchCache(options = {}) {
  localSearchCache.clear();
  invalidateFitmentSearchCache(options);
  if (!redisClient?.isReady) return;
  try { await redisClient.incr(productCacheVersionKey); }
  catch (error) { console.warn('Product cache invalidation failed:', error.message); }
}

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
  if (dataSource !== 'mongodb') {
    demoPackingPhotos = demoPackingPhotos.filter((photo) => photo.keep || !photo.expiresAt || new Date(photo.expiresAt) > new Date());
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

async function findAccessibleOrder(orderId, user) {
  const order = dataSource === 'mongodb' ? await Order.findById(orderId).lean() : demoOrders.find((item) => item.id === orderId);
  if (!order) return null;
  if (!canInquire(user) && (String(order.assignedTo) !== user.id || order.warehouse !== user.warehouse)) return null;
  return order;
}

async function getActivePhotos(filter = {}) {
  const now = new Date();
  if (dataSource === 'mongodb') return PackingPhoto.find({ ...filter, $or: [{ keep: true }, { expiresAt: { $gt: now } }] }).select('-image').sort({ createdAt: -1 }).lean();
  demoPackingPhotos = demoPackingPhotos.filter((photo) => photo.keep || new Date(photo.expiresAt) > now);
  return demoPackingPhotos.filter((photo) => Object.entries(filter).every(([key, value]) => String(photo[key]) === String(value))).sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
}

async function notifyPacker(user, order) {
  if (!pushConfigured) return;
  const subscriptions = dataSource === 'mongodb' ? await PushSubscription.find({ userId: user.id }).lean() : demoPushSubscriptions.filter((entry) => entry.userId === user.id);
  const payload = JSON.stringify({ title: 'New order to pack', body: `${order.orderNumber} · ${order.items.length} item${order.items.length === 1 ? '' : 's'} at ${order.warehouse}`, url: '/?page=Packing', orderId: order.id });
  await Promise.all(subscriptions.map(async (subscription) => {
    try { await webpush.sendNotification({ endpoint: subscription.endpoint, keys: subscription.keys }, payload, { TTL: 60, urgency: 'high' }); }
    catch (error) {
      if (error.statusCode === 404 || error.statusCode === 410) {
        if (dataSource === 'mongodb') await PushSubscription.deleteOne({ _id: subscription._id });
        else demoPushSubscriptions = demoPushSubscriptions.filter((entry) => entry.endpoint !== subscription.endpoint);
      } else console.warn('Packing push notification failed:', error.message);
    }
  }));
}

async function readJsonCache(key) {
  if (!redisClient?.isReady) return null;
  try { const value = await redisClient.get(key); return value ? JSON.parse(value) : null; }
  catch (error) { console.warn('Redis cache read failed:', error.message); return null; }
}

async function writeJsonCache(key, value, ttlSeconds = cacheTtlSeconds) {
  if (!redisClient?.isReady) return;
  try { await redisClient.set(key, JSON.stringify(value), { EX: ttlSeconds }); }
  catch (error) { console.warn('Redis cache write failed:', error.message); }
}

async function getProductCacheVersion() {
  if (!redisClient?.isReady) return 'local';
  try { return (await redisClient.get(productCacheVersionKey)) || '0'; }
  catch (error) { console.warn('Product cache version read failed:', error.message); return 'uncached'; }
}

async function cachedJson(key, ttlSeconds, load) {
  const isSearch = key.startsWith('stockroom:search:');
  const generation = localSearchCache.generation;
  const flightKey = isSearch ? generation + ':' + key : key;
  const local = isSearch ? localSearchCache.get(key) : undefined;
  if (local !== undefined) return { value: local, cached: true };
  const cached = await readJsonCache(key);
  if (cached !== null) {
    if (isSearch && generation === localSearchCache.generation) localSearchCache.set(key, cached, Math.min(ttlSeconds, 15) * 1000);
    return { value: cached, cached: true };
  }
  if (cacheFlights.has(flightKey)) return { value: await cacheFlights.get(flightKey), cached: true };
  const request = (async () => {
    const value = await load();
    if (!isSearch || generation === localSearchCache.generation) {
      await writeJsonCache(key, value, ttlSeconds);
      if (isSearch && generation === localSearchCache.generation) localSearchCache.set(key, value, Math.min(ttlSeconds, 15) * 1000);
    }
    return value;
  })();
  cacheFlights.set(flightKey, request);
  try { return { value: await request, cached: false }; }
  finally { if (cacheFlights.get(flightKey) === request) cacheFlights.delete(flightKey); }
}

function validateProduct(input) {
  if (input.gstRate != null && !isGstRate(input.gstRate)) throw Object.assign(new Error('GST rate must be 5% or 18%.'), { status: 400 });
  const sku = String(input.sku || '').trim().toUpperCase();
  const name = String(input.name || '').trim();
  const brand = String(input.brand || '').trim();
  const carTypeInput = String(input.carType || '').trim();
  const carType = carTypeInput ? ({ diesel: 'Diesel', petrol: 'Petrol', ev: 'EV' })[carTypeInput.toLocaleLowerCase()] : '';
  if (carTypeInput && !carType) throw Object.assign(new Error('Car type must be Diesel, Petrol, or EV.'), { status: 400 });
  if (!sku || !brand) throw Object.assign(new Error('SKU and brand are required.'), { status: 400 });
  const locations = (input.locations || []).map((location) => {
    const rawRack = String(location.rack || '').trim();
    const rack = /^G-\d+[A-E]$/i.test(rawRack) ? rawRack.toUpperCase() : rawRack;
    return {
      warehouse: String(location.warehouse || '').toUpperCase(), rack,
      qty: Number(location.qty ?? 0), reserved: 0,
    };
  });
  for (const location of locations) {
    if (location.warehouse && !['KG', 'SPB', 'BG', 'PB'].includes(location.warehouse)) throw Object.assign(new Error('Unknown warehouse code.'), { status: 400 });
    if (location.rack.length > 120 || /[\u0000-\u001F\u007F<>]/.test(location.rack)) throw Object.assign(new Error(`Invalid location label: ${location.rack || '(blank)'}`), { status: 400 });
    if (!Number.isFinite(location.qty)) throw Object.assign(new Error('Stock quantities are invalid.'), { status: 400 });
  }
  const fitments = Array.isArray(input.vehicleFitment) ? input.vehicleFitment.slice(0, 100).map((item) => ({
    make: String(item.make || '').trim(), model: String(item.model || '').trim(),
    yearFrom: item.yearFrom ? Number(item.yearFrom) : undefined, yearTo: item.yearTo ? Number(item.yearTo) : undefined,
    engine: String(item.engine || '').trim(),
  })) : [];
  const category = String(input.category || 'General').trim().slice(0, 100);
  const oe = Array.isArray(input.oe) ? [...new Set(input.oe.map((item) => String(item).trim().toUpperCase()).filter(Boolean))].slice(0, 50) : [];
  const barcode = String(input.barcode || '').trim() || undefined;
  const normalized = {
    name: name.slice(0, 160), sku, brand, category, carType,
    unit: String(input.unit || 'PCS').trim().toUpperCase().slice(0, 20) || 'PCS',
    vehicleFitment: fitments, oe,
    price: Math.max(0, Number(input.price || 0)), priceIncludesGst: Boolean(input.priceIncludesGst), gstRate: productGstRate(input.gstRate), cost: Math.max(0, Number(input.cost || 0)),
    reorderPoint: Math.max(0, Number(input.reorderPoint || 0)), barcode, locations,
  };
  normalized.searchTerms = productSearchTerms(normalized);
  return normalized;
}

function preserveReservedStock(existing, updated) {
  if (!updated.locations.length) updated.locations = (existing.locations || []).map((location) => ({ warehouse: location.warehouse, rack: location.rack, qty: location.qty, reserved: location.reserved || 0 }));
  for (const oldLocation of existing.locations || []) {
    if (oldLocation.rack !== 'BACKORDER') continue;
    if (!updated.locations.some((location) => location.warehouse === oldLocation.warehouse && location.rack === 'BACKORDER')) {
      updated.locations.push({ warehouse: oldLocation.warehouse, rack: 'BACKORDER', qty: oldLocation.qty, reserved: 0 });
    }
  }
  for (const oldLocation of existing.locations || []) {
    const reserved = Number(oldLocation.reserved || 0);
    if (!reserved) continue;
    const replacement = updated.locations.find((location) => location.warehouse === oldLocation.warehouse && location.rack === oldLocation.rack);
    if (!replacement) throw Object.assign(new Error(`Cannot move ${oldLocation.rack} while ${reserved} units are reserved for an order.`), { status: 409 });
    if (replacement.qty < reserved) throw Object.assign(new Error(`At least ${reserved} units must remain at ${oldLocation.rack} while an order is reserved.`), { status: 409 });
    replacement.reserved = reserved;
  }
  return updated;
}

function createOrderNumber(prefix) {
  const date = new Date().toISOString().slice(0, 10).replaceAll('-', '');
  return `${prefix}-${date}-${randomBytes(2).toString('hex').toUpperCase()}`;
}

function sumAvailable(product, warehouse) {
  return product.locations.filter((location) => !warehouse || location.warehouse === warehouse)
    .reduce((sum, location) => sum + Math.max(0, Number(location.qty || 0) - Number(location.reserved || 0)), 0);
}

function allocateFromProduct(product, quantity, warehouse) {
  const allocations = [];
  let remaining = quantity;
  for (const location of product.locations.filter((item) => item.warehouse === warehouse)) {
    const available = Math.max(0, Number(location.qty || 0) - Number(location.reserved || 0));
    const amount = Math.min(available, remaining);
    if (amount > 0) { allocations.push({ warehouse, rack: location.rack, quantity: amount }); remaining -= amount; }
    if (!remaining) break;
  }
  if (remaining) throw Object.assign(new Error(`${product.sku} does not have enough available stock at ${warehouse}.`), { status: 409 });
  return allocations;
}

function applyOrderReservation(product, item, warehouse, allowZeroStockSales) {
  const netAvailable = Math.max(0, product.locations
    .filter((location) => location.warehouse === warehouse)
    .reduce((sum, location) => sum + Number(location.qty || 0) - Number(location.reserved || 0), 0));
  const reserveQuantity = Math.min(item.quantity, netAvailable);
  const backorderedQuantity = item.quantity - reserveQuantity;
  if (backorderedQuantity > 0 && !allowZeroStockSales) throw Object.assign(new Error(`${item.sku} does not have enough available stock at ${warehouse}.`), { status: 409 });
  const allocations = reserveQuantity ? allocateFromProduct(product, reserveQuantity, warehouse) : [];
  for (const allocation of allocations) {
    const location = product.locations.find((entry) => entry.warehouse === allocation.warehouse && entry.rack === allocation.rack);
    location.reserved += allocation.quantity;
  }
  if (backorderedQuantity > 0) {
    let backorderLocation = product.locations.find((location) => location.warehouse === warehouse && location.rack === 'BACKORDER');
    if (!backorderLocation) {
      backorderLocation = { warehouse, rack: 'BACKORDER', qty: 0, reserved: 0 };
      product.locations.push(backorderLocation);
    }
    backorderLocation.qty -= backorderedQuantity;
  }
  item.allocations = allocations;
  item.backorderedQuantity = backorderedQuantity;
}

function restoreBackorderedStock(product, item, warehouse) {
  const quantity = Number(item.backorderedQuantity || 0);
  if (!quantity) return;
  const location = product.locations.find((entry) => entry.warehouse === warehouse && entry.rack === 'BACKORDER');
  if (!location) return;
  location.qty += quantity;
  if (location.qty === 0) product.locations = product.locations.filter((entry) => entry !== location);
  item.backorderedQuantity = 0;
}

async function reserveOrder(orderId, user, allowZeroStockSales = false) {
  const unreservedSkus = [];
  const session = await mongoose.startSession();
  try {
    let result;
    await session.withTransaction(async () => {
      unreservedSkus.length = 0;
      const order = await Order.findById(orderId).session(session);
      if (!order || order.status !== 'ready_to_pack') throw Object.assign(new Error('This order is no longer waiting to be accepted.'), { status: 409 });
      if (!canManage(user) && (order.assignedTo !== user.id || order.warehouse !== user.warehouse)) throw Object.assign(new Error('You can only accept orders assigned to you at your warehouse.'), { status: 403 });
      for (const item of order.items) {
        if (!item.productId || item.allocations?.length) continue;
        const product = await Product.findById(item.productId).session(session);
        if (!product) { unreservedSkus.push(item.sku); continue; }
        try { applyOrderReservation(product, item, order.warehouse, allowZeroStockSales); }
        catch (error) { if (error.status !== 409) throw error; unreservedSkus.push(item.sku); continue; }
        await product.save({ session });
      }
      if (unreservedSkus.length) order.notes = `Stock was not reserved for unmapped or unavailable items: ${[...new Set(unreservedSkus)].join(', ')}`;
      order.status = 'accepted'; order.assignedTo = user.id; order.assignedName = user.name;
      order.statusHistory.push({ status: 'accepted', userId: user.id, userName: user.name, note: 'Accepted for packing' });
      await order.save({ session }); result = normalizeOrder(order);
    });
    return result;
  } finally { await session.endSession(); }
}

async function createAssignedOrder(orderData, user, allowZeroStockSales, updateCatalogPriceSkus = new Set()) {
  const session = await mongoose.startSession();
  try {
    let result;
    await session.withTransaction(async () => {
      const [order] = await Order.create([orderData], { session });
      for (const item of order.items) {
        const product = await Product.findById(item.productId).session(session);
        if (!product) throw Object.assign(new Error(`Product ${item.sku} no longer exists.`), { status: 409 });
        if (updateCatalogPriceSkus.has(item.sku)) {
          product.price = item.unitPrice;
          product.priceIncludesGst = item.gstIncluded;
          product.gstRate = productGstRate(item.gstRate);
        }
        applyOrderReservation(product, item, order.warehouse, allowZeroStockSales);
        await product.save({ session });
      }
      order.status = 'accepted'; order.assignedTo = user.id; order.assignedName = user.name;
      order.statusHistory.push({ status: 'accepted', userId: user.id, userName: user.name, note: 'Assigned by the store manager for packing' });
      await order.save({ session });
      await recordActivityEvent('sale_created', order, { id: order.createdById, name: order.createdByName, role: order.createdByRole }, session);
      result = normalizeOrder(order);
    });
    return result;
  } finally { await session.endSession(); }
}

function reserveDemoOrder(order, user, allowZeroStockSales = false) {
  const unreservedSkus = [];
  for (const item of order.items) {
    if (item.allocations?.length) continue;
    const product = demoProductStore.find((entry) => entry.sku === item.sku);
    if (!product) { unreservedSkus.push(item.sku); continue; }
    try { applyOrderReservation(product, item, order.warehouse, allowZeroStockSales); }
    catch (error) { if (error.status !== 409) throw error; unreservedSkus.push(item.sku); }
  }
  if (unreservedSkus.length) order.notes = `Stock was not reserved for unmapped or unavailable items: ${[...new Set(unreservedSkus)].join(', ')}`;
  order.status = 'accepted'; order.assignedTo = user.id; order.assignedName = user.name;
  order.statusHistory.push({ status: 'accepted', userId: user.id, userName: user.name, note: 'Accepted for packing', at: new Date() });
  return order;
}

async function updateOrderStatus(orderId, target, user) {
  const transitions = { accepted: ['packing'], packing: ['packed'], packed: ['shipped'], shipped: ['completed'] };
  const session = await mongoose.startSession();
  try {
    let result;
    await session.withTransaction(async () => {
      const order = await Order.findById(orderId).session(session);
      if (!order) throw Object.assign(new Error('Order not found.'), { status: 404 });
      const manager = canManage(user);
      const packer = user.role === 'Packer';
      if (!manager && !packer) throw Object.assign(new Error('Only the assigned warehouse manager or packer can update this order.'), { status: 403 });
      if (manager ? !canManageWarehouse(user, order.warehouse) : (order.assignedTo !== user.id || order.warehouse !== user.warehouse)) throw Object.assign(new Error('You can only update orders assigned to you at your warehouse.'), { status: 403 });
      if (target === 'completed' && !manager) throw Object.assign(new Error('Only a Store Manager or Admin can mark an order complete.'), { status: 403 });
      if (packer && !['packing', 'packed', 'shipped'].includes(target)) throw Object.assign(new Error('Packers can only start packing, mark orders packed, or mark them shipped.'), { status: 403 });
      if (target === 'cancelled') {
        if (['packed', 'shipped', 'completed', 'cancelled'].includes(order.status)) throw Object.assign(new Error('This order cannot be cancelled at its current stage.'), { status: 409 });
        if (order.stockDeductedAt) {
          await restoreDeductedStock(order, session);
          await restoreOrderBackorders(order, session);
        } else if (order.status !== 'pending_approval') {
          if (['accepted', 'packing'].includes(order.status)) {
            await adjustReservations(order, -1, session);
          }
          await restoreOrderBackorders(order, session);
        }
      } else if (!(transitions[order.status] || []).includes(target)) {
        throw Object.assign(new Error(`Cannot move an order from ${order.status} to ${target}.`), { status: 409 });
      }
      if (target === 'packed') { if (!order.stockDeductedAt) await consumeReservedStock(order, session); order.packedBy = user.name; }
      order.status = target;
      order.statusHistory.push({ status: target, userId: user.id, userName: user.name, note: target === 'packed' ? order.stockDeductedAt ? 'Packing completed; stock was deducted at approval' : 'Packing completed; stock deducted' : '' });
      await order.save({ session });
      if (target === 'packed') await recordActivityEvent('order_packed', order, user, session);
      result = normalizeOrder(order);
    });
    return result;
  } finally { await session.endSession(); }
}

async function adjustReservations(order, direction, session) {
  for (const item of order.items) {
    if (!item.productId || !item.allocations?.length) continue;
    const product = await Product.findById(item.productId).session(session);
    if (!product) continue;
    for (const allocation of item.allocations || []) {
      const location = product.locations.find((entry) => entry.warehouse === allocation.warehouse && entry.rack === allocation.rack);
      if (location) location.reserved = Math.max(0, location.reserved + (allocation.quantity * direction));
    }
    await product.save({ session });
  }
}

async function restoreOrderBackorders(order, session) {
  for (const item of order.items) {
    if (!item.productId || !Number(item.backorderedQuantity || 0)) continue;
    const product = await Product.findById(item.productId).session(session);
    if (!product) continue;
    restoreBackorderedStock(product, item, order.warehouse);
    await product.save({ session });
  }
}

async function consumeReservedStock(order, session) {
  for (const item of order.items) {
    if (!item.productId || !item.allocations?.length) continue;
    const product = await Product.findById(item.productId).session(session);
    if (!product) throw Object.assign(new Error(`Product ${item.sku} is missing.`), { status: 409 });
    for (const allocation of item.allocations) {
      const location = product.locations.find((entry) => entry.warehouse === allocation.warehouse && entry.rack === allocation.rack);
      if (!location || location.qty < allocation.quantity || location.reserved < allocation.quantity) throw Object.assign(new Error(`Reserved stock for ${item.sku} changed.`), { status: 409 });
      location.qty -= allocation.quantity; location.reserved -= allocation.quantity;
    }
    await product.save({ session });
  }
}

async function restoreDeductedStock(order, session) {
  for (const item of order.items) {
    if (!item.productId || !item.allocations?.length) continue;
    const product = await Product.findById(item.productId).session(session);
    if (!product) throw Object.assign(new Error(`Product ${item.sku} is missing.`), { status: 409 });
    for (const allocation of item.allocations) {
      const location = product.locations.find((entry) => entry.warehouse === allocation.warehouse && entry.rack === allocation.rack);
      if (!location) throw Object.assign(new Error(`Stock location for ${item.sku} is missing.`), { status: 409 });
      location.qty += allocation.quantity;
    }
    await product.save({ session });
  }
  order.stockDeductedAt = null;
}

function consumeDemoStock(order) {
  for (const item of order.items) {
    const product = demoProductStore.find((entry) => entry.sku === item.sku);
    if (!product) continue;
    for (const allocation of item.allocations || []) {
      const location = product.locations.find((entry) => entry.warehouse === allocation.warehouse && entry.rack === allocation.rack);
      if (location) { location.qty -= allocation.quantity; location.reserved = Math.max(0, Number(location.reserved || 0) - allocation.quantity); }
    }
  }
}

function restoreDemoDeductedStock(order) {
  for (const item of order.items) {
    const product = demoProductStore.find((entry) => entry.sku === item.sku);
    if (!product) continue;
    for (const allocation of item.allocations || []) {
      const location = product.locations.find((entry) => entry.warehouse === allocation.warehouse && entry.rack === allocation.rack);
      if (location) location.qty += allocation.quantity;
    }
  }
  order.stockDeductedAt = null;
}

function cancelDemoReservation(order) {
  for (const item of order.items) {
    const product = demoProductStore.find((entry) => entry.sku === item.sku);
    for (const allocation of item.allocations || []) {
      const location = product?.locations.find((entry) => entry.warehouse === allocation.warehouse && entry.rack === allocation.rack);
      if (location) location.reserved = Math.max(0, Number(location.reserved || 0) - allocation.quantity);
    }
    if (product) restoreBackorderedStock(product, item, order.warehouse);
  }
}

async function getWooConfig() {
  const { wooCommerce: config } = await getIntegrationConfig();
  const { url, consumerKey, consumerSecret } = config;
  if (!url || !consumerKey || !consumerSecret) throw Object.assign(new Error('WooCommerce URL and REST API credentials are not configured.'), { status: 503 });
  return { url, authorization: `Basic ${Buffer.from(`${consumerKey}:${consumerSecret}`).toString('base64')}` };
}

async function wooRequest(path, options = {}) {
  const config = await getWooConfig();
  const response = await fetch(`${config.url}/wp-json/wc/v3/${path}`, {
    ...options, signal: AbortSignal.timeout(20_000),
    headers: { Authorization: config.authorization, Accept: 'application/json', 'Content-Type': 'application/json', ...(options.headers || {}) },
  });
  const result = await response.json().catch(() => null);
  if (!response.ok) throw Object.assign(new Error(`WooCommerce returned ${response.status}: ${result?.message || 'Check the store URL and API key permissions.'}`), { status: 502 });
  return result;
}

async function findWooProductImage(product) {
  try {
    const items = product.wooCommerceId
      ? [await wooRequest(`products/${encodeURIComponent(product.wooCommerceId)}`)]
      : await wooRequest(`products?${new URLSearchParams({ sku: product.sku })}`);
    const normalizedSku = normalizeSearchValue(product.sku);
    const matched = items.find((item) => product.wooCommerceId
      ? Number(item.id) === Number(product.wooCommerceId)
      : normalizeSearchValue(item.sku) === normalizedSku);
    const image = matched?.images?.[0];
    return image?.src ? { src: String(image.src), alt: String(image.alt || matched.name || `${product.brand} ${product.sku}`), productUrl: String(matched.permalink || ''), source: 'WooCommerce' } : null;
  } catch { return null; }
}

async function findSparetoProductImage(product) {
  // Use a verified catalog listing only for MEYLE air filters; validate the exact SKU in the page before using its image.
  if (!/^MEYLE$/i.test(String(product.brand || '').trim()) || !/air\s*filter/i.test(String(product.category || ''))) return null;
  const skuPath = encodeURIComponent(String(product.sku || '').trim());
  const listingUrl = `https://spareto.com/products/meyle-air-filter/${skuPath}`;
  try {
    const page = await fetch(listingUrl, { headers: { 'User-Agent': 'Mozilla/5.0 (compatible; SaraswatiInventory/1.0)', Accept: 'text/html' }, signal: AbortSignal.timeout(10_000) });
    if (!page.ok || !/text\/html/i.test(page.headers.get('content-type') || '')) return null;
    const html = (await page.text()).slice(0, 1_000_000);
    const pageText = html.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, ' ').replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, ' ').replace(/<[^>]+>/g, ' ');
    if (!pageText.toLocaleLowerCase().includes(String(product.sku || '').replace(/\s+/g, '').toLocaleLowerCase())
      && !normalizeSearchValue(pageText).includes(normalizeSearchValue(product.sku))) return null;
    const imageMeta = [...html.matchAll(/<meta\b[^>]*>/gi)].map((match) => match[0]).find((tag) => /property\s*=\s*['"]og:image['"]/i.test(tag));
    const imageMatch = imageMeta?.match(/content\s*=\s*['"]([^'"]+)/i);
    if (!imageMatch?.[1]) return null;
    const imageUrl = new URL(imageMatch[1], listingUrl);
    if (imageUrl.protocol !== 'https:' || !/(^|\.)spareto\.com$/i.test(imageUrl.hostname)) return null;
    return { src: imageUrl.toString(), alt: `${product.brand} ${product.sku} product photo`, productUrl: listingUrl, source: 'Spareto' };
  } catch { return null; }
}

function wcMeta(product, key) { return product.meta_data?.find((entry) => [key, `_${key}`].includes(entry.key))?.value; }

function wooYmmDetails(product) {
  const relevant = /(year|make|model|ymm|fitment|vehicle|engine|trim)/i;
  const displayValue = (value) => {
    if (Array.isArray(value)) return value.map(displayValue).filter(Boolean).join(', ');
    if (value && typeof value === 'object') return Object.entries(value).map(([key, item]) => `${key}: ${displayValue(item)}`).filter((item) => !item.endsWith(': ')).join(' · ');
    return String(value ?? '').trim();
  };
  const details = [];
  for (const attribute of product.attributes || []) {
    if (relevant.test(attribute.name || '')) {
      const value = displayValue(attribute.options || []);
      if (value) details.push(`${attribute.name}: ${value}`);
    }
  }
  for (const entry of product.meta_data || []) {
    if (relevant.test(entry.key || '')) {
      const value = displayValue(entry.value);
      if (value) details.push(`${String(entry.key).replace(/^_+/, '').replaceAll('_', ' ')}: ${value}`);
    }
  }
  return [...new Set(details)].slice(0, 8).map((value) => value.slice(0, 320));
}

function normalizeWooCatalogProduct(item) {
  return { id: item.id, name: item.name, sku: item.sku || '', regularPrice: Number(item.regular_price || 0), salePrice: Number(item.sale_price || 0), status: item.status, stockStatus: item.stock_status, stockQuantity: item.stock_quantity, manageStock: item.manage_stock, permalink: item.permalink || '', image: item.images?.[0] ? { src: item.images[0].src, alt: item.images[0].alt || item.name } : null, ymmDetails: wooYmmDetails(item) };
}

async function wooYmmRequest(path) {
  const { url } = await getWooConfig();
  const response = await fetch(`${url}/wp-json/saraswati/v1/ymm/${path}`, { signal: AbortSignal.timeout(20_000), headers: { Accept: 'application/json' } });
  const result = await response.json().catch(() => null);
  if (!response.ok) throw Object.assign(new Error(response.status === 404 ? 'The YMM data connector is not installed on WordPress yet. Install wordpress/saraswati-ymm-rest.php, then try again.' : `WordPress YMM lookup returned ${response.status}: ${result?.message || 'Check the YMM data connector.'}`), { status: 502 });
  return result;
}


const routeContext = {
  ActivityEvent,
  Order,
  PackingPhoto,
  PaymentLink,
  Product,
  PushSubscription,
  Rack,
  SystemSetting,
  User,
  UserSession,
  addInventoryFilters,
  applyOrderReservation,
  app,
  appDirectory,
  auditRetentionDays,
  auditRetentionMs,
  backblazeConfigured,
  bcrypt,
  cacheTtlSeconds,
  cachedJson,
  canManage,
  canInquire,
  canManageWarehouse,
  cancelDemoReservation,
  restoreDemoDeductedStock,
  claimUserSession,
  cleanUser,
  consumeDemoStock,
  consumeReservedStock,
  consumePasskeyChallenge,
  createAssignedOrder,
  createHash,
  createHmac,
  createOrderNumber,
  createUserSession,
  dataSource,
  deleteBackblazeMedia,
  demoActivityEvents,
  demoMatchesInventoryFilters,
  demoOrders,
  demoPackingPhotos,
  demoPaymentLinks,
  demoProductStore,
  demoPushSubscriptions,
  demoRackStore,
  demoSystemSettings,
  demoUserSessions,
  demoUserStore,
  downloadBackblazeMedia,
  endUserSession,
  escapeRegex,
  express,
  findAccessibleOrder,
  findPasskeyByCredentialId,
  findProductBySku,
  findSparetoProductImage,
  findWooProductImage,
  fitmentResearchCache,
  flexibleSearchRegex,
  generateAuthenticationOptions,
  generateRegistrationOptions,
  getActivePhotos,
  getIntegrationConfig,
  getProductCacheVersion,
  gstRate,
  invalidateSearchCache,
  ipKeyGenerator,
  isAdmin,
  listPasskeysForUser,
  loadSystemSettings,
  maximumVideoBytes,
  money,
  mongoose,
  nextDemoProductNumber,
  normalizeOrder,
  normalizeProduct,
  normalizeSearchValue,
  normalizeWooCatalogProduct,
  notifyPacker,
  passkeyFlowCookie,
  passkeyFlowId,
  passkeyRelyingParty,
  path,
  photoImageBuffer,
  photoMetadata,
  photoRetentionMs,
  preferredPartSearchDomains,
  preserveReservedStock,
  prioritizePartSearchSources,
  productLabel,
  productQueryCacheSeconds,
  productSearchQueryTerms,
  productSearchTerms,
  production,
  publicIntegrationSettings,
  pushConfigured,
  randomBytes,
  rateLimit,
  recordActivityEvent,
  recordPartSearchEvent,
  redisClient,
  releaseUserSession,
  removePasskeyForUser,
  requireAdmin,
  requireAuth,
  requireManager,
  requireInquiry,
  reserveDemoOrder,
  reserveOrder,
  reserveProductNumbers,
  savePasskeyForUser,
  sessionCookie,
  sessionLifetimeMs,
  signSession,
  storePasskeyChallenge,
  sweepLostSessions,
  timingSafeEqual,
  updateOrderStatus,
  updatePasskeyCounter,
  updateUserSessionHeartbeat,
  uploadBackblazeMedia,
  validateMediaSignature,
  validateProduct,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
  vinPartResearchCache,
  wcMeta,
  wooRequest,
  wooYmmRequest
};

Object.defineProperties(routeContext, {
  dataSource: { enumerable: true, get: () => dataSource },
  redisClient: { enumerable: true, get: () => redisClient },
  demoProductStore: { enumerable: true, get: () => demoProductStore, set: (value) => { demoProductStore = value; } },
  demoUserStore: { enumerable: true, get: () => demoUserStore, set: (value) => { demoUserStore = value; } },
  demoOrders: { enumerable: true, get: () => demoOrders, set: (value) => { demoOrders = value; } },
  demoPaymentLinks: { enumerable: true, get: () => demoPaymentLinks, set: (value) => { demoPaymentLinks = value; } },
  demoRackStore: { enumerable: true, get: () => demoRackStore, set: (value) => { demoRackStore = value; } },
  demoPackingPhotos: { enumerable: true, get: () => demoPackingPhotos, set: (value) => { demoPackingPhotos = value; } },
  demoPushSubscriptions: { enumerable: true, get: () => demoPushSubscriptions, set: (value) => { demoPushSubscriptions = value; } },
  demoActivityEvents: { enumerable: true, get: () => demoActivityEvents, set: (value) => { demoActivityEvents = value; } },
  demoUserSessions: { enumerable: true, get: () => demoUserSessions, set: (value) => { demoUserSessions = value; } },
  demoSystemSettings: { enumerable: true, get: () => demoSystemSettings, set: (value) => { demoSystemSettings = value; } },
});

registerSystemRoutes(routeContext);
registerAuthRoutes(routeContext);
registerInventoryRoutes(routeContext);
registerFitmentRoutes(routeContext);
registerLocalFitmentRoutes(routeContext);
registerProductManagementRoutes(routeContext);
registerSalesRoutes(routeContext);
registerPackingRoutes(routeContext);
registerIntegrationRoutes(routeContext);

app.use((error, _request, response, _next) => {
  if (error?.code === 11000) return response.status(409).json({ error: 'A record with that SKU, barcode or order number already exists.' });
  console.error('API request failed:', error);
  response.status(error.status || 500).json({ error: error.status ? error.message : 'The request could not be completed.' });
});

let server;
let sessionSweepTimer;
let mediaSweepTimer;
async function start() {
  if (!process.env.MONGODB_URI) throw new Error('MONGODB_URI is required. Demo inventory is disabled.');
  if (process.env.MONGODB_URI) {
    await mongoose.connect(process.env.MONGODB_URI, { serverSelectionTimeoutMS: 8000, autoIndex: !production }); dataSource = 'mongodb';
    const mediaCollection = mongoose.connection.collection(PackingPhoto.collection.collectionName);
    const mediaIndexes = await mediaCollection.indexes().catch((error) => error.codeName === 'NamespaceNotFound' ? [] : Promise.reject(error));
    const oldTtlIndex = mediaIndexes.find((index) => index.key?.expiresAt === 1 && index.expireAfterSeconds !== undefined);
    if (oldTtlIndex) await mediaCollection.dropIndex(oldTtlIndex.name);
    await Promise.all([Product.createIndexes(), ProductCounter.createIndexes(), User.createIndexes(), Order.createIndexes(), PaymentLink.createIndexes(), Rack.createIndexes(), SystemSetting.createIndexes(), PackingPhoto.createIndexes(), PushSubscription.createIndexes(), ActivityEvent.createIndexes(), UserSession.createIndexes(), PasskeyCredential.createIndexes(), PasskeyChallenge.createIndexes()]);
    if (process.env.BOOTSTRAP_ADMIN_EMAIL && process.env.BOOTSTRAP_ADMIN_PASSWORD) {
      const email = process.env.BOOTSTRAP_ADMIN_EMAIL.toLowerCase();
      if (!(await User.exists({ email }))) {
        if (process.env.BOOTSTRAP_ADMIN_PASSWORD.length < 12) throw new Error('The bootstrap admin password must be at least 12 characters when creating the initial admin.');
        await User.create({ name: process.env.BOOTSTRAP_ADMIN_NAME || 'System Admin', email, role: 'Admin', passwordHash: await bcrypt.hash(process.env.BOOTSTRAP_ADMIN_PASSWORD, 12) });
      }
    }
    console.info('Connected to MongoDB.');
  }
  await sweepExpiredPackingMedia().catch((error) => console.warn('Packing media cleanup deferred:', error.message));
  mediaSweepTimer = setInterval(() => sweepExpiredPackingMedia().catch((error) => console.warn('Packing media cleanup failed; will retry:', error.message)), 60_000);
  mediaSweepTimer.unref();
  await sweepLostSessions();
  sessionSweepTimer = setInterval(() => sweepLostSessions().catch((error) => console.warn('Session cleanup failed:', error.message)), 60_000);
  sessionSweepTimer.unref();
  if (process.env.REDIS_URL) {
    redisClient = createClient({ url: process.env.REDIS_URL }); redisClient.on('error', (error) => console.error('Redis connection error:', error.message)); await redisClient.connect(); console.info('Connected to Redis.');
  }
  if (dataSource === 'demo') console.info('MONGODB_URI is unset; demo records are held in server memory.');
  server = app.listen(port, host, () => console.info(`Stockroom API listening on http://${host}:${port}`));
}

async function shutdown(signal) {
  console.info(`Received ${signal}; shutting down.`);
  if (sessionSweepTimer) clearInterval(sessionSweepTimer);
  if (mediaSweepTimer) clearInterval(mediaSweepTimer);
  if (server) await new Promise((resolve) => server.close(resolve));
  if (redisClient?.isOpen) await redisClient.quit(); if (mongoose.connection.readyState) await mongoose.disconnect(); process.exit(0);
}
process.on('SIGINT', () => shutdown('SIGINT')); process.on('SIGTERM', () => shutdown('SIGTERM'));
start().catch((error) => { console.error('Stockroom API failed to start:', error.message); process.exit(1); });
