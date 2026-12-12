const assert = require('node:assert/strict');
const test = require('node:test');
const { loadProto, types } = require('../dist/utils/proto');
const {
    RANCH_AUTOMATION_DEFAULTS,
    isRanchMarketCurrencyEnabled,
    isRanchMarketEnabled,
    migrateRanchMarketAutomation,
} = require('../dist/config/ranch-automation');

// 2026-12-09 QQ 客户端 1.18.0.7，去掉网关外壳的商品目录和兑换回包。
const rareShopReply = Buffer.from(
    'CAESEQgBEI/MASDpByjAuAIwATgDEhEIAhCgngEg6QcooJwBMAE4BxIRCAMQoZ0BIOkHKKCcATABOAcSDwgEENqdASDpByignAE4BxoECAEYARoLCAIYASIFCOwHEB4iBiCAmevYBjCSTg==',
    'base64',
);
const rareShopRestocked = Buffer.from(
    'CAISEQgBEOWlARgIIOkHKKCcATgIEhUIAhCwoAEYCCDpByiQTjABOAhCATUSEwgDEKSgARgHIOkHKKCcATABOAcSFggEEM6cARgBIOwHKAwwATgBQgM3LjUaBggBEAEYARoLCAIYASIFCOwHEB4iBiCAmevYBjCSTg==',
    'base64',
);
const rareShopBuyReply = Buffer.from(
    'ChEIAxCkoAEg6QcooJwBMAE4BxIWCKSgARAHGICSuMOY/v///wEwkAE4ARoHCOkHEODFCCIGIICZ69gG',
    'base64',
);

test('one-key planting uses the wire format of the captured per-layout RPC', async () => {
    await loadProto();
    const { encodePlantRequest } = require('../dist/services/farm/api');
    const captured = Buffer.from('120708c89c011201061801', 'hex');
    const request = types.PlantRequest.decode(captured);
    assert.equal(request.is_one_key, true);
    assert.equal(Number(request.items[0].seed_id), 20040);
    assert.deepEqual(request.items[0].land_ids.map(Number), [6]);
    assert.deepEqual(Buffer.from(encodePlantRequest(20040, [6], true)), captured);
});

test('rare shop catalog uses the rotating shop RPC and decodes sold-out offers and refresh options', async (t) => {
    await loadProto();
    const network = require('../dist/utils/network');
    const warehouse = require('../dist/services/warehouse');
    const pay = require('../dist/services/pay');
    t.mock.method(require('../dist/utils/utils'), 'getServerTimeSec', () => 1796795272);
    t.mock.method(network, 'sendMsgAsync', async (service, method, body) => {
        assert.equal(service, 'gamepb.shoppb.ShopService');
        assert.equal(method, 'RefreshShopInfo');
        assert.equal(Buffer.from(body).toString('hex'), '0808');
        return { body: rareShopReply };
    });
    t.mock.method(warehouse, 'getBag', async () => ({ item_bag: { items: [{ id: 1001, count: 40000 }] } }));
    t.mock.method(pay, 'getDiamondBalance', async () => 0);
    const { getRareShop } = require('../dist/services/commerce');
    const catalog = await getRareShop();
    assert.equal(catalog.shopId, 8);
    assert.equal(catalog.rotationId, 1);
    assert.equal(catalog.serverTime / 1000 + catalog.refreshCountdown, 1796918400);
    assert.deepEqual(catalog.currencies.map(item => [item.id, item.count]), [[1001, 40000], [1004, 0]]);
    assert.deepEqual(catalog.goods.map(good => [
        good.id, good.rewards[0].id, good.rewards[0].count, good.price.count, good.recommended, good.purchaseStatus,
    ]), [
        [1, 26127, 3, 120000, true, 'sold_out'],
        [2, 20256, 7, 140000, true, 'sold_out'],
        [3, 20129, 7, 140000, true, 'sold_out'],
        [4, 20186, 7, 140000, false, 'sold_out'],
    ]);
    assert.deepEqual(catalog.refreshOptions.map(option => [option.type, option.remaining, option.cost?.count ?? 0]),
        [[1, 1, 0], [2, 1, 30]]);
});

