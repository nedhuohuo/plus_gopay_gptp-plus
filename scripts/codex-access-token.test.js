'use strict';

const assert = require('assert');
const Module = require('module');
const test = require('node:test');

const originalLoad = Module._load;
const storeCalls = [];
const forkCalls = [];

class FakeChild {
    constructor() {
        this.pid = 12345;
        this.killed = false;
        this.stdout = { on: () => {} };
        this.stderr = { on: () => {} };
        this._handlers = {};
    }

    on(event, handler) {
        this._handlers[event] = handler;
    }

    kill() {
        this.killed = true;
        if (this._handlers.close) {
            setImmediate(() => this._handlers.close(0, 'SIGKILL'));
        }
    }
}

Module._load = function patchedLoad(request, parent, isMain) {
    if (request === './mysql-store') {
        return {
            async getEmailSourceConfig() {
                return 'random';
            },
            async getAppConfigValue(_key, fallback) {
                return fallback;
            },
            async upsertReadySessionProduct(email, token) {
                storeCalls.push({ email, token });
            }
        };
    }
    if (request === './codex-verify') {
        return {
            async verifyCodexCloudEligibility() {
                return { ok: true };
            }
        };
    }
    if (request === './imap-auth') {
        return {
            getImapAuthHeaders: async () => ({}),
            forceRefreshImapToken: async () => 'token'
        };
    }
    if (request === './runtime-log') {
        return {
            push() {}
        };
    }
    if (request === 'child_process') {
        return {
            fork(script, args, options) {
                forkCalls.push({ script, args, options });
                const child = new FakeChild();
                setImmediate(() => {
                    child._handlers.message({
                        type: 'result',
                        result: {
                            email: 'Codex.User@Example.COM',
                            accessToken: 'full-access-token'
                        }
                    });
                    child._handlers.close(0, null);
                });
                return child;
            }
        };
    }
    return originalLoad.call(this, request, parent, isMain);
};

test.after(() => {
    Module._load = originalLoad;
});

test('startCodexAccessToken returns full access token and stores product asset', async () => {
    const { startCodexAccessToken } = require('../product_activator');
    assert.equal(typeof startCodexAccessToken, 'function');

    storeCalls.length = 0;
    forkCalls.length = 0;
    const progress = [];

    const result = await startCodexAccessToken((payload) => progress.push(payload), {
        jobKey: 'one-click-token-test'
    });

    assert.deepEqual(result, {
        success: true,
        email: 'Codex.User@Example.COM',
        accessToken: 'full-access-token'
    });
    assert.deepEqual(storeCalls, [
        {
            email: 'Codex.User@Example.COM',
            token: 'full-access-token'
        }
    ]);
    assert.equal(forkCalls.length, 1);
    assert.equal(progress.at(-1).progress, 100);
    assert.equal(progress.at(-1).accessToken, 'full-access-token');
});
