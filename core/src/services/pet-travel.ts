import { PET_TRAVEL_FOOD_LEVELS, PET_TRAVEL_FOOD_LIMIT, PET_TRAVEL_SHOP_ID, PET_TRAVEL_TOY_IDS, PET_TRAVEL_UNLOCK_LEVEL } from '../config/pet-travel';

const { getItemById, getItemImageById, getShopGoodsById } = require('../config/gameConfig');
const { GatewayError, getUserState, sendMsgAsync } = require('../utils/network');
const { types } = require('../utils/proto');
const { getServerTimeSec } = require('../utils/utils');

const SERVICE = 'gamepb.travelpb.TravelService';
const CARD_BOOK_SERVICE = 'gamepb.cardbookpb.CardBookService';
const INVITE_WINDOW_MS = 60 * 60 * 1000;

type TravelState = {
    level?: { level?: number };
    dogs?: {
        rests?: Array<{ dog_id: unknown; rest_until: unknown }>;
        states?: Array<{ dog_id: unknown; status: number }>;
        departed_at?: unknown;
        returns_at?: unknown;
    };
    status?: number;
    pack?: { food?: TravelItem; toy?: TravelItem };
    settlement?: TravelSettlement;
    inventory?: TravelItem[];
    goods?: TravelGoods[];
    initial_gift?: { claimable?: boolean; items?: TravelItem[] };
};
type TravelItem = { id: unknown; count: unknown };
type TravelSettlement = { groups?: Array<{ kind: number; entries?: Array<{ item?: TravelItem }> }> };
type TravelGoods = {
    id: unknown;
    item_id: unknown;
    item_count: unknown;
    price: unknown;
    discount_price: unknown;
    discount_start_time: unknown;
    discount_end_time: unknown;
    end_time: unknown;
    unlocked: boolean;
    limit_count: unknown;
    bought_num: unknown;
};
type TravelOperationInput = {
    dogId?: unknown;
    foodId?: unknown;
    toyId?: unknown;
    count?: unknown;
    goodsId?: unknown;
    expectedOffer?: { priceId?: unknown; unitPrice?: unknown; itemCount?: unknown };
};
const rewardLabels = new Map([[5, '基础奖励'], [1, '随机奖励'], [2, '事件奖励'], [3, '隐藏奖励']]);

let pendingRead: Promise<ReturnType<typeof normalizeTravel>> | null = null;
let pendingWrite: ReturnType<typeof callTravel> | null = null;
let writing = false;
let refreshRequired = false;
let companionWriting = false;

function fail(code: string, message: string): never {
    throw Object.assign(new Error(message), { code });
}

function checkAutomation(canContinue?: () => boolean): Error | null {
    return canContinue && !canContinue()
        ? Object.assign(new Error('自动游历已停止'), { code: 'PET_TRAVEL_STOPPED' }) : null;
}

function describeItem(id: number, count: number) {
    return { id, count, name: getItemById(id)?.name || `道具 ${id}`, image: getItemImageById(id) };
}

function normalizeItems(items: TravelItem[] | undefined) {
    return (items ?? []).flatMap((entry) => {
        const id = Number(entry.id);
        const count = Number(entry.count);
        return Number.isSafeInteger(id) && id > 0 && Number.isSafeInteger(count) && count > 0
            ? [describeItem(id, count)]
            : [];
    });
}

function normalizeSettlement(settlement: TravelSettlement | undefined) {
    return (settlement?.groups ?? []).flatMap(({ kind, entries }) => {
        const items = normalizeItems(entries?.flatMap(entry => entry.item ? [entry.item] : []));
        return items.length ? [{ kind, label: rewardLabels.get(kind) ?? '其他奖励', items }] : [];
    });
}

function toTimestamp(value: unknown) {
    const seconds = Number(value);
    return Number.isSafeInteger(seconds) && seconds > 0 ? seconds * 1000 : null;
}

