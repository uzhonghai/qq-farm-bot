import crypto from 'node:crypto';
import tls from 'node:tls';
import { getNativeWxLoginCode } from './native-protocol';

const QR_CONNECT_URL = 'https://open.weixin.qq.com/connect/qrconnect';
const QR_IMAGE_BASE = 'https://open.weixin.qq.com/connect/qrcode/';
const QR_POLL_URL = 'https://long.open.weixin.qq.com/connect/l/qrconnect';
const CALLBACK_URL = 'https://yybadaccess.3g.qq.com/pc_yyb/pcyyb_oauth';
const LOGIN_BUFFER_URL = 'https://yybadaccess.3g.qq.com/pc_yyb_auth/pcyyb_get_wx_login_buffer_auth';
const USER_INFO_URL = 'https://yybadaccess.3g.qq.com/pc_yyb/pcyyb_get_user_info';
const APP_STORE_SUBSCRIBE_URL = 'wss://yybadaccessuse.3g.qq.com/pcyyb/subscribe';
const OAUTH_REFERER = 'https://open.weixin.qq.com/';
const OAUTH_APP_ID = 'wxd44977328b36e647';
const USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/116.0.0.0 Safari/537.36 YYBAppClient/5.10.8200.6949';
const LOGIN_BUFFER_ACCESS_KEY = 'wgrdg373hy26ww2';
const GUID_PATTERN = /^[0-9a-f]{32}$/;
const WS_ACCEPT_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
const WS_REGISTER_TIMEOUT_MS = 10_000;
const MAX_WS_HEADER_BYTES = 16 * 1024;

export type ScanStatus = 'waiting' | 'scanned' | 'authorized' | 'cancelled' | 'expired';

export interface WxLoginSession {
    cookies: Map<string, string>;
    uuid: string;
    guid?: string;
    oauthCode?: string;
    openid?: string;
    nickname?: string;
    loginBuffer?: string;
}

export interface RegisterAppStoreGuidOptions {
    url?: string;
    timeoutMs?: number;
    tlsOptions?: tls.ConnectionOptions;
    connect?: (options: tls.ConnectionOptions) => tls.TLSSocket;
}

export interface WxLoginServiceOptions {
    registerGuid?: (guid: string) => Promise<void>;
}

interface HttpResult {
    status: number;
    body: Buffer;
    headers: Headers;
}

interface WsFrame {
    opcode: number;
    payload: Buffer;
    remaining: Buffer;
}

function unquoteCookieValue(value: string): string {
    const trimmed = value.trim();
    if (trimmed.length >= 2 && trimmed.startsWith('"') && trimmed.endsWith('"')) {
        return trimmed.slice(1, -1);
    }
    return trimmed;
}

function buildMaskedWsFrame(opcode: number, payload: Buffer): Buffer {
    const len = payload.length;
    let header: Buffer;
    if (len < 126) {
        header = Buffer.from([0x80 | (opcode & 0x0F), 0x80 | len]);
    }
    else if (len < 65536) {
        header = Buffer.alloc(4);
        header[0] = 0x80 | (opcode & 0x0F);
        header[1] = 0x80 | 126;
        header.writeUInt16BE(len, 2);
    }
    else {
        header = Buffer.alloc(10);
        header[0] = 0x80 | (opcode & 0x0F);
        header[1] = 0x80 | 127;
        header.writeBigUInt64BE(BigInt(len), 2);
    }
    const mask = crypto.randomBytes(4);
    const masked = Buffer.alloc(len);
    for (let i = 0; i < len; i++) {
        masked[i] = payload[i] ^ mask[i & 3];
    }
    return Buffer.concat([header, mask, masked]);
}

