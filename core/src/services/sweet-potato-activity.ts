import activity from '../activity-data/sweet-potato-20261125.json';

const { GatewayError, getUserState, sendMsgAsync } = require('../utils/network');
const { types } = require('../utils/proto');
const { getServerTimeSec } = require('../utils/utils');
const { getBag, getBagItems } = require('./warehouse');

const SERVICE = 'gamepb.activitypb.ActivityService';
const COMMANDS = { claim_seed: 91, quote: 92, sell: 93, records: 95, exchange: 96, catalog: 97, claim_commission: 99 } as const;
const ACTIONS: ReadonlySet<unknown> = new Set(['claim-seed', 'claim-commission', 'sell', 'exchange']);
type Operation = keyof typeof COMMANDS;
type Mutation = Exclude<Operation, 'quote' | 'records' | 'catalog'>;

function fail(code: string, message: string): never {
    throw Object.assign(new Error(message), { code });
}

function nonnegative(value: unknown): number | null {
    if (value == null) return null;
    const number = Number(value);
    return Number.isSafeInteger(number) && number >= 0 ? number : null;
}

function positiveCount(value: unknown): number {
    const number = /^\d+$/.test(String(value ?? '')) ? nonnegative(value) : null;
    return number || fail('SWEET_POTATO_INVALID_COUNT', '数量或价格无效，请刷新后重试');
}

function shopGid(value: unknown): string {
    const gid = String(value ?? '');
    if (!/^[1-9]\d{0,18}$/.test(gid) || BigInt(gid) > 9223372036854775807n) {
        fail('SWEET_POTATO_INVALID_SHOP', '铺子信息无效，请刷新后重试');
    }
    return gid;
}

async function operate(operation: Operation, params: Record<string, number | string> = {}) {
    const request = { activity_id: activity.shopActivityId, command: COMMANDS[operation], [operation]: params };
    const body = Buffer.from(types.SweetPotatoRequest.encode(request).finish());
    const { body: replyBody } = await sendMsgAsync(SERVICE, 'Operate', body);
    const reply = types.SweetPotatoReply.decode(replyBody);
    if (String(reply.activity_id) !== activity.shopActivityId || Number(reply.command) !== COMMANDS[operation]) {
        fail('SWEET_POTATO_RESPONSE_INVALID', '活动回包与请求不匹配');
    }
    return reply[operation];
}

function readRules(extra: Uint8Array | undefined) {
    if (!extra?.length) return null;
    try {
        const tips = JSON.parse(Buffer.from(extra).toString('utf8'))?.tips;
        if (!Array.isArray(tips?.txt)) return null;
        const paragraphs = tips.txt
            .filter((line: unknown): line is string => typeof line === 'string')
            .map((line: string) => line.replace(/<[^>]+>/g, '').trim())
            .filter(Boolean);
        return paragraphs.length ? { title: '活动说明', paragraphs } : null;
    } catch {
        return null;
    }
}

function readShop(state: any, coinsInBag: number | null) {
    if (!state) return null;
    const basePrice = nonnegative(state.base_price);
    const shareBonus = nonnegative(state.share_price_bonus);
    return {
        balance: Object.hasOwn(state, 'blessing_coins') ? nonnegative(state.blessing_coins) : coinsInBag,
        basePrice,
        shareBonus,
        price: basePrice && shareBonus !== null ? nonnegative(basePrice + shareBonus) : null,
        seedClaimed: state.claims ? state.claims.seed_claimed === true : null,
        shared: state.claims ? state.claims.share_claimed === true : null,
        commission: nonnegative(state.pending_commission),
    };
}

async function readInventory(fresh: boolean) {
    try {
        const items: any[] = getBagItems(await getBag({ fresh }));
        const count = (id: number) => items.reduce((sum, item) => (
            String(item.id) === String(id) ? sum + Number(item.count) : sum
        ), 0);
        return {
            seeds: nonnegative(count(activity.items.seed)),
            sweetPotatoes: nonnegative(count(activity.items.sweetPotato)),
            blessingCoins: nonnegative(count(activity.items.blessingCoin)),
        };
    } catch {
        return { seeds: null, sweetPotatoes: null, blessingCoins: null };
    }
}