function normalizeFoodOffer(goods: TravelGoods, now: number) {
    const goodsId = Number(goods.id);
    const itemId = Number(goods.item_id);
    const config = getShopGoodsById(goodsId);
    if (config?.shop_id !== PET_TRAVEL_SHOP_ID || config.item_id !== itemId || !PET_TRAVEL_FOOD_LEVELS.has(itemId)) return null;
    const discountStart = toTimestamp(goods.discount_start_time);
    const discountEnd = toTimestamp(goods.discount_end_time);
    const discounted = discountStart && discountEnd && discountStart <= now && now < discountEnd;
    const price = Number(discounted ? goods.discount_price : goods.price);
    const itemCount = Number(goods.item_count);
    const purchaseLimit = Number(goods.limit_count);
    const bought = Number(goods.bought_num);
    const maxPerPurchase = Number(config.one_buy_count);
    if (![price, itemCount, purchaseLimit, bought, maxPerPurchase].every(Number.isSafeInteger)
        || price < 0 || (!discounted && price === 0) || itemCount <= 0 || purchaseLimit < 0 || bought < 0
        || maxPerPurchase <= 0 || ![1001, 1004].includes(config.price_id)) return null;
    const endsAt = toTimestamp(goods.end_time);
    const unlocked = goods.unlocked && (!endsAt || now < endsAt);
    const maxCount = purchaseLimit > 0 ? Math.max(0, Math.min(maxPerPurchase, purchaseLimit - bought)) : maxPerPurchase;
    return { goodsId, itemId, itemCount, price: describeItem(config.price_id, price), maxCount: unlocked ? maxCount : 0 };
}

function normalizeTravel(state: TravelState | undefined) {
    const level = Number(state?.level?.level);
    if (!state || !Number.isSafeInteger(level) || level < 1) {
        return fail('PET_TRAVEL_UNAVAILABLE', '宠物游历状态暂不可用');
    }
    const dogStates = state.dogs?.states ?? [];
    const restUntilByDog = new Map((state.dogs?.rests ?? []).map(entry => [Number(entry.dog_id), toTimestamp(entry.rest_until)]));
    const now = getServerTimeSec() * 1000;
    const dogs = dogStates.flatMap((entry) => {
        const id = Number(entry.dog_id);
        if (!Number.isSafeInteger(id) || id <= 0) return [];
        const restUntil = restUntilByDog.get(id) ?? null;
        return [{
            id,
            name: getItemById(id)?.name || `宠物 ${id}`,
            idle: entry.status === 0 && (!restUntil || restUntil <= now),
            restUntil,
        }];
    });
    let status: 'idle' | 'preparing' | 'traveling' | 'returned' | 'unknown' = 'unknown';
    if (dogStates.some(dog => dog.status === 2)) status = 'traveling';
    else if (dogStates.some(dog => dog.status === 1)) status = 'preparing';
    else if (dogStates.some(dog => dog.status === 3)) status = 'returned';
    else if (state.status === 0 && dogStates.every(dog => dog.status === 0)) status = 'idle';
    const inventory = normalizeItems(state.inventory);
    const foodOffers = (state.goods ?? []).flatMap(goods => normalizeFoodOffer(goods, now) ?? []);
    const returnRewards = status === 'returned' ? normalizeSettlement(state.settlement) : [];
    return {
        level,
        status,
        dogs,
        startTime: toTimestamp(state.dogs?.departed_at),
        endTime: toTimestamp(state.dogs?.returns_at),
        pack: normalizeItems(state.pack?.food ? [state.pack.food] : [])[0] ?? null,
        packToy: normalizeItems(state.pack?.toy ? [state.pack.toy] : [])[0] ?? null,
        toys: inventory.filter(item => PET_TRAVEL_TOY_IDS.has(item.id)),
        foods: Array.from(PET_TRAVEL_FOOD_LEVELS, ([id, unlockLevel]) => ({
            ...describeItem(id, inventory.find(item => item.id === id)?.count ?? 0),
            unlockLevel,
            packLimit: PET_TRAVEL_FOOD_LIMIT,
            offer: foodOffers.find(offer => offer.itemId === id) ?? null,
        })),
        inventory,
        welcomeGift: state.initial_gift?.claimable ? normalizeItems(state.initial_gift.items) : [],
        canClaimWelcomeGift: state.initial_gift?.claimable === true,
        returnRewards,
        canClaimReturnReward: returnRewards.length > 0,
    };
}