function tryReadWsFrame(buffer: Buffer): WsFrame | null {
    if (buffer.length < 2) return null;
    const opcode = buffer[0] & 0x0F;
    const masked = (buffer[1] & 0x80) !== 0;
    let len = buffer[1] & 0x7F;
    let offset = 2;
    if (len === 126) {
        if (buffer.length < 4) return null;
        len = buffer.readUInt16BE(2);
        offset = 4;
    }
    else if (len === 127) {
        if (buffer.length < 10) return null;
        len = Number(buffer.readBigUInt64BE(2));
        offset = 10;
    }
    const maskOffset = offset;
    if (masked) offset += 4;
    if (buffer.length < offset + len) return null;
    const payload = Buffer.from(buffer.subarray(offset, offset + len));
    if (masked) {
        for (let i = 0; i < payload.length; i++) {
            payload[i] ^= buffer[maskOffset + (i & 3)];
        }
    }
    return { opcode, payload, remaining: buffer.subarray(offset + len) };
}

export async function registerAppStoreGuid(guid: string, options: RegisterAppStoreGuidOptions = {}): Promise<void> {
    if (!GUID_PATTERN.test(guid)) {
        throw new Error('WeChat authorization state is invalid');
    }
    const target = new URL(options.url || APP_STORE_SUBSCRIBE_URL);
    const port = target.port ? Number(target.port) : 443;
    const path = `${target.pathname || '/'}${target.search || ''}`;
    const hostHeader = target.port ? `${target.hostname}:${target.port}` : target.hostname;
    const timeoutMs = options.timeoutMs ?? WS_REGISTER_TIMEOUT_MS;
    const wsKey = crypto.randomBytes(16).toString('base64');
    const expectedAccept = crypto.createHash('sha1').update(`${wsKey}${WS_ACCEPT_GUID}`).digest('base64');

    await new Promise<void>((resolve, reject) => {
        let settled = false;
        let upgraded = false;
        let buffer: Buffer<ArrayBufferLike> = Buffer.alloc(0);

        const connect = options.connect || tls.connect;
        const socket = connect({
            host: target.hostname,
            port,
            servername: target.hostname,
            ...options.tlsOptions,
        });

        let timer: ReturnType<typeof setTimeout> | undefined;

        const finish = (error?: Error) => {
            if (settled) return;
            settled = true;
            if (timer) clearTimeout(timer);
            socket.destroy();
            if (error) reject(error);
            else resolve();
        };

        timer = setTimeout(() => {
            finish(new Error('WeChat client GUID registration did not receive pong'));
        }, timeoutMs);

        socket.on('error', (error: Error) => {
            finish(error);
        });

        socket.on('close', () => {
            finish(new Error('WeChat client GUID registration did not receive pong'));
        });

        socket.on('secureConnect', () => {
            const handshake = [
                `GET ${path} HTTP/1.1`,
                `Host: ${hostHeader}`,
                'Upgrade: websocket',
                'Connection: Upgrade',
                `Sec-WebSocket-Key: ${wsKey}`,
                'Sec-WebSocket-Version: 13',
                `User-Agent: ${USER_AGENT}`,
                '',
                '',
            ].join('\r\n');
            socket.write(handshake);
        });

        socket.on('data', (chunk: Buffer) => {
            if (settled) return;
            buffer = Buffer.concat([buffer, chunk]);
            if (!upgraded) {
                const headerEnd = buffer.indexOf('\r\n\r\n');
                if (headerEnd === -1) {
                    if (buffer.length > MAX_WS_HEADER_BYTES) {
                        finish(new Error('WeChat client GUID registration handshake failed'));
                    }
                    return;
                }
                const headerText = buffer.subarray(0, headerEnd).toString('latin1');
                buffer = buffer.subarray(headerEnd + 4);
                if (!/^HTTP\/1\.[01] 101\b/i.test(headerText)) {
                    finish(new Error('WeChat client GUID registration handshake failed'));
                    return;
                }
                const acceptMatch = /sec-websocket-accept:\s*([^\r\n]+)/i.exec(headerText);
                if (!acceptMatch || acceptMatch[1].trim() !== expectedAccept) {
                    finish(new Error('WeChat client GUID registration handshake failed'));
                    return;
                }
                upgraded = true;
                const pingPayload = Buffer.from(JSON.stringify({ guid, type: 2 }), 'utf8');
                socket.write(buildMaskedWsFrame(0x09, pingPayload));
            }

            for (;;) {
                const frame = tryReadWsFrame(buffer);
                if (!frame) return;
                buffer = frame.remaining;
                if (frame.opcode === 0x0A) {
                    try {
                        socket.write(buildMaskedWsFrame(0x08, Buffer.alloc(0)));
                    }
                    catch {
                        // Ignore close frame write failures once PONG is received.
                    }
                    finish();
                    return;
                }
                if (frame.opcode === 0x09) {
                    socket.write(buildMaskedWsFrame(0x0A, frame.payload));
                    continue;
                }
                if (frame.opcode === 0x08) {
                    finish(new Error('WeChat client GUID registration did not receive pong'));
                    return;
                }
            }
        });
    });
}

