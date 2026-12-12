const assert = require('node:assert/strict');
const test = require('node:test');
const capture = require('./fixtures/pet-travel-sichuan-capture.json');
const network = require('../dist/utils/network');
const utils = require('../dist/utils/utils');
const { loadProto, types } = require('../dist/utils/proto');

const fromHex = hex => ({ body: Buffer.from(hex, 'hex') });

test('travel replays welcome, departure, return rewards and the settlement receipt', async (t) => {
    await loadProto();
    let farmLevel = 29;
    let snapshot = capture.travel.welcome;
    let departureSent = false;
    let settlement = capture.travel.claimedWelcome;
    let now = 1796975725;
    const methods = [];
    t.mock.method(network, 'getUserState', () => ({ level: farmLevel }));
    t.mock.method(utils, 'getServerTimeSec', () => now);
    t.mock.method(network, 'sendMsgAsync', async (service, method, request) => {
        assert.equal(service, 'gamepb.travelpb.TravelService');
        methods.push(method);
        if (method === 'GetTravelInfo') {
            assert.equal(request.length, 0);
            return fromHex(snapshot);
        }
        if (method === 'ClaimInitialItem') {
            assert.equal(request.length, 0);
            snapshot = capture.travel.claimedWelcome;
            return fromHex(snapshot);
        }
        if (method === 'ClaimSettle') {
            assert.equal(request.length, 0);
            if (settlement === capture.travel.settled) snapshot = settlement;
            return fromHex(settlement);
        }
        assert.equal(method, 'PlaceItem');
        assert.equal(request.toString('hex'), capture.travel.departure);
        departureSent = true;
        snapshot = capture.travel.traveling;
        return fromHex(capture.travel.preparing);
    });
    const { getPetTravel, operatePetTravel } = require('../dist/services/pet-travel');
    assert.equal((await getPetTravel()).state, null);
    assert.deepEqual(methods, []);

    farmLevel = 30;
    const { state: welcome } = await getPetTravel();
    assert.equal(welcome.level, 1);
    assert.equal(welcome.status, 'idle');
    assert.deepEqual(welcome.welcomeGift.map(item => [item.id, item.count]), [[8010011, 3], [70110003, 3]]);
    const pack = { dogId: 90002, foodId: 8010011, count: 1 };
    await assert.rejects(operatePetTravel('start', pack), { code: 'PET_TRAVEL_CANNOT_START' });

    const { state: ready } = await operatePetTravel('claim-welcome');
    assert.equal(ready.canClaimWelcomeGift, false);
    assert.equal(ready.foods.find(item => item.id === pack.foodId).count, 3);
    assert.equal(ready.foods.find(item => item.id === 8010021).unlockLevel, 6);
    await assert.rejects(operatePetTravel('start', { ...pack, count: 4 }), { code: 'PET_TRAVEL_INVALID_PACK' });
    await assert.rejects(operatePetTravel('start', { ...pack, dogId: 90031 }), { code: 'PET_TRAVEL_INVALID_PACK' });
    assert.equal(departureSent, false);

    const departure = operatePetTravel('start', pack);
    await assert.rejects(operatePetTravel('start', pack), { code: 'PET_TRAVEL_BUSY' });
    const { state: preparing } = await departure;
    assert.equal(preparing.status, 'preparing');
    assert.equal(preparing.pack.count, 1);
    assert.equal(preparing.foods.find(item => item.id === pack.foodId).count, 2);
    const { state: traveling } = await getPetTravel();
    assert.equal(traveling.status, 'traveling');
    assert.equal(traveling.endTime, 1796975724000);
    assert.equal(traveling.dogs.find(dog => dog.id === pack.dogId).idle, false);
    await assert.rejects(operatePetTravel('claim-return'), { code: 'PET_TRAVEL_RETURN_UNAVAILABLE' });
    await assert.rejects(operatePetTravel('start', pack), { code: 'PET_TRAVEL_CANNOT_START' });
    assert.equal(methods.filter(method => method === 'PlaceItem').length, 1);

    snapshot = capture.travel.returned;
    const { state: returned } = await getPetTravel();
    assert.equal(returned.status, 'returned');
    assert.equal(returned.canClaimReturnReward, true);
    const rewards = returned.returnRewards.map(group => [group.label, ...group.items.map(item => [item.id, item.count])]);
    assert.deepEqual(rewards, [
        ['基础奖励', [1103, 259]],
        ['随机奖励', [26024, 4]],
        ['事件奖励', [1700003, 1]],
    ]);
    await assert.rejects(operatePetTravel('start', pack), { code: 'PET_TRAVEL_CANNOT_START' });

    await assert.rejects(operatePetTravel('claim-return'), { code: 'PET_TRAVEL_RESULT_UNKNOWN' });
    await assert.rejects(operatePetTravel('claim-return'), { code: 'PET_TRAVEL_RESULT_UNKNOWN' });
    assert.equal(methods.filter(method => method === 'ClaimSettle').length, 1);
    await getPetTravel();

    settlement = capture.travel.settled;
    const settled = await operatePetTravel('claim-return');
    assert.deepEqual(settled.claimedRewards, returned.returnRewards);
    assert.equal(settled.state.status, 'idle');
    assert.equal(settled.state.level, 2);
    assert.equal(settled.state.canClaimReturnReward, false);
    const restingDog = settled.state.dogs.find(dog => dog.id === pack.dogId);
    assert.equal(restingDog.idle, false);
    assert.equal(restingDog.restUntil, 1796990124000);
    assert.equal(settled.state.dogs.find(dog => dog.id === 90003).idle, true);
    await assert.rejects(operatePetTravel('start', pack), { code: 'PET_TRAVEL_INVALID_PACK' });
    await assert.rejects(operatePetTravel('claim-return'), { code: 'PET_TRAVEL_RETURN_UNAVAILABLE' });
    assert.equal(methods.filter(method => method === 'ClaimSettle').length, 2);
    now = 1796990124;
    assert.equal((await getPetTravel()).state.dogs.find(dog => dog.id === pack.dogId).idle, true);

    snapshot = capture.travel.returnedWithHiddenReward;
    const { state: returnedWithHiddenReward } = await getPetTravel();
    assert.equal(returnedWithHiddenReward.status, 'returned');
    assert.equal(returnedWithHiddenReward.canClaimReturnReward, true);
    assert.deepEqual(returnedWithHiddenReward.returnRewards.map(group => [group.label, ...group.items.map(item => [item.id, item.count])]), [
        ['基础奖励', [1103, 284]],
        ['随机奖励', [70110003, 1]],
        ['事件奖励', [1700002, 1]],
        ['隐藏奖励', [1005, 88]],
    ]);
    await assert.rejects(operatePetTravel('start', pack), { code: 'PET_TRAVEL_CANNOT_START' });
});