async function callTravel(method: string, body = Buffer.alloc(0), canContinue?: () => boolean) {
    const options = canContinue ? { beforeSend: () => checkAutomation(canContinue) } : undefined;
    const reply = await sendMsgAsync(SERVICE, method, body, options);
    const replyType = method === 'BuyGoods' ? types.TravelBuyGoodsReply
        : method === 'ClaimSettle' ? types.TravelClaimSettleReply : types.TravelStateReply;
    const decoded = replyType.decode(reply.body);
    return {
        state: normalizeTravel(decoded.state),
        claimedRewards: normalizeSettlement(decoded.settlement),
        purchaseItems: normalizeItems(decoded.get_items),
        purchaseCosts: normalizeItems(decoded.cost_items),
    };
}

function readTravel() {
    if (!pendingRead) {
        pendingRead = callTravel('GetTravelInfo').then(reply => reply.state).finally(() => {
            pendingRead = null;
        });
    }
    return pendingRead;
}

function unlocked() {
    return Number(getUserState().level) >= PET_TRAVEL_UNLOCK_LEVEL;
}

async function getPetTravel() {
    if (pendingWrite) await pendingWrite.catch(() => {});
    const state = unlocked() ? await readTravel() : null;
    if (state && !writing) refreshRequired = false;
    return { state, farmUnlockLevel: PET_TRAVEL_UNLOCK_LEVEL, serverTime: getServerTimeSec() * 1000 };
}

async function readSentInvites() {
    const sent = await sendMsgAsync(SERVICE, 'ListSentInvites', Buffer.alloc(0), 8000);
    const reply = types.ListSentTravelInvitesReply.decode(sent.body);
    const friends = new Map<string, { gid: string; name: string; level: number; status: number }>();
    for (const entry of reply.entries ?? []) {
        const gid = String(entry.friend?.gid ?? '');
        const level = Number(entry.friend?.level);
        if (!/^[1-9]\d*$/.test(gid) || !Number.isSafeInteger(level) || level < PET_TRAVEL_UNLOCK_LEVEL) continue;
        const name = String(entry.friend.remark || entry.friend.name || '').trim();
        friends.set(gid, { gid, level, name: name || `好友 ${gid}`, status: entry.status });
    }
    return Array.from(friends.values());
}

function getInviteUntil(state: Awaited<ReturnType<typeof readTravel>>) {
    return state.status === 'traveling' && state.startTime
        ? Math.min(state.startTime + INVITE_WINDOW_MS, state.endTime ?? Infinity)
        : null;
}

async function getTravelCompanions() {
    if (!unlocked()) return null;

    const [state, friends, received] = await Promise.all([
        readTravel(),
        readSentInvites(),
        sendMsgAsync(SERVICE, 'ListReceivedInvites', Buffer.alloc(0), 8000),
    ]);
    return {
        friends,
        inviteUntil: getInviteUntil(state),
        serverTime: getServerTimeSec() * 1000,
        receivedEmpty: received.body.length === 0,
    };
}

