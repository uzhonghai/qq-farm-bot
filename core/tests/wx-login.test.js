const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { EventEmitter } = require('node:events');

const { WxLoginService, registerAppStoreGuid } = require('../dist/services/wx-login/service');

function parseClientWsFrame(buf) {
    assert.ok(buf.length >= 6);
    const fin = (buf[0] & 0x80) !== 0;
    const opcode = buf[0] & 0x0F;
    const masked = (buf[1] & 0x80) !== 0;
    assert.equal(fin, true);
    assert.equal(masked, true);
    let len = buf[1] & 0x7F;
    let offset = 2;
    if (len === 126) {
        len = buf.readUInt16BE(2);
        offset = 4;
    }
    const mask = buf.subarray(offset, offset + 4);
    offset += 4;
    const payload = Buffer.from(buf.subarray(offset, offset + len));
    for (let i = 0; i < payload.length; i++) {
        payload[i] ^= mask[i & 3];
    }
    return { opcode, payload };
}

function createFakeTlsConnector(onPing) {
    return (connectOptions) => {
        const socket = new EventEmitter();
        let upgraded = false;
        let received = Buffer.alloc(0);

        socket.destroyed = false;
        socket.destroy = () => {
            socket.destroyed = true;
        };
        socket.write = (data) => {
            const chunk = Buffer.isBuffer(data) ? data : Buffer.from(data);
            received = Buffer.concat([received, chunk]);
            if (!upgraded) {
                const headerEnd = received.indexOf('\r\n\r\n');
                if (headerEnd === -1) return true;
                const reqText = received.subarray(0, headerEnd).toString('latin1');
                received = received.subarray(headerEnd + 4);
                assert.match(reqText, /^GET \/pcyyb\/subscribe HTTP\/1\.1\r\n/);
                assert.match(reqText, /User-Agent: [^\r\n]*YYBAppClient\/5\.10\.8200\.6949/i);
                const keyMatch = /Sec-WebSocket-Key:\s*([^\r\n]+)/i.exec(reqText);
                assert.ok(keyMatch);
                const accept = crypto
                    .createHash('sha1')
                    .update(`${keyMatch[1].trim()}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`)
                    .digest('base64');
                upgraded = true;
                socket.emit('data', Buffer.from(
                    `HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`,
                    'latin1',
                ));
                return true;
            }
            if (received.length >= 6) {
                const frame = parseClientWsFrame(received);
                received = Buffer.alloc(0);
                onPing(socket, frame, connectOptions);
            }
            return true;
        };

        queueMicrotask(() => socket.emit('secureConnect'));
        return socket;
    };
}

test('registerAppStoreGuid upgrades over TLS WebSocket, sends PING payload, and resolves on PONG', async () => {
    const guid = '0123456789abcdef0123456789abcdef';
    let capturedFrame = null;
    let capturedConnect = null;

    await registerAppStoreGuid(guid, {
        connect: createFakeTlsConnector((socket, frame, connectOptions) => {
            if (frame.opcode === 0x09) {
                capturedFrame = frame;
                capturedConnect = connectOptions;
                const pongPayload = Buffer.from('this is a pong from me', 'utf8');
                const pongFrame = Buffer.concat([
                    Buffer.from([0x8A, pongPayload.length]),
                    pongPayload,
                ]);
                socket.emit('data', pongFrame);
            }
        }),
    });

    assert.equal(capturedConnect.host, 'yybadaccessuse.3g.qq.com');
    assert.equal(capturedConnect.port, 443);
    assert.equal(capturedFrame.opcode, 0x09);
    assert.deepEqual(JSON.parse(capturedFrame.payload.toString('utf8')), { guid, type: 2 });
});

test('registerAppStoreGuid rejects when server closes before PONG', async () => {
    const guid = 'fedcba9876543210fedcba9876543210';

    await assert.rejects(
        () => registerAppStoreGuid(guid, {
            connect: createFakeTlsConnector((socket, frame) => {
                if (frame.opcode === 0x09) {
                    socket.emit('close');
                }
            }),
        }),
        /WeChat client GUID registration did not receive pong/,
    );
});

