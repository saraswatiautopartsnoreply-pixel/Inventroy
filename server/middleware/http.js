import { developmentTunnelBoundaryOptions, paymentBoundaryMiddleware, paymentHostNames } from '../../shared/public-payment-boundary.js';

export function configureHttpMiddleware(app, { express, helmet, cookieParser, rateLimit, ipKeyGenerator, createHash, sessionCookie }) {
  app.disable('x-powered-by');
  app.use(helmet({ contentSecurityPolicy: { directives: { imgSrc: ["'self'", 'data:', 'https:'] } } }));
  const production = process.env.NODE_ENV === 'production';
  app.use(paymentBoundaryMiddleware(paymentHostNames(process.env), production ? { cloudflareAsPublic: false } : developmentTunnelBoundaryOptions(process.env, true)));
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
}

export function registerErrorHandler(app) {
  app.use((error, _request, response, _next) => {
    if (error?.code === 11000) {
      const field = Object.keys(error.keyPattern || {})[0];
      const message = field === 'nameKey' ? 'A party account with this name already exists.'
        : field === 'identityKey' ? 'A party account with this name and GSTIN already exists.'
        : field === 'requestId' || field === 'reversesId' ? 'This posting has already been recorded or reversed.'
          : 'A record with that SKU, barcode or reference already exists.';
      return response.status(409).json({ error: message });
    }
    console.error('API request failed:', error);
    response.status(error.status || 500).json({ error: error.status ? error.message : 'The request could not be completed.' });
  });
}