async function operateTravelCompanions(action: string, input: { gid?: unknown } = {}) {
    if (action !== 'invite') fail('PET_TRAVEL_INVALID_ACTION', '未知的同游操作');
    if (!unlocked()) fail('PET_TRAVEL_LOCKED', '种植等级达到 30 级后可开启宠物游历');
    const gid = input?.gid;
    if (typeof gid !== 'string' || !/^[1-9]\d{0,18}$/.test(gid)) {
        fail('PET_TRAVEL_INVITE_UNAVAILABLE', '这位好友暂不可邀请，请刷新同游名单');
    }
    if (companionWriting) fail('PET_TRAVEL_BUSY', '正在处理游历操作，请稍后刷新');

    companionWriting = true;
    try {
        const [state, friends] = await Promise.all([readTravel(), readSentInvites()]);
        const inviteUntil = getInviteUntil(state);
        if (!inviteUntil || getServerTimeSec() * 1000 >= inviteUntil) {
            fail('PET_TRAVEL_INVITE_CLOSED', '本次同游邀请时段已结束');
        }
        if (!friends.some(friend => friend.gid === gid && friend.status === 0)) {
            fail('PET_TRAVEL_INVITE_UNAVAILABLE', '这位好友暂不可邀请，请刷新同游名单');
        }

        const request = Buffer.from(types.SendTravelInviteRequest.encode({ friend_gids: [gid] }).finish());
        try {
            const reply = await sendMsgAsync(SERVICE, 'SendInvite', request, 8000);
            const receipt = types.SendTravelInviteReply.decode(reply.body);
            const snapshot = await getTravelCompanions();
            if (receipt.invite_id && snapshot?.friends.some(friend => friend.gid === gid && friend.status === 1)) return snapshot;
        } catch (error) {
            if (error instanceof GatewayError && error.methodName === 'SendInvite') throw error;
        }
        return fail('PET_TRAVEL_INVITE_RESULT_UNKNOWN', '同游邀请结果待确认，请先刷新名单');
    } finally {
        companionWriting = false;
    }
}

async function getPostcardInbox() {
    if (!unlocked()) return null;
    const response = await sendMsgAsync(CARD_BOOK_SERVICE, 'GetCardInbox', Buffer.alloc(0), 8000);
    return { empty: response.body.length === 0 };
}

