const assert = require('node:assert/strict');
const test = require('node:test');
const network = require('../dist/utils/network');
const { loadProto, types } = require('../dist/utils/proto');
const warehouse = require('../dist/services/warehouse');
const activityWindows = require('../dist/services/activity-windows');
const friend = require('../dist/services/friend/api');

const RABBIT = 6011;
const FRIEND = 42;

async function harness(t, { locked = false, failRefresh = false } = {}) {
    await loadProto();
    const calls = [];
    const requests = [];
    const stack = { id: RABBIT, uid: '9007199254740993', count: 2, locked };
    t.mock.method(network, 'getUserState', () => ({ gid: 41 }));
    t.mock.method(activityWindows, 'getSellConditionContext', async () => ({ nowSec: 1 }));
    t.mock.method(warehouse, 'getBag', async (options) => {
        calls.push(options?.fresh ? 'FreshBag' : 'Bag');
        if (options?.fresh && failRefresh) throw new Error('inventory read timed out');
        return { item_bag: { items: [stack, { id: RABBIT, uid: 8, count: 5, locked: true }] } };
    });
    t.mock.method(friend, 'enterFriendFarm', async (gid) => {
        assert.equal(gid, FRIEND);
        calls.push('Enter');
        return { basic: { gid } };
    });
    t.mock.method(friend, 'leaveFriendFarm', async (gid) => {
        assert.equal(gid, FRIEND);
        calls.push('Leave');
    });
    t.mock.method(network, 'sendMsgAsync', async (service, method, body) => {
        assert.equal(service, 'gamepb.itempb.ItemService');
        assert.equal(method, 'Use');
        calls.push('Use');
        requests.push(types.UseRequest.decode(body));
        stack.count--;
        return { body: types.UseReply.encode({ used_items: [{ id: RABBIT, count: 1, uid: stack.uid }] }).finish() };
    });
    const servicePath = require.resolve('../dist/services/friend-interaction-items');
    delete require.cache[servicePath];
    return { service: require(servicePath), calls, requests, uid: stack.uid };
}

test('a rabbit uses an unlocked bag stack on the whole friend farm and refreshes stock', async (t) => {
    const { service, calls, requests, uid } = await harness(t);
    const { items } = await service.getFriendInteractionItems();
    assert.deepEqual(items.map(({ itemId, name, targetKind, count, selfUsable }) =>
        ({ itemId, name, targetKind, count, selfUsable })), [
        { itemId: String(RABBIT), name: '小兔子', targetKind: 'farm', count: 2, selfUsable: false },
    ]);

    const result = await service.useFriendFarmInteractionItem(FRIEND, RABBIT);
    assert.deepEqual(calls, ['Bag', 'Bag', 'Enter', 'Use', 'Leave', 'FreshBag']);
    assert.equal(requests.length, 1);
    const [request] = requests;
    assert.equal(Number(request.item.id), RABBIT);
    assert.equal(Number(request.item.count), 1);
    assert.equal(String(request.item.uid), uid);
    assert.equal(Number(request.target.host_gid), FRIEND);
    assert.deepEqual(request.target.land_ids, []);
    assert.equal(Object.hasOwn(request.target, 'use_config_id'), true);
    assert.equal(Number(request.target.use_config_id), 0);
    assert.equal(result.successCount, 1);
    assert.equal(result.items[0].count, 1);
});

test('a rabbit is unavailable through the plot routes and when all stacks are locked', async (t) => {
    const { service, calls } = await harness(t, { locked: true });
    assert.deepEqual((await service.getFriendInteractionItems()).items, []);
    await assert.rejects(service.useSelfInteractionItemBatch(RABBIT, [1]), { code: 'SELF_INTERACTION_ITEM_UNSUPPORTED' });
    await assert.rejects(service.useFriendInteractionItemBatch(FRIEND, RABBIT, [1]), { code: 'FRIEND_INTERACTION_ITEM_UNSUPPORTED' });
    await assert.rejects(service.useFriendFarmInteractionItem(FRIEND, RABBIT), { code: 'FRIEND_INTERACTION_ITEM_UNAVAILABLE' });
    assert.deepEqual(calls, ['Bag', 'Bag']);
});

test('a confirmed rabbit use stays successful if the subsequent inventory read fails', async (t) => {
    const { service, calls } = await harness(t, { failRefresh: true });
    const result = await service.useFriendFarmInteractionItem(FRIEND, RABBIT);
    assert.equal(result.successCount, 1);
    assert.equal(result.refreshRequired, true);
    assert.equal(result.items, null);
    assert.deepEqual(calls, ['Bag', 'Enter', 'Use', 'Leave', 'FreshBag']);
});
