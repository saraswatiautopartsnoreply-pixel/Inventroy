export function configureHttpMiddleware(app, { express, helmet, cookieParser, rateLimit, ipKeyGenerator, createHash, sessionCookie }) {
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
}

export function registerErrorHandler(app) {
  app.use((error, _request, response, _next) => {
    if (error?.code === 11000) return response.status(409).json({ error: 'A record with that SKU, barcode or order number already exists.' });
    console.error('API request failed:', error);
    response.status(error.status || 500).json({ error: error.status ? error.message : 'The request could not be completed.' });
  });
}