async function operatePetTravel(
    action: string,
    input: TravelOperationInput = {},
    canContinue?: () => boolean,
) {
    if (action !== 'claim-welcome' && action !== 'claim-return' && action !== 'start' && action !== 'buy-food') {
        fail('PET_TRAVEL_INVALID_ACTION', '未知的宠物游历操作');
    }
    const stopped = checkAutomation(canContinue);
    if (stopped) throw stopped;
    if (!unlocked()) fail('PET_TRAVEL_LOCKED', '种植等级达到 30 级后可开启宠物游历');
    if (writing) fail('PET_TRAVEL_BUSY', '正在处理游历操作，请稍后刷新');
    if (refreshRequired) fail('PET_TRAVEL_RESULT_UNKNOWN', '游历操作结果待确认，请先刷新状态');

    writing = true;
    try {
        const { state } = await getPetTravel();
        if (!state) fail('PET_TRAVEL_LOCKED', '种植等级达到 30 级后可开启宠物游历');
        let method = 'ClaimInitialItem';
        let body = Buffer.alloc(0);
        let purchase: { itemId: number; itemCount: number; currencyId: number; cost: number; previousStock: number } | undefined;

        if (action === 'claim-welcome') {
            if (!state.canClaimWelcomeGift) fail('PET_TRAVEL_GIFT_UNAVAILABLE', '见面礼已领取或暂不可领取');
        } else if (action === 'claim-return') {
            if (!state.canClaimReturnReward) fail('PET_TRAVEL_RETURN_UNAVAILABLE', '归来奖励已领取或暂不可领取');
            method = 'ClaimSettle';
        } else if (action === 'buy-food') {
            const food = state.foods.find(item => item.offer?.goodsId === input.goodsId);
            const offer = food?.offer;
            if (!food || !offer || food.unlockLevel > state.level || offer.maxCount < 1) {
                fail('PET_TRAVEL_FOOD_UNAVAILABLE', '该旅行食物暂不可购买，请刷新后重试');
            }
            const { count, expectedOffer } = input;
            if (typeof count !== 'number' || !Number.isSafeInteger(count) || count < 1 || count > offer.maxCount) {
                fail('PET_TRAVEL_PURCHASE_QUANTITY', '购买数量超出当前商品限额');
            }
            if (expectedOffer?.priceId !== offer.price.id || expectedOffer.unitPrice !== offer.price.count
                || expectedOffer.itemCount !== offer.itemCount) {
                fail('PET_TRAVEL_PRICE_CHANGED', '价格或商品数量已变化，请刷新后重新确认');
            }
            const cost = offer.price.count * count;
            const itemCount = offer.itemCount * count;
            if (!Number.isSafeInteger(cost) || !Number.isSafeInteger(itemCount)) {
                fail('PET_TRAVEL_PURCHASE_QUANTITY', '购买数量超出当前商品限额');
            }
            purchase = { itemId: food.id, itemCount, currencyId: offer.price.id, cost, previousStock: food.count };
            method = 'BuyGoods';
            body = Buffer.from(types.TravelBuyGoodsRequest.encode({ goods_id: offer.goodsId, num: count }).finish());
        } else {
            if (state.status !== 'idle' || state.canClaimWelcomeGift) {
                fail('PET_TRAVEL_CANNOT_START', '当前无法出发，请刷新游历状态');
            }
            const { dogId, foodId, count, toyId = 0 } = input;
            const food = state.foods.find(item => item.id === foodId);
            const toy = state.toys.find(item => item.id === toyId);
            if (!state.dogs.some(dog => dog.id === dogId && dog.idle)
                || !food || state.level < food.unlockLevel
                || typeof count !== 'number' || !Number.isSafeInteger(count)
                || count < 1 || count > Math.min(food.packLimit, food.count)) {
                fail('PET_TRAVEL_INVALID_PACK', '宠物或行囊数量已变化，请刷新后重新选择');
            }
            if (toyId !== 0 && !toy) fail('PET_TRAVEL_TOY_UNAVAILABLE', '所选玩具库存不足，请刷新行囊后重试');
            method = 'PlaceItem';
            body = Buffer.from(types.PlaceTravelItemRequest.encode({
                food: { id: food.id, count },
                ...(toy ? { toy: { id: toy.id, count: 1 } } : {}),
                dog_id: dogId,
                field_4: 0,
                field_5: 0,
                field_6: Buffer.alloc(0),
            }).finish());
        }

        // 刷新与操作先后到达时，新的状态读取等待服务器处理该写请求。
        try {
            pendingWrite = callTravel(method, body, canContinue);
            const { state: next, claimedRewards, purchaseItems, purchaseCosts } = await pendingWrite;
            let confirmed = !next.canClaimWelcomeGift;
            if (action === 'start') {
                confirmed = (next.status === 'preparing' || next.status === 'traveling')
                    && next.dogs.some(dog => dog.id === input.dogId && !dog.idle)
                    && next.pack?.id === input.foodId && next.pack?.count === input.count
                    && (next.packToy?.id ?? 0) === (input.toyId ?? 0) && (!next.packToy || next.packToy.count === 1);
            } else if (action === 'claim-return') {
                confirmed = next.status === 'idle' && claimedRewards.length > 0;
            } else if (purchase) {
                const { itemId, itemCount, currencyId, cost, previousStock } = purchase;
                confirmed = purchaseItems.length === 1 && purchaseItems[0].id === itemId && purchaseItems[0].count === itemCount
                    && purchaseCosts.every(item => item.id === currencyId)
                    && purchaseCosts.reduce((total, item) => total + item.count, 0) === cost
                    && (next.foods.find(item => item.id === itemId)?.count ?? 0) >= previousStock + itemCount;
            }
            if (!confirmed) throw new Error('游历回执与当前操作不匹配');
            return {
                state: next,
                farmUnlockLevel: PET_TRAVEL_UNLOCK_LEVEL,
                serverTime: getServerTimeSec() * 1000,
                claimedRewards,
            };
        } catch (error) {
            if (error instanceof GatewayError || (error as { code?: string } | null)?.code === 'PET_TRAVEL_STOPPED') throw error;
            refreshRequired = true;
            if (action === 'buy-food') return fail('PET_TRAVEL_PURCHASE_UNKNOWN', '购买结果待确认，请刷新并检查库存后再操作');
            return fail('PET_TRAVEL_RESULT_UNKNOWN', '游历操作结果待确认，请先刷新状态');
        }
    } finally {
        pendingWrite = null;
        writing = false;
    }
}

export { getPetTravel, getPostcardInbox, getTravelCompanions, operatePetTravel, operateTravelCompanions };