function resolveSessionGuid(session: WxLoginSession): string | undefined {
    const sessionGuid = session.guid?.trim();
    const cookieGuid = session.cookies.get('guid')?.trim();
    if (sessionGuid && !GUID_PATTERN.test(sessionGuid)) {
        throw new Error('WeChat authorization state is invalid');
    }
    if (cookieGuid && !GUID_PATTERN.test(cookieGuid)) {
        throw new Error('WeChat authorization state is invalid');
    }
    if (sessionGuid && cookieGuid && sessionGuid !== cookieGuid) {
        throw new Error('WeChat authorization state is invalid');
    }
    const guid = sessionGuid || cookieGuid;
    if (guid) {
        session.guid = guid;
        session.cookies.set('guid', guid);
    }
    return guid;
}

function cookieHeader(cookies: Map<string, string>): string {
    return Array.from(cookies, ([name, value]) => `${name}=${value}`).join('; ');
}

function storeCookies(cookies: Map<string, string>, headers: Headers): void {
    const headerValue = headers.get('set-cookie');
    const values = typeof (headers as any).getSetCookie === 'function'
        ? (headers as any).getSetCookie()
        : headerValue ? [headerValue] : [];
    for (const value of values) {
        const pair = value.split(';', 1)[0].trim();
        const separator = pair.indexOf('=');
        if (separator > 0) {
            const name = pair.slice(0, separator).trim();
            const cookieValue = unquoteCookieValue(pair.slice(separator + 1));
            if (name) cookies.set(name, cookieValue);
        }
    }
}

async function request(url: string, cookies: Map<string, string>, init: RequestInit = {}, timeout = 35_000): Promise<HttpResult> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeout);
    try {
        let currentUrl = url;
        let method = init.method || 'GET';
        let body = init.body;
        for (let redirects = 0; redirects <= 5; redirects++) {
            const headers = new Headers(init.headers);
            headers.set('User-Agent', USER_AGENT);
            if (cookies.size) headers.set('Cookie', cookieHeader(cookies));
            const response = await fetch(currentUrl, { ...init, method, body, headers, redirect: 'manual', signal: controller.signal });
            storeCookies(cookies, response.headers);
            const location = response.headers.get('location');
            if (response.status < 300 || response.status >= 400 || !location) {
                return { status: response.status, body: Buffer.from(await response.arrayBuffer()), headers: response.headers };
            }
            currentUrl = new URL(location, currentUrl).toString();
            if (response.status === 303 || ((response.status === 301 || response.status === 302) && method === 'POST')) {
                method = 'GET';
                body = undefined;
            }
        }
        throw new Error('Too many redirects while contacting WeChat');
    } finally {
        clearTimeout(timer);
    }
}

function requiredCookie(cookies: Map<string, string>, name: string): string {
    const raw = cookies.get(name);
    const value = raw !== undefined ? unquoteCookieValue(raw) : '';
    if (!value) throw new Error(`WeChat OAuth callback did not provide ${name}`);
    return value;
}

/**
 * Keep the OAuth callback parser as a fallback. The authoritative profile is
 * fetched from pcyyb_get_user_info after the login buffer is issued.
 */