test('registerAppStoreGuid rejects invalid guid format', async () => {
    await assert.rejects(
        () => registerAppStoreGuid('NOT-A-VALID-GUID'),
        /WeChat authorization state is invalid/,
    );
});

test('WeChat createQrSession registers 32-hex guid and aligns state, Cookie, UA, and Referer', async () => {
    const originalFetch = globalThis.fetch;
    const calls = [];
    let registeredGuid = null;

    globalThis.fetch = async (url, init = {}) => {
        calls.push({ url: String(url), init });
        if (calls.length === 1) {
            return {
                status: 200,
                headers: new Headers(),
                arrayBuffer: async () => Buffer.from('<img src="/connect/qrcode/test-uuid-123" />'),
            };
        }
        return {
            status: 200,
            headers: new Headers(),
            arrayBuffer: async () => Buffer.from('fake-qr-bytes'),
        };
    };

    try {
        const service = new WxLoginService({
            registerGuid: async (guid) => {
                registeredGuid = guid;
            },
        });
        const { session, qr } = await service.createQrSession();

        assert.match(registeredGuid, /^[0-9a-f]{32}$/);
        assert.equal(session.guid, registeredGuid);
        assert.equal(session.cookies.get('guid'), registeredGuid);
        assert.equal(session.uuid, 'test-uuid-123');
        assert.equal(qr.toString('utf8'), 'fake-qr-bytes');

        assert.equal(calls.length, 2);
        const qrConnectUrl = new URL(calls[0].url);
        assert.equal(qrConnectUrl.searchParams.get('appid'), 'wxd44977328b36e647');
        assert.equal(qrConnectUrl.searchParams.get('state'), registeredGuid);
        assert.match(calls[0].init.headers.get('User-Agent'), /YYBAppClient\/5\.10\.8200\.6949/);
        assert.equal(calls[0].init.headers.get('Cookie'), `guid=${registeredGuid}`);
        assert.equal(calls[1].init.headers.get('Referer'), 'https://open.weixin.qq.com/');
    }
    finally {
        globalThis.fetch = originalFetch;
    }
});

