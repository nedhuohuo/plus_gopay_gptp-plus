'use strict';

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { Readable, Writable } = require('stream');
const test = require('node:test');

const { createMessageStore } = require('../mail-gateway/db');
const { createApp } = require('../mail-gateway/server');
const { extractOpenAiVerificationCode } = require('../mail-gateway/poller');

function invokeJson(app, method, url, options = {}) {
    return new Promise((resolve, reject) => {
        const body = options.body === undefined ? '' : JSON.stringify(options.body);
        const req = new Readable({
            read() {}
        });
        req.method = method;
        req.url = url;
        const headers = {
            host: '127.0.0.1',
            'content-type': 'application/json',
            'content-length': Buffer.byteLength(body),
            ...(options.headers || {})
        };
        req.headers = Object.fromEntries(
            Object.entries(headers).map(([key, value]) => [String(key).toLowerCase(), value])
        );

        const chunks = [];
        const res = new Writable({
            write(chunk, _encoding, callback) {
                chunks.push(Buffer.from(chunk));
                callback();
            }
        });
        res.statusCode = 200;
        res.headers = {};
        res.setHeader = (name, value) => {
            res.headers[String(name).toLowerCase()] = value;
        };
        res.getHeader = (name) => res.headers[String(name).toLowerCase()];
        res.removeHeader = (name) => {
            delete res.headers[String(name).toLowerCase()];
        };
        res.end = (chunk) => {
            if (chunk) {
                chunks.push(Buffer.from(chunk));
            }
            const text = Buffer.concat(chunks).toString('utf8');
            resolve({
                status: res.statusCode,
                headers: res.headers,
                body: text ? JSON.parse(text) : null
            });
        };

        app.handle(req, res, reject);
        req.push(body);
        req.push(null);
    });
}

test('mail gateway exposes login and all-messages APIs compatible with registration flow', async () => {
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mail-gateway-'));
    const dbPath = path.join(tempDir, 'messages.sqlite');
    const store = createMessageStore({ dbPath });

    try {
        store.upsertMessage({
            source: 'test',
            sourceId: 'msg-1',
            targetEmail: 'user@example.com',
            service: 'ChatGPT',
            subject: 'Your OpenAI verification code',
            code: '123456',
            receivedAt: '2026-05-11T09:30:00.000Z',
            rawFrom: 'OpenAI <noreply@tm.openai.com>',
            rawTo: 'user@example.com',
            textSnippet: 'Your OpenAI verification code is 123456.'
        });

        const app = createApp({
            store,
            adminPassword: 'admin-pass',
            tokenSecret: 'test-secret'
        });

        const health = await invokeJson(app, 'GET', '/api/health');
        assert.equal(health.status, 200);
        assert.equal(health.body.ok, true);

        const unauthorized = await invokeJson(app, 'GET', '/api/admin/all-messages?limit=15');
        assert.equal(unauthorized.status, 401);

        const login = await invokeJson(app, 'POST', '/api/login', {
            body: { password: 'admin-pass' }
        });
        assert.equal(login.status, 200);
        assert.match(login.body.token, /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/);

        const messages = await invokeJson(app, 'GET', '/api/admin/all-messages?limit=15', {
            headers: {
                Authorization: `Bearer ${login.body.token}`
            }
        });
        assert.equal(messages.status, 200);
        assert.equal(Array.isArray(messages.body.messages), true);
        assert.equal(messages.body.messages.length, 1);
        assert.deepEqual(
            {
                targetEmail: messages.body.messages[0].targetEmail,
                service: messages.body.messages[0].service,
                subject: messages.body.messages[0].subject,
                code: messages.body.messages[0].code,
                receivedAt: messages.body.messages[0].receivedAt
            },
            {
                targetEmail: 'user@example.com',
                service: 'ChatGPT',
                subject: 'Your OpenAI verification code',
                code: '123456',
                receivedAt: '2026-05-11T09:30:00.000Z'
            }
        );
    } finally {
        store.close();
        fs.rmSync(tempDir, { recursive: true, force: true });
    }
});

test('mail gateway extracts OpenAI verification codes from mail content', () => {
    assert.equal(
        extractOpenAiVerificationCode({
            subject: 'Your OpenAI verification code',
            text: 'Use 987654 to verify your email address.'
        }),
        '987654'
    );

    assert.equal(
        extractOpenAiVerificationCode({
            subject: 'Welcome',
            text: 'Nothing useful here.'
        }),
        ''
    );
});