test('Sichuan uses the live reward tracks and verifies the capture before confirming a claim', async (t) => {
    await loadProto();
    let now = 1796954399;
    let knownList = capture.sichuan.listBefore;
    let response = '';
    let writes = 0;
    t.mock.method(utils, 'getServerTimeSec', () => now);
    t.mock.method(network, 'sendMsgAsync', async (service, method, request) => {
        assert.equal(service, 'gamepb.activitypb.ActivityService');
        if (method === 'List') {
            assert.equal(Number(types.ActivityListRequest.decode(request).game_scene_id), 1);
            return fromHex(knownList);
        }
        assert.equal(method, 'Operate');
        assert.equal(request.toString('hex'), capture.sichuan.claim);
        writes++;
        return fromHex(response);
    });
    const { getSichuanActivity, claimSichuanRewards } = require('../dist/services/sichuan-activity');
    assert.equal((await getSichuanActivity()).active, false);
    await assert.rejects(claimSichuanRewards(), { code: 'SICHUAN_NO_REWARD' });
    now = 1796954400;
    const current = await getSichuanActivity();
    assert.equal(current.score, 0);
    assert.equal(current.active, true);
    assert.equal(current.unlockCost[0].count, 360);
    assert.equal(current.pointsPerDiamond, 10);
    assert.deepEqual(current.tiers.map(tier => [tier.id, tier.score, tier.claimable]), [[1, 0, true], [2, 1000, false]]);
    assert.deepEqual([current.tiers[0].free[0].id, current.tiers[0].advanced[0].id], [206012, 209002]);

    await assert.rejects(claimSichuanRewards(), { code: 'SICHUAN_RESULT_UNKNOWN' });
    await assert.rejects(claimSichuanRewards(), { code: 'SICHUAN_RESULT_UNKNOWN' });
    assert.equal(writes, 1);
    await getSichuanActivity();

    response = capture.sichuan.claimReply;
    const result = await claimSichuanRewards();
    assert.equal(result.snapshot.tiers[0].freeClaimed, true);
    assert.equal(result.snapshot.tiers[0].claimable, false);
    assert.equal(result.awards[0].id, 206012);
    assert.equal(result.awards[0].count, 1);
    now = 1799510399;
    assert.equal((await getSichuanActivity()).active, true);
    now++;
    assert.equal((await getSichuanActivity()).active, false);
    await assert.rejects(claimSichuanRewards(), { code: 'SICHUAN_NO_REWARD' });
    assert.equal(writes, 2);

    knownList = '';
    assert.equal(await getSichuanActivity(), null);
});
