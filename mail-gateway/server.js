'use strict';

const crypto = require('crypto');
const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '..', '.env') });

const express = require('express');

const { createMessageStore } = require('./db');
const { createImapPoller } = require('./poller');

function base64url(input) {
    return Buffer.from(input).toString('base64url');
}

function signToken(payload, secret) {
    const encodedPayload = base64url(JSON.stringify(payload));
    const signature = crypto
        .createHmac('sha256', secret)
        .update(encodedPayload)
        .digest('base64url');
    return `${encodedPayload}.${signature}`;
}

function verifyToken(token, secret) {
    const [encodedPayload, signature] = String(token || '').split('.');
    if (!encodedPayload || !signature) {
        return null;
    }

    const expected = crypto
        .createHmac('sha256', secret)
        .update(encodedPayload)
        .digest('base64url');

    const providedBuffer = Buffer.from(signature);
    const expectedBuffer = Buffer.from(expected);
    if (providedBuffer.length !== expectedBuffer.length || !crypto.timingSafeEqual(providedBuffer, expectedBuffer)) {
        return null;
    }

    try {
        const payload = JSON.parse(Buffer.from(encodedPayload, 'base64url').toString('utf8'));
        if (Number(payload.exp || 0) <= Date.now()) {
            return null;
        }
        return payload;
    } catch (_) {
        return null;
    }
}

function createApp(options = {}) {
    const app = express();
    const store = options.store || createMessageStore({ dbPath: options.dbPath });
    const adminPassword = String(options.adminPassword || process.env.MAIL_GATEWAY_ADMIN_PASSWORD || '').trim();
    const tokenSecret = String(
        options.tokenSecret
        || process.env.MAIL_GATEWAY_TOKEN_SECRET
        || crypto.createHash('sha256').update(`mail-gateway:${process.cwd()}`).digest('hex')
    );
    const tokenTtlMs = Number(options.tokenTtlMs || process.env.MAIL_GATEWAY_TOKEN_TTL_MS || 24 * 60 * 60 * 1000);

    app.use(express.json({ limit: '1mb' }));

    function requireAuth(req, res, next) {
        const header = String(req.headers.authorization || '');
        const match = header.match(/^Bearer\s+(.+)$/i);
        const payload = match ? verifyToken(match[1], tokenSecret) : null;
        if (!payload) {
            res.status(401).json({ success: false, error: 'Unauthorized' });
            return;
        }
        req.auth = payload;
        next();
    }

    app.get('/api/health', (_req, res) => {
        res.json({
            success: true,
            ok: true,
            service: 'mail-gateway',
            dbPath: store.dbPath
        });
    });

    app.post('/api/login', (req, res) => {
        if (!adminPassword) {
            res.status(500).json({
                success: false,
                error: 'MAIL_GATEWAY_ADMIN_PASSWORD is not configured'
            });
            return;
        }

        const password = String(req.body?.password || '');
        if (password !== adminPassword) {
            res.status(401).json({ success: false, error: 'Invalid password' });
            return;
        }

        res.json({
            success: true,
            token: signToken({
                sub: 'admin',
                iat: Date.now(),
                exp: Date.now() + tokenTtlMs
            }, tokenSecret)
        });
    });

    app.get('/api/admin/all-messages', requireAuth, (req, res) => {
        res.json({
            success: true,
            messages: store.listMessages(req.query.limit)
        });
    });

    app.get('/api/admin/access-deactivated-messages', requireAuth, (_req, res) => {
        res.json({
            success: true,
            messages: []
        });
    });

    app.use((err, _req, res, _next) => {
        console.error(`❌ [mail-gateway] ${err.stack || err.message || err}`);
        res.status(500).json({
            success: false,
            error: err.message || 'Internal Server Error'
        });
    });

    app.locals.store = store;
    return app;
}

function startServer() {
    const app = createApp();
    const store = app.locals.store;
    const port = Number(process.env.MAIL_GATEWAY_PORT || 4010);
    const poller = createImapPoller({ store });

    const server = app.listen(port, '127.0.0.1', () => {
        console.log(`📨 [mail-gateway] listening on http://127.0.0.1:${port}`);
        poller.start();
    });

    function shutdown(signal) {
        console.log(`📨 [mail-gateway] shutting down (${signal})`);
        poller.stop();
        server.close(() => {
            store.close();
            process.exit(0);
        });
    }

    process.on('SIGINT', shutdown);
    process.on('SIGTERM', shutdown);
}

if (require.main === module) {
    startServer();
}

module.exports = {
    createApp,
    signToken,
    verifyToken,
    startServer
};