test('WeChat confirm sends AppStore headers, unquotes scope cookie, and uses guid for state and Ual-Access-Guid', async () => {
    const originalFetch = globalThis.fetch;
    const calls = [];
    const guid = 'abcdef0123456789abcdef0123456789';

    globalThis.fetch = async (url, init = {}) => {
        calls.push({ url: String(url), init });
        if (calls.length === 1) {
            const headers = new Headers();
            headers.append('set-cookie', 'openid=openid-value; Path=/');
            headers.append('set-cookie', 'accesstoken="access-token-value"; Path=/');
            headers.append('set-cookie', 'scope="snsapi_login,snsapi_runtime_pcsdk"; Path=/');
            return {
                status: 200,
                headers,
                arrayBuffer: async () => Buffer.from('{}'),
            };
        }
        if (calls.length === 2) {
            return {
                status: 200,
                headers: new Headers(),
                arrayBuffer: async () => Buffer.from(JSON.stringify({
                    code: 0,
                    ext_info: { list_s: { login_buffer: { value: ['login-buffer'] } } },
                })),
            };
        }
        return {
            status: 200,
            headers: new Headers(),
            arrayBuffer: async () => Buffer.from(JSON.stringify({
                code: 0,
                nick_name: 'wechat-nickname',
            })),
        };
    };

    try {
        const session = {
            cookies: new Map([['guid', guid]]),
            uuid: 'uuid',
            guid,
            oauthCode: 'oauth-code',
        };

        const result = await new WxLoginService().confirm(session);
        assert.deepEqual(result, { openid: 'openid-value', loginBuffer: 'login-buffer' });
        assert.equal(session.nickname, 'wechat-nickname');

        const callbackUrl = new URL(calls[0].url);
        assert.equal(callbackUrl.pathname, '/pc_yyb/pcyyb_oauth');
        assert.equal(callbackUrl.searchParams.get('login_type'), 'WX');
        assert.equal(callbackUrl.searchParams.get('code'), 'oauth-code');
        assert.equal(callbackUrl.searchParams.get('state'), guid);
        assert.equal(calls[0].init.headers.get('Referer'), 'https://open.weixin.qq.com/');
        assert.match(calls[0].init.headers.get('User-Agent'), /YYBAppClient\/5\.10\.8200\.6949/);
        assert.equal(calls[0].init.headers.get('Cookie'), `guid=${guid}`);

        const bufferHeaders = calls[1].init.headers;
        assert.equal(bufferHeaders.get('Ual-Access-Guid'), guid);
        assert.match(bufferHeaders.get('Cookie'), /scope=snsapi_login,snsapi_runtime_pcsdk/);
        assert.doesNotMatch(bufferHeaders.get('Cookie'), /scope="/);
        assert.match(bufferHeaders.get('Cookie'), /accesstoken=access-token-value/);

        const infoHeaders = calls[2].init.headers;
        assert.equal(infoHeaders.get('Ual-Access-Guid'), guid);
        assert.equal(infoHeaders.get('Ual-Access-Access-Token'), 'access-token-value');
    }
    finally {
        globalThis.fetch = originalFetch;
    }
});

test('WeChat confirm rejects mismatched session guid and cookie guid', async () => {
    const session = {
        cookies: new Map([['guid', 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa']]),
        uuid: 'uuid',
        guid: 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
        oauthCode: 'oauth-code',
    };

    await assert.rejects(
        () => new WxLoginService().confirm(session),
        /WeChat authorization state is invalid/,
    );
});

test('WeChat confirm fetches user info and uses nick_name for the session nickname for legacy sessions without guid', async () => {
    const originalFetch = globalThis.fetch;
    const calls = [];
    const responses = [
        '{}',
        JSON.stringify({ code: 0, ext_info: { list_s: { login_buffer: { value: ['login-buffer'] } } } }),
        JSON.stringify({ code: 0, nick_name: 'wechat-nickname', head_img_url: 'https://example.test/avatar.jpg' }),
    ];

    globalThis.fetch = async (url, init = {}) => {
        calls.push({ url: String(url), init });
        const body = responses.shift();
        assert.notEqual(body, undefined);
        return {
            status: 200,
            headers: new Headers(),
            arrayBuffer: async () => Buffer.from(body),
        };
    };

    try {
        const session = {
            cookies: new Map([
                ['openid', 'openid-value'],
                ['accesstoken', 'access-token-value'],
                ['refreshtoken', 'refresh-token-value'],
            ]),
            uuid: 'uuid',
            oauthCode: 'oauth-code',
        };

        await new WxLoginService().confirm(session);

        assert.deepEqual(calls.map(call => new URL(call.url).pathname), [
            '/pc_yyb/pcyyb_oauth',
            '/pc_yyb_auth/pcyyb_get_wx_login_buffer_auth',
            '/pc_yyb/pcyyb_get_user_info',
        ]);
        assert.equal(session.nickname, 'wechat-nickname');
        const infoHeaders = calls[2].init.headers;
        const timestamp = infoHeaders.get('Ual-Access-Timestamp');
        const nonce = infoHeaders.get('Ual-Access-Nonce');
        assert.equal(infoHeaders.get('Ual-Access-Access-Token'), 'access-token-value');
        assert.equal(infoHeaders.get('Ual-Access-Openid'), 'openid-value');
        assert.equal(infoHeaders.get('Ual-Access-Guid'), 'web');
        assert.equal(
            infoHeaders.get('Ual-Access-Signature'),
            crypto.createHash('md5').update(`${timestamp}${nonce}`).digest('hex'),
        );
    }
    finally {
        globalThis.fetch = originalFetch;
    }
});
