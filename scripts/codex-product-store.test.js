'use strict';

const assert = require('assert');
const Module = require('module');
const test = require('node:test');

const originalLoad = Module._load;
const executeCalls = [];

Module._load = function patchedLoad(request, parent, isMain) {
    if (request === 'mysql2/promise') {
        return {
            createPool() {
                return {
                    async execute(sql, params) {
                        executeCalls.push({ sql, params });
                        return [{ affectedRows: 1 }];
                    },
                    async query() {
                        return [[]];
                    },
                    async getConnection() {
                        throw new Error('transaction not expected in this test');
                    }
                };
            }
        };
    }
    return originalLoad.call(this, request, parent, isMain);
};

const store = require('../mysql-store');

test.after(() => {
    Module._load = originalLoad;
});

test('upsertReadySessionProduct stores a Codex registration as a normal exportable product', async () => {
    assert.equal(typeof store.upsertReadySessionProduct, 'function');

    executeCalls.length = 0;
    await store.upsertReadySessionProduct(' Codex.User@Example.COM ', ' session-token ');

    assert.equal(executeCalls.length, 1);
    assert.match(executeCalls[0].sql, /INSERT INTO product_assets/i);
    assert.match(executeCalls[0].sql, /status/i);
    assert.match(executeCalls[0].sql, /正常/);
    assert.deepEqual(executeCalls[0].params, ['codex.user@example.com', 'session-token']);
});