function extractNickname(body: Buffer): string | undefined {
    let callbackData: unknown;
    try {
        callbackData = JSON.parse(body.toString('utf8'));
    } catch {
        return undefined;
    }

    if (!callbackData || typeof callbackData !== 'object') return undefined;
    let userInfo = (callbackData as Record<string, unknown>).user_info;
    if (typeof userInfo === 'string') {
        try {
            userInfo = JSON.parse(userInfo);
        } catch {
            return undefined;
        }
    }
    if (!userInfo || typeof userInfo !== 'object') return undefined;

    const info = userInfo as Record<string, unknown>;
    for (const key of ['nickname', 'nick_name', 'nickName']) {
        const value = info[key];
        if (typeof value === 'string' && value.trim()) return value.trim();
    }
    return undefined;
}

function extractUserInfoNickname(data: unknown): string | undefined {
    if (!data || typeof data !== 'object') return undefined;
    const info = data as Record<string, unknown>;
    for (const key of ['nick_name', 'nickname', 'nickName']) {
        const value = info[key];
        if (typeof value === 'string' && value.trim()) return value.trim();
    }

    // Some responses wrap the profile in user_info; the Go endpoint normally
    // returns nick_name at the top level, but accepting both keeps parsing
    // compatible with deployed response variants.
    let nested = info.user_info;
    if (typeof nested === 'string') {
        try {
            nested = JSON.parse(nested);
        } catch {
            nested = undefined;
        }
    }
    return extractUserInfoNickname(nested);
}

async function fetchUserInfo(
    cookies: Map<string, string>,
    openid: string,
    accessToken: string,
    guid = 'web',
): Promise<unknown> {
    const timestamp = String(Date.now());
    const nonce = String(crypto.randomInt(0, 10000));
    const requestId = String(crypto.randomInt(1000, 10000));
    const signature = crypto.createHash('md5').update(`${timestamp}${nonce}`).digest('hex');
    const response = await request(USER_INFO_URL, cookies, {
        headers: {
            'Ual-Access-Access-Token': accessToken,
            'Ual-Access-Login-Type': '2',
            'Ual-Access-Openid': openid,
            'Ual-Access-Businessid': 'pc_yyb',
            'Ual-Access-Guid': guid,
            'Ual-Access-Nonce': nonce,
            'Ual-Access-Requestid': requestId,
            'Ual-Access-Signature': signature,
            'Ual-Access-Timestamp': timestamp,
        },
    });
    if (response.status < 200 || response.status >= 300) {
        throw new Error(`Unable to obtain WeChat user info (HTTP ${response.status})`);
    }
    return JSON.parse(response.body.toString('utf8'));
}

export class WxLoginService {
    private readonly registerGuid: (guid: string) => Promise<void>;

    constructor(options: WxLoginServiceOptions = {}) {
        this.registerGuid = options.registerGuid || registerAppStoreGuid;
    }

    async createQrSession(): Promise<{ session: WxLoginSession; qr: Buffer }> {
        const guid = crypto.randomBytes(16).toString('hex');
        await this.registerGuid(guid);
        const cookies = new Map<string, string>([['guid', guid]]);
        const params = new URLSearchParams({
            appid: OAUTH_APP_ID,
            redirect_uri: `${CALLBACK_URL}?login_type=WX`,
            response_type: 'code',
            scope: 'snsapi_login,snsapi_runtime_pcsdk',
            state: guid,
            fast_login: '1',
            self_redirect: 'true',
        });
        const page = await request(`${QR_CONNECT_URL}?${params}`, cookies);
        if (page.status < 200 || page.status >= 300) throw new Error(`Unable to create WeChat QR session (HTTP ${page.status})`);
        const uuid = /\/connect\/qrcode\/([^"'>\s]+)/.exec(page.body.toString('utf8'))?.[1];
        if (!uuid) throw new Error('Unable to parse the WeChat QR session');
        const qr = await request(`${QR_IMAGE_BASE}${encodeURIComponent(uuid)}`, cookies, {
            headers: { Referer: OAUTH_REFERER },
        });
        if (qr.status < 200 || qr.status >= 300) throw new Error(`Unable to download WeChat QR image (HTTP ${qr.status})`);
        return { session: { cookies, uuid, guid }, qr: qr.body };
    }

    async poll(session: WxLoginSession): Promise<ScanStatus> {
        if (session.oauthCode) return 'authorized';
        const params = new URLSearchParams({ uuid: session.uuid, _: String(Date.now()) });
        const response = await request(`${QR_POLL_URL}?${params}`, session.cookies, {
            headers: { Referer: OAUTH_REFERER },
        }, 35_000);
        if (response.status < 200 || response.status >= 300) throw new Error(`WeChat QR polling failed (HTTP ${response.status})`);
        const body = response.body.toString('utf8');
        const errcode = /wx_errcode\s*=\s*(\d+)/.exec(body)?.[1];
        if (errcode === '408') return 'waiting';
        if (errcode === '404') return 'scanned';
        if (errcode === '403') return 'cancelled';
        if (errcode === '402') return 'expired';
        if (errcode === '405') {
            const code = /wx_code\s*=\s*'([^']+)'/.exec(body)?.[1];
            if (!code) throw new Error('WeChat authorization response did not include a code');
            session.oauthCode = code;
            return 'authorized';
        }
        throw new Error('Unrecognized WeChat QR polling response');
    }

