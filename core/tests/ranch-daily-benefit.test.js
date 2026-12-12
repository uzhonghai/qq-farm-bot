const assert = require('node:assert/strict');
const test = require('node:test');

function gift(goodsId, rewardCount, boughtCount = 0) {
    return {
        goods_id: String(goodsId),
        is_free: true,
        is_available: boughtCount === 0,
        price: { count: '0' },
        purchase_limit: { limit_type: 1, bought_count: String(boughtCount), limit_count: '1' },
        reward_items: [{ id: 80021, count: String(rewardCount) }],
    };
}

function harness(goods, purchaseReply) {
    const purchaseRequests = [];
    const mock = (name, exports) => {
        const id = require.resolve(`../dist/services/ranch/${name}`);
        require.cache[id] = { id, filename: id, loaded: true, exports };
    };
    mock('transport', {
        inScene: callback => callback(),
        rpc: async (route, body, writing) => {
            if (route === 'canShop') {
                assert.deepEqual(body, { slot_type: 6, is_manual_open: true, global_scene_id: 2 });
                return { goods_list: goods };
            }
            assert.equal(route, 'buyCan');
            assert.equal(writing, true);
            purchaseRequests.push(body);
            const product = goods.find(entry => entry.goods_id === body.goods_id);
            return purchaseReply ?? {
                success: true,
                goods_id: product.goods_id,
                reward_items: product.reward_items,
                purchase_limit: { limit_type: 1, bought_count: '1' },
            };
        },
    });
    mock('daily-share', { getState: () => ({ dateKey: '2026-12-07' }) });
    mock('operation-state', {
        forCurrentAccount: () => ({ withLock: callback => callback(), spend: (_details, callback) => callback() }),
    });
    const id = require.resolve('../dist/services/ranch/daily-benefit');
    delete require.cache[id];
    return { benefit: require(id), purchaseRequests };
}

test('牧场每日福利优先领取新商品并核对 5 个罐头', async () => {
    const { benefit, purchaseRequests } = harness([gift(2001, 1), gift(2013, 5)]);
    const result = await benefit.claim();
    assert.equal(result.claimed, true);
    assert.deepEqual(purchaseRequests, [{ goods_id: '2013', count: 1 }]);
    assert.deepEqual(result.rewards.map(({ id, count }) => ({ id, count })), [{ id: 80021, count: '5' }]);
    assert.equal(benefit.getCachedState().available, false);
});

test('新商品已领取时跳过，旧目录仍支持原福利', async () => {
    const current = harness([gift(2001, 1), gift(2013, 5, 1)]);
    assert.deepEqual(await current.benefit.claim(), { skipped: true, claimed: true, rewards: [] });
    assert.deepEqual(current.purchaseRequests, []);

    const legacy = harness([gift(2001, 1)]);
    assert.equal((await legacy.benefit.claim()).claimed, true);
    assert.deepEqual(legacy.purchaseRequests, [{ goods_id: '2001', count: 1 }]);
});

test('广告商品不自动领取，奖励回执不匹配时报告结果未知', async () => {
    const ad = harness([{ ...gift(2013, 5), ad_only: true }, gift(2001, 1)]);
    assert.equal((await ad.benefit.claim()).skipped, true);
    assert.deepEqual(ad.purchaseRequests, []);

    const unknown = harness([gift(2013, 5)], {
        success: true,
        goods_id: '2013',
        reward_items: [{ id: 80021, count: '1' }],
        purchase_limit: { limit_type: 1, bought_count: '1' },
    });
    await assert.rejects(unknown.benefit.claim(), { code: 'RANCH_RESULT_UNKNOWN' });
    assert.equal(unknown.benefit.getCachedState().claimed, false);
});