async function loadActivity(freshInventory = false) {
    const body = Buffer.from(types.GetGroupRequest.encode({ group_id: activity.groupId }).finish());
    const reply = await sendMsgAsync(SERVICE, 'GetGroup', body);
    const group = types.GetGroupReply.decode(reply.body).group;
    if (String(group?.activity?.activity_id) !== activity.groupId) {
        fail('SWEET_POTATO_UNAVAILABLE', '以薯换福活动数据暂不可用');
    }
    const shop = group.children.find((child: any) => String(child.activity?.activity_id) === activity.shopActivityId);
    const inventory = await readInventory(freshInventory);
    const serverTime = getServerTimeSec() * 1000;
    const startTime = Number(group.activity.begin_time) * 1000;
    const endTime = Number(group.activity.end_time) * 1000;
    return {
        title: group.activity.name || activity.name,
        serverTime,
        startTime,
        endTime,
        active: !!shop && startTime > 0 && serverTime >= startTime && serverTime <= endTime,
        inventory,
        shop: readShop(shop?.sweet_potato_shop, inventory.blessingCoins),
        rules: readRules(shop?.activity?.extra),
    };
}

let pendingActivity: ReturnType<typeof loadActivity> | null = null;
let mutationPending = false;
let refreshRequired = false;

function getSweetPotatoActivity() {
    if (!pendingActivity) {
        const checkingResult = refreshRequired && !mutationPending;
        pendingActivity = loadActivity(checkingResult).then(snapshot => {
            if (checkingResult && snapshot.inventory.sweetPotatoes !== null && snapshot.shop?.balance != null) {
                refreshRequired = false;
            }
            return { ...snapshot, refreshRequired };
        }).finally(() => { pendingActivity = null; });
    }
    return pendingActivity;
}

async function getSweetPotatoQuote(gid?: unknown) {
    const ownGid = shopGid(getUserState().gid);
    const target = gid == null || gid === '' ? ownGid : shopGid(gid);
    const result = await operate('quote', { shop_gid: target });
    const current = result?.price;
    if (String(current?.owner?.gid) !== target) fail('SWEET_POTATO_INVALID_SHOP', '服务端未确认铺主信息');
    const base = nonnegative(current.base_price);
    const bonus = nonnegative(current.share_price_bonus);
    return {
        gid: target,
        name: current.owner.name || '',
        own: target === ownGid,
        price: base && bonus !== null ? nonnegative(base + bonus) : null,
        quota: nonnegative(current.quota),
        canSell: Object.hasOwn(result, 'can_sell') ? result.can_sell === true : null,
    };
}

async function getSweetPotatoRecords() {
    const result = await operate('records');
    return (result?.entries || []).map((entry: any) => ({
        timestamp: Number(entry.timestamp) * 1000,
        name: String(entry.name || ''),
        count: nonnegative(entry.count),
        total: nonnegative(entry.total),
        commission: nonnegative(entry.commission),
    }));
}

async function getSweetPotatoCatalog() {
    const result = await operate('catalog');
    if (!result) fail('SWEET_POTATO_RESPONSE_INVALID', '服务端未返回兑换目录');
    return (result.goods as any[]).flatMap(entry => {
        const index = nonnegative(entry.index);
        const price = nonnegative(entry.price);
        const limit = nonnegative(entry.limit);
        if (!index || price === null || limit === null) return [];
        const template = activity.catalog.find(item => item.index === index && item.price === price);
        // 两个计数字段目前只有同值的成交样本。按较大值扣减，避免高估限购余量。
        const used = Math.max(nonnegative(entry.field_5) ?? limit, nonnegative(entry.field_6) ?? limit);
        const remaining = Math.max(0, limit - used);
        return [{
            index, price, limit, remaining,
            name: template?.name ?? `第 ${index} 档`,
            itemId: template?.itemId ?? null,
            available: !!template && Number(entry.status) === 2 && remaining > 0,
        }];
    });
}

async function submit(operation: Mutation, params: Record<string, number | string>, validate: (receipt: any) => boolean) {
    try {
        const result = await operate(operation, params);
        if (!result || !validate(result)) throw new Error('unconfirmed activity receipt');
        return result;
    } catch (error) {
        if (error instanceof GatewayError) throw error;
        refreshRequired = true;
        fail('SWEET_POTATO_RESULT_UNKNOWN', '服务端未确认结果，请刷新后核对并避免重复提交');
    }
}