    async confirm(session: WxLoginSession): Promise<{ openid: string; loginBuffer: string }> {
        if (!session.oauthCode) throw new Error('Waiting for scan authorization');
        const guid = resolveSessionGuid(session);
        const state = guid || 'web';
        const params = new URLSearchParams({ login_type: 'WX', code: session.oauthCode, state });
        const callback = await request(`${CALLBACK_URL}?${params}`, session.cookies, {
            headers: { Referer: OAUTH_REFERER },
        });
        if (callback.status < 200 || callback.status >= 400) throw new Error(`WeChat authorization callback failed (HTTP ${callback.status})`);
        const nickname = extractNickname(callback.body);
        const openid = requiredCookie(session.cookies, 'openid');
        const accessToken = requiredCookie(session.cookies, 'accesstoken');
        const payload = JSON.stringify({ extInfo: { listS: { unionid: { value: [openid] }, user_id: { value: [openid] }, access_token: { value: [accessToken] } }, listI: { user_type: { value: [0] } } } });
        const timestamp = String(Date.now());
        const nonce = String(crypto.randomInt(1000, 10000));
        const signature = crypto.createHash('md5').update(`${payload}${timestamp}${LOGIN_BUFFER_ACCESS_KEY}${nonce}`).digest('hex');
        const response = await request(LOGIN_BUFFER_URL, session.cookies, {
            method: 'POST',
            body: payload,
            headers: {
                'Content-Type': 'application/json',
                'Ual-Access-Businessid': 'pc_yyb_auth',
                'Ual-Access-Guid': state,
                'Ual-Access-Timestamp': timestamp,
                'Ual-Access-Nonce': nonce,
                'Ual-Access-Signature': signature,
            },
        });
        if (response.status < 200 || response.status >= 300) throw new Error(`Unable to obtain WeChat login buffer (HTTP ${response.status})`);
        const data = JSON.parse(response.body.toString('utf8'));
        const loginBuffer = data?.code === 0 ? data?.ext_info?.list_s?.login_buffer?.value?.[0] : '';
        if (typeof loginBuffer !== 'string' || !loginBuffer) throw new Error('WeChat login buffer response is invalid');
        let userInfoNickname: string | undefined;
        try {
            const userInfo = await fetchUserInfo(session.cookies, openid, accessToken, state);
            userInfoNickname = extractUserInfoNickname(userInfo);
        } catch {
            // The Go implementation treats profile lookup as best effort.
        }
        session.cookies.clear();
        session.openid = openid;
        session.nickname = userInfoNickname || nickname;
        session.loginBuffer = loginBuffer;
        return { openid, loginBuffer };
    }

    async issueCode(session: WxLoginSession, appId: string): Promise<string> {
        if (!session.loginBuffer) throw new Error('WeChat login session has not been confirmed');
        return getNativeWxLoginCode(session.loginBuffer, appId);
    }

    destroy(session: WxLoginSession): void {
        session.cookies.clear();
        session.guid = undefined;
        session.oauthCode = undefined;
        session.openid = undefined;
        session.nickname = undefined;
        session.loginBuffer = undefined;
    }
}
