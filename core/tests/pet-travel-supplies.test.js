const assert = require('node:assert/strict');
const test = require('node:test');
const capture = require('./fixtures/pet-travel-supplies-capture.json');
const network = require('../dist/utils/network');
const utils = require('../dist/utils/utils');
const { loadProto, types } = require('../dist/utils/proto');

test('travel replays shopping and departure with a toy and validates purchases before sending', async (t) => {
    await loadProto();
    t.mock.method(network, 'getUserState', () => ({ level: 32 }));
    t.mock.method(utils, 'getServerTimeSec', () => capture.time);
    let snapshot = Buffer.from(capture.before, 'hex');
    const buyReply = Buffer.from(capture.buyReply, 'hex');
    let invalidReceipt = true;
    const writes = [];
    t.mock.method(network, 'sendMsgAsync', async (service, method, request) => {
        assert.equal(service, 'gamepb.travelpb.TravelService');
        if (method === 'GetTravelInfo') return { body: snapshot };
        writes.push(method);
        if (method === 'BuyGoods') {
            assert.equal(request.toString('hex'), capture.buyRequest);
            const reply = types.TravelBuyGoodsReply.decode(buyReply);
            if (invalidReceipt) {
                reply.cost_items = [{ id: 1004, count: 20 }];
                return { body: types.TravelBuyGoodsReply.encode(reply).finish() };
            }
            snapshot = Buffer.from(types.TravelStateReply.encode({ state: reply.state }).finish());
            return { body: buyReply };
        }
        assert.equal(method, 'PlaceItem');
        assert.equal(request.toString('hex'), capture.departureRequest);
        snapshot = Buffer.from(capture.departureReply, 'hex');
        return { body: snapshot };
    });

    const { getPetTravel, operatePetTravel } = require('../dist/services/pet-travel');
    const { state: before } = await getPetTravel();
    const sausage = before.foods.find(food => food.id === 8010011);
    const tofu = before.foods.find(food => food.id === 8010014);
    const locked = before.foods.find(food => food.id === 8010021);
    assert.equal(before.status, 'idle');
    assert.equal(sausage.count, 0);
    assert.equal(sausage.offer.goodsId, 30001);
    assert.equal(sausage.offer.maxCount, 99);
    assert.deepEqual([sausage.offer.price.id, sausage.offer.price.count], [1001, 10000]);
    assert.deepEqual([tofu.offer.price.id, tofu.offer.price.count], [1004, 20]);
    assert.equal(locked.offer.maxCount, 0);
    assert.deepEqual(before.toys.map(item => [item.id, item.count]), [[70110003, 4]]);

    const purchase = { goodsId: 30001, count: 1, expectedOffer: { priceId: 1001, unitPrice: 10000, itemCount: 1 } };
    await assert.rejects(operatePetTravel('buy-food', { ...purchase, goodsId: 30005 }), { code: 'PET_TRAVEL_FOOD_UNAVAILABLE' });
    await assert.rejects(operatePetTravel('buy-food', { ...purchase, count: 100 }), { code: 'PET_TRAVEL_PURCHASE_QUANTITY' });
    await assert.rejects(operatePetTravel('buy-food', {
        ...purchase, expectedOffer: { ...purchase.expectedOffer, unitPrice: 9999 },
    }), { code: 'PET_TRAVEL_PRICE_CHANGED' });
    assert.deepEqual(writes, []);

    await assert.rejects(operatePetTravel('buy-food', purchase), { code: 'PET_TRAVEL_PURCHASE_UNKNOWN' });
    await assert.rejects(operatePetTravel('buy-food', purchase), { code: 'PET_TRAVEL_RESULT_UNKNOWN' });
    assert.deepEqual(writes, ['BuyGoods']);
    await getPetTravel();
    invalidReceipt = false;
    const { state: purchased } = await operatePetTravel('buy-food', purchase);
    assert.equal(purchased.foods.find(food => food.id === sausage.id).count, 1);
    assert.equal(purchased.status, 'idle');

    const departure = { dogId: 90003, foodId: sausage.id, count: 1, toyId: 70110003 };
    await assert.rejects(operatePetTravel('start', { ...departure, toyId: 70110001 }), { code: 'PET_TRAVEL_TOY_UNAVAILABLE' });
    const { state: preparing } = await operatePetTravel('start', departure);
    assert.equal(preparing.status, 'preparing');
    assert.deepEqual([preparing.packToy.id, preparing.packToy.count], [70110003, 1]);
    assert.equal(preparing.toys[0].count, 3);
    assert.equal(preparing.foods.find(food => food.id === sausage.id).count, 0);
    assert.deepEqual(writes, ['BuyGoods', 'BuyGoods', 'PlaceItem']);
});
