const assert = require('node:assert/strict');
const test = require('node:test');
const { buildActivityDirectory } = require('../dist/services/activity-center');
const network = require('../dist/utils/network');
const utils = require('../dist/utils/utils');
const warehouse = require('../dist/services/warehouse');
const { loadProto, types } = require('../dist/utils/proto');

const groupId = '2026111707';
const activityId = '2026111708';

test('the three captured activity IDs resolve to one activity page', () => {
    const windows = [groupId, activityId, '2026111709'].map(id => ({ id, beginTime: 100, endTime: 200 }));
    const directory = buildActivityDirectory(windows, null, null, null, null);
    assert.equal(directory.length, 1);
    assert.equal(directory[0].name, '以薯换福');
    assert.equal(directory[0].detailTarget, 'sweet-potato');
    assert.deepEqual(directory[0].activityIds, [groupId, activityId, '2026111709']);
});

test('sweet potato request and receipt layouts match the published capture vectors', async () => {
    await loadProto();
    // Recorded protocol vectors: 1157261129/qq-farm-auto@436ea19, core/tests/yishuhuanfu-proto.test.js.
    const vectors = [
        [91, { claim_seed: {} }, '08dc8590c607105bfa0b00'],
        [95, { records: {} }, '08dc8590c607105f9a0c00'],
        [96, { exchange: { index: 10, count: 1 } }, '08dc8590c6071060a20c04080a1001'],
        [97, { catalog: {} }, '08dc8590c6071061aa0c00'],
    ];
    for (const [command, payload, hex] of vectors) {
        const request = types.SweetPotatoRequest.encode({ activity_id: activityId, command, ...payload }).finish();
        assert.equal(Buffer.from(request).toString('hex'), hex);
    }
    const sale = types.SweetPotatoReply.decode(Buffer.from(
        '08dc8590c607105d8a0c1108e00310900118809c0420c03e28809c04', 'hex',
    ));
    assert.equal(Number(sale.command), 93);
    assert.equal(Number(sale.sell.total), Number(sale.sell.unit_price) * Number(sale.sell.count));
    const exchange = types.SweetPotatoReply.decode(Buffer.from(
        '08dc8590c6071060a20c2408d83612170881f1041001188092b8c398feffffff013085bc01380118a8e50320012801', 'hex',
    ));
    assert.equal(Number(exchange.exchange.unit_price), 7000);
    assert.equal(Number(exchange.exchange.grant.item_id), 80001);
    assert.equal(Number(exchange.exchange.grant.count), 1);
});

test('activity writes recheck quotes and catalog, and an ambiguous receipt blocks further writes', async (t) => {
    await loadProto();
    const writes = [];
    let exchangeReceiptConfirmed = true;
    let saleReceiptConfirmed = true;
    const group = {
        activity: { activity_id: groupId, begin_time: 100, end_time: 300 },
        children: [{
            activity: { activity_id: activityId },
            sweet_potato_shop: {
                claims: {},
                blessing_coins: 14000,
                base_price: 152,
                share_price_bonus: 66,
                pending_commission: 25,
            },
        }],
    };
    t.mock.method(utils, 'getServerTimeSec', () => 200);
    t.mock.method(network, 'getUserState', () => ({ gid: 1234 }));
    t.mock.method(warehouse, 'getBag', async () => ({ items: [{ id: 1032, count: 5 }] }));
    t.mock.method(network, 'sendMsgAsync', async (service, method, body) => {
        assert.equal(service, 'gamepb.activitypb.ActivityService');
        if (method === 'GetGroup') {
            assert.equal(String(types.GetGroupRequest.decode(body).group_id), groupId);
            return { body: types.GetGroupReply.encode({ group }).finish() };
        }
        assert.equal(method, 'Operate');
        const request = types.SweetPotatoRequest.decode(body);
        assert.equal(String(request.activity_id), activityId);
        const command = Number(request.command);
        const response = { activity_id: activityId, command };
        if (command === 92) {
            response.quote = { price: { owner: { gid: 1234 }, base_price: 152, share_price_bonus: 66, quota: 0 } };
        } else if (command === 97) {
            response.catalog = { goods: [{ index: 10, price: 7000, status: 2, limit: 2, field_5: 1, field_6: 1 }] };
        } else {
            writes.push(command);
            if (command === 96 && exchangeReceiptConfirmed) {
                assert.equal(Number(request.exchange.count), 1);
                response.exchange = { unit_price: 7000, grant: { item_id: 80001, count: 1 }, balance: 7000 };
            }
            if (command === 93 && saleReceiptConfirmed) {
                assert.equal(String(request.sell.shop_gid), '1234');
                response.sell = { count: 1, unit_price: 218, total: 218, balance: 14218 };
            }
        }
        return { body: types.SweetPotatoReply.encode(response).finish() };
    });
    const service = require('../dist/services/sweet-potato-activity');
    const activity = await service.getSweetPotatoActivity();
    assert.equal(activity.shop.price, 218);
    assert.equal(activity.inventory.sweetPotatoes, 5);
    const [goods] = await service.getSweetPotatoCatalog();
    assert.equal(goods.remaining, 1);

    const sell = { count: 1, unitPrice: 218 };
    const order = { count: 1, unitPrice: 7000, index: 10, itemId: 80001 };
    await assert.rejects(service.operateSweetPotatoActivity('sell', { ...sell, unitPrice: 217 }), {
        code: 'SWEET_POTATO_PRICE_CHANGED',
    });
    await assert.rejects(service.operateSweetPotatoActivity('exchange', { ...order, count: 2 }), {
        code: 'SWEET_POTATO_CATALOG_CHANGED',
    });
    assert.deepEqual(writes, []);
    assert.match((await service.operateSweetPotatoActivity('sell', sell)).message, /218/);
    assert.match((await service.operateSweetPotatoActivity('exchange', order)).message, /化肥/);

    saleReceiptConfirmed = false;
    await assert.rejects(service.operateSweetPotatoActivity('sell', sell), { code: 'SWEET_POTATO_RESULT_UNKNOWN' });
    await assert.rejects(service.operateSweetPotatoActivity('sell', sell), { code: 'SWEET_POTATO_RESULT_UNKNOWN' });
    assert.deepEqual(writes, [93, 96, 93]);
    assert.equal((await service.getSweetPotatoActivity()).refreshRequired, false);
    exchangeReceiptConfirmed = false;
    await assert.rejects(service.operateSweetPotatoActivity('exchange', order), { code: 'SWEET_POTATO_RESULT_UNKNOWN' });
    assert.deepEqual(writes, [93, 96, 93, 96]);
});
