'use strict';

const assert = require('assert');
const test = require('node:test');

const modulePath = require.resolve('../imap-auth');

function loadFreshImapAuth() {
    delete require.cache[modulePath];
    return require('../imap-auth');
}

test('missing IMAP_ADMIN_PASSWORD throws config error and blocks IMAP auth flow', async () => {
    const previous = process.env.IMAP_ADMIN_PASSWORD;
    delete process.env.IMAP_ADMIN_PASSWORD;

    try {
        const imapAuth = loadFreshImapAuth();
        await assert.rejects(
            () => imapAuth.getImapAuthHeaders(false),
            (error) => {
                assert.equal(error.code, 'IMAP_CONFIG_MISSING');
                assert.match(String(error.message || ''), /IMAP_ADMIN_PASSWORD/);
                return true;
            }
        );
    } finally {
        if (previous === undefined) {
            delete process.env.IMAP_ADMIN_PASSWORD;
        } else {
            process.env.IMAP_ADMIN_PASSWORD = previous;
        }
    }
});

test('formatHttpErrorDetails includes status and response payload summary', () => {
    const previous = process.env.IMAP_ADMIN_PASSWORD;
    delete process.env.IMAP_ADMIN_PASSWORD;

    try {
        const imapAuth = loadFreshImapAuth();
        assert.equal(typeof imapAuth.formatHttpErrorDetails, 'function');

        const text = imapAuth.formatHttpErrorDetails({
            message: 'Request failed with status code 403',
            response: {
                status: 403,
                data: { error: 'Forbidden', reason: 'missing privilege' }
            }
        });

        assert.match(text, /HTTP 403/);
        assert.match(text, /body=/);
        assert.match(text, /Forbidden/);
    } finally {
        if (previous === undefined) {
            delete process.env.IMAP_ADMIN_PASSWORD;
        } else {
            process.env.IMAP_ADMIN_PASSWORD = previous;
        }
    }
});

test('IMAP_API_BASE overrides admin API URLs', () => {
    const previousBase = process.env.IMAP_API_BASE;
    const previousPassword = process.env.IMAP_ADMIN_PASSWORD;
    process.env.IMAP_API_BASE = 'http://127.0.0.1:4010/';
    process.env.IMAP_ADMIN_PASSWORD = 'test-password';

    try {
        const imapAuth = loadFreshImapAuth();
        assert.equal(imapAuth.getImapApiBase(), 'http://127.0.0.1:4010');
        assert.equal(
            imapAuth.getImapAdminUrl('/api/admin/all-messages?limit=15'),
            'http://127.0.0.1:4010/api/admin/all-messages?limit=15'
        );
    } finally {
        if (previousBase === undefined) {
            delete process.env.IMAP_API_BASE;
        } else {
            process.env.IMAP_API_BASE = previousBase;
        }
        if (previousPassword === undefined) {
            delete process.env.IMAP_ADMIN_PASSWORD;
        } else {
            process.env.IMAP_ADMIN_PASSWORD = previousPassword;
        }
    }
});