async function operateSweetPotatoActivity(action: unknown, input: Record<string, unknown> = {}) {
    if (!ACTIONS.has(action)) fail('SWEET_POTATO_INVALID_ACTION', '未知活动操作');
    if (mutationPending) fail('SWEET_POTATO_BUSY', '正在处理另一笔活动操作');
    if (refreshRequired) fail('SWEET_POTATO_RESULT_UNKNOWN', '请先刷新活动，核对上次操作结果');
    mutationPending = true;
    try {
        const snapshot = await loadActivity(true);
        const shop = snapshot.shop;
        if (!snapshot.active || !shop) fail('SWEET_POTATO_UNAVAILABLE', '以薯换福活动当前不可操作');
        switch (action) {
            case 'claim-seed': {
                if (shop.seedClaimed !== false) fail('SWEET_POTATO_SEED_UNAVAILABLE', '今日种子已领或领取状态未知');
                const receipt = await submit('claim_seed', {}, result => (
                    Number(result.grant?.item_id) === activity.items.seed && !!nonnegative(result.grant?.count)
                ));
                return { message: `已领取红薯种子 ×${receipt.grant.count}` };
            }
            case 'claim-commission': {
                if (!shop.commission) fail('SWEET_POTATO_NO_COMMISSION', '当前没有可领取的收购提成');
                const receipt = await submit('claim_commission', {}, result => !!nonnegative(result.amount));
                return { message: `已领取 ${receipt.amount} 福气币` };
            }
            case 'sell': {
                const count = positiveCount(input.count);
                const expectedPrice = positiveCount(input.unitPrice);
                if (snapshot.inventory.sweetPotatoes === null || count > snapshot.inventory.sweetPotatoes) {
                    fail('SWEET_POTATO_INVENTORY', '蜜薯库存不足或暂不可确认');
                }
                const quote = await getSweetPotatoQuote(input.gid);
                if (quote.canSell === false || (!quote.own && (quote.quota === null || count > quote.quota))) {
                    fail('SWEET_POTATO_QUOTA', '铺子暂不收购或剩余额度不足');
                }
                if (quote.price !== expectedPrice) fail('SWEET_POTATO_PRICE_CHANGED', '收购价已变化，请重新查询铺子');
                const total = count * expectedPrice;
                if (!Number.isSafeInteger(total)) fail('SWEET_POTATO_INVALID_COUNT', '数量或价格超出范围');
                const receipt = await submit('sell', { shop_gid: quote.gid, count }, result => (
                    Number(result.count) === count && Number(result.unit_price) === expectedPrice && Number(result.total) === total
                ));
                return { message: `已出售蜜薯 ×${receipt.count}，到账 ${receipt.total} 福气币` };
            }
            case 'exchange': {
                const index = positiveCount(input.index);
                const count = positiveCount(input.count);
                const itemId = positiveCount(input.itemId);
                const price = positiveCount(input.unitPrice);
                const goods = (await getSweetPotatoCatalog()).find(item => item.index === index);
                if (!goods?.available || goods.itemId !== itemId || goods.price !== price || count > goods.remaining) {
                    fail('SWEET_POTATO_CATALOG_CHANGED', '商品、价格或限购已变化，请刷新兑换目录');
                }
                const cost = price * count;
                if (!Number.isSafeInteger(cost) || shop.balance === null || shop.balance < cost) {
                    fail('SWEET_POTATO_BALANCE', '福气币余额不足或暂不可确认');
                }
                const receipt = await submit('exchange', { index, count }, result => (
                    Number(result.unit_price) === price && Number(result.grant?.item_id) === itemId && !!nonnegative(result.grant?.count)
                ));
                return { message: `已兑换${goods.name} ×${receipt.grant.count}` };
            }
            default:
                fail('SWEET_POTATO_INVALID_ACTION', '未知活动操作');
        }
    } finally {
        mutationPending = false;
    }
}

module.exports = { getSweetPotatoActivity, getSweetPotatoQuote, getSweetPotatoRecords, getSweetPotatoCatalog, operateSweetPotatoActivity };