test('rare shop buys the full quoted pack with a captured version, slot and seed count', async (t) => {
    await loadProto();
    const network = require('../dist/utils/network');
    const warehouse = require('../dist/services/warehouse');
    const pay = require('../dist/services/pay');
    t.mock.method(warehouse, 'getBag', async () => ({ item_bag: { items: [{ id: 1001, count: 300000 }] } }));
    t.mock.method(pay, 'getDiamondBalance', async () => 0);

    let purchases = 0;
    t.mock.method(network, 'sendMsgAsync', async (service, method, body) => {
        assert.equal(service, 'gamepb.shoppb.ShopService');
        if (method === 'RefreshShopInfo') {
            if (!purchases) return { body: rareShopRestocked };
            const catalog = types.RefreshShopInfoReply.decode(rareShopRestocked);
            catalog.goods[2].remaining_count = 0;
            return { body: types.RefreshShopInfoReply.encode(catalog).finish() };
        }
        assert.equal(method, 'RefreshShopBuy');
        assert.equal(Buffer.from(body).toString('hex'), '0808100218032007');
        purchases++;
        return { body: rareShopBuyReply };
    });
    const { getRareShop, purchaseRareShop } = require('../dist/services/commerce');
    const catalog = await getRareShop();
    assert.equal(catalog.rotationId, 2);
    assert.equal(catalog.goods[1].price.count, 80000);
    assert.equal(catalog.goods[1].discountText, '5折');
    assert.equal(catalog.refreshOptions[0].remaining, 0);
    const goods = catalog.goods[2];
    const expected = { rotationId: catalog.rotationId, nextRefreshAt: catalog.nextRefreshAt, price: goods.price, rewards: goods.rewards };
    await assert.rejects(purchaseRareShop(3, 1, { ...expected, rotationId: 1 }), { code: 'SHOP_OFFER_CHANGED' });
    await assert.rejects(purchaseRareShop(3, 7, expected), { code: 'PURCHASE_LIMIT_EXCEEDED' });
    assert.equal(purchases, 0);
    const result = await purchaseRareShop(3, 1, expected);
    assert.deepEqual(result.purchase.rewards.map(item => [item.id, item.count]), [[20516, 7]]);
    assert.equal(result.catalog.goods[2].purchaseStatus, 'sold_out');
    await assert.rejects(purchaseRareShop(3, 1, expected), { code: 'GOODS_SOLD_OUT' });
    assert.equal(purchases, 1);
});

test('close friend status uses the verified read requests and distinguishes unknown replies from empty lists', async (t) => {
    const network = require('../dist/utils/network');
    const { CONFIG } = require('../dist/config/config');
    const previous = CONFIG.platform;
    t.after(() => { CONFIG.platform = previous; });

    const requests = new Map();
    let hasUnknownData = false;
    t.mock.method(network, 'sendMsgAsync', async (service, method, body) => {
        assert.equal(service, 'gamepb.closefriendpb.CloseFriendService');
        requests.set(method, body.toString('hex'));
        if (method === 'GetCloseFriends')
            return { body: Buffer.from(hasUnknownData ? '0a0208011801' : '1801', 'hex') };
        if (method === 'GetCloseFriendInteractions' && hasUnknownData)
            throw new Error('temporarily unavailable');
        return { body: Buffer.alloc(0) };
    });
    const { getCloseFriendStatus } = require('../dist/services/friend/close-friends');
    for (const platform of ['qq', 'wx']) {
        await t.test(platform, async () => {
            CONFIG.platform = platform;
            requests.clear();
            hasUnknownData = false;
            assert.deepEqual(await getCloseFriendStatus(), {
                relations: 'empty', candidates: 'empty', applications: 'empty', interactions: 'empty',
            });
            assert.deepEqual(Object.fromEntries(requests), {
                GetCloseFriends: '', GetCloseFriendCandidates: '', GetCloseFriendApplications: '', GetCloseFriendInteractions: '0801',
            });

            hasUnknownData = true;
            assert.deepEqual(await getCloseFriendStatus(), {
                relations: 'unverified', candidates: 'empty', applications: 'empty', interactions: 'unavailable',
            });
        });
    }
});

test('captured gold-ticket exchange is independently opt-in and wakes the ranch on pinecone gains', async () => {
    await loadProto();
    const captured = Buffer.from('CioIAxABGO8HIMC4AijwBzBQUAVYAmIRCgzmnIDkvY7nrYnnuqcSATVokQMSEgjvBxDAuAIYgJK4w5j+////AQ==', 'base64');
    const result = types.RanchRotationBuyGoodsReply.decode(captured);
    assert.deepEqual([result.card.goods_id, result.card.cost_item_id, result.card.cost_count, result.card.limit_count,
        result.card.limit_used, result.awards[0].id, result.awards[0].count].map(Number), [401, 1008, 80, 5, 2, 1007, 40000]);

    const legacy = migrateRanchMarketAutomation({ ranch_market_organic: true });
    assert.equal(legacy.ranch_market_organic_pinecone, true);
    assert.equal(legacy.ranch_market_gold_pinecone, undefined);
    assert.equal(RANCH_AUTOMATION_DEFAULTS.ranch_market_gold_pinecone, false);
    const goldOnly = { ranch_market_organic: false, ranch_market_gold_pinecone: true };
    assert.equal(isRanchMarketEnabled(goldOnly), true);
    assert.equal(isRanchMarketCurrencyEnabled(goldOnly, 1008), true);
    assert.equal(isRanchMarketCurrencyEnabled(goldOnly, 7002), false);
});
