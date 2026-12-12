const assert = require('node:assert/strict');
const test = require('node:test');
const network = require('../dist/utils/network');
const store = require('../dist/models/store');
const activityWindows = require('../dist/services/activity-windows');
const { loadProto, types } = require('../dist/utils/proto');

test('the sweet potato seed shown in the bag strategy is planted in saved priority order', async (t) => {
    await loadProto();
    const seedId = 20307;
    const otherSeedId = 20306;
    const landId = 1;
    const items = [
        { id: otherSeedId, uid: 1, count: 4 },
        { id: seedId, uid: 2, count: 2 },
        { id: seedId, uid: 3, count: 3 },
        { id: seedId, uid: 4, count: 30, locked: true },
        { id: 40307, uid: 5, count: 24 },
        { id: 1040307, uid: 6, count: 6 },
    ];
    const plantRequests = [];
    const sellRequests = [];
    t.mock.method(network, 'getUserState', () => ({ level: 100 }));
    t.mock.method(store, 'isAutomationOn', key => key === 'sell');
    t.mock.method(activityWindows, 'getSellConditionContext', async () => ({ nowSec: 1 }));
    t.mock.method(network, 'sendMsgAsync', async (service, method, body) => {
        if (method === 'Bag') {
            assert.equal(service, 'gamepb.itempb.ItemService');
            return { body: types.BagReply.encode({ item_bag: { items } }).finish() };
        }
        if (method === 'Sell') {
            sellRequests.push(...types.SellRequest.decode(body).items.map(item => Number(item.id)));
            throw new Error('Activity fruits must not be automatically sold');
        }
        assert.equal(service, 'gamepb.plantpb.PlantService');
        assert.equal(method, 'Plant');
        const request = types.PlantRequest.decode(body);
        assert.equal(request.is_one_key, true);
        plantRequests.push(...request.items.map((item) => ({
            seedId: Number(item.seed_id),
            landIds: item.land_ids.map(Number),
        })));
        return {
            body: types.PlantReply.encode({
                land: [{ id: landId, unlocked: true, plant: { id: 1020307 } }],
            }).finish(),
        };
    });

    const accountId = '__sweet_potato_bag_priority_test__';
    const { globalConfig } = require('../dist/models/store/shared-state');
    t.after(() => { delete globalConfig.accountConfigs[accountId]; });
    store.applyConfigSnapshot({ bagSeedPriority: [seedId, otherSeedId] }, { accountId, persist: false });
    const savedPriority = store.getBagSeedPriority(accountId);
    assert.deepEqual(savedPriority, [seedId, otherSeedId]);
    t.mock.method(store, 'getBagSeedPriority', () => savedPriority);

    const { getBagDetail, getBagSeeds, sellAllFruits } = require('../dist/services/warehouse');
    const { plantFromBagSeeds } = require('../dist/services/farm/planting');
    const config = require('../dist/config/gameConfig');

    const seeds = await getBagSeeds();
    assert.deepEqual(seeds.map(seed => seed.seedId), [otherSeedId, seedId]);
    assert.deepEqual(seeds.find(seed => seed.seedId === seedId), {
        seedId, name: '红薯', count: 5, requiredLevel: 0,
        image: '/game-config/seed_images_named/seed_images/40307.png',
        plantSize: 1,
    });
    assert.equal(config.getPlantById(1020307).seed_id, seedId);
    assert.equal(config.getPlantByFruitId(40307).seed_id, seedId);
    assert.equal(config.getItemById(1040307).name, '黄金·红薯');

    const result = await plantFromBagSeeds([landId], undefined, { propagateErrors: true });
    assert.deepEqual(plantRequests, [{ seedId, landIds: [landId] }]);
    assert.deepEqual(result.plantedLandIds, [landId]);
    assert.deepEqual(result.remainingLandIds, []);

    const bag = await getBagDetail();
    assert.equal(bag.items.find(item => item.id === 40307).sellable, true);
    await sellAllFruits();
    assert.deepEqual(sellRequests, []);
});
