const assert = require('node:assert/strict');
const test = require('node:test');
const capture = require('./fixtures/pet-travel-sichuan-capture.json').travel;
const { DEFAULT_PET_TRAVEL_AUTOMATION } = require('../dist/config/pet-travel');
const { applyConfigSnapshot, getAutomation } = require('../dist/models/store/account-config');
const { runExclusiveAutomationTask } = require('../dist/services/automation-lock');
const network = require('../dist/utils/network');
const { getAmbientRequestClass } = require('../dist/utils/request-context');
const utils = require('../dist/utils/utils');
const { loadProto, types } = require('../dist/utils/proto');

test('pet travel settings migrate legacy dogs and preserve ordered priorities per account', () => {
    const first = { accountId: 'travel-test-first', persist: false };
    const second = { accountId: 'travel-test-second', persist: false };
    assert.deepEqual(getAutomation(first.accountId).pet_travel, DEFAULT_PET_TRAVEL_AUTOMATION);
    const input = { enabled: true, foodId: 8010014, foodCount: 2 };
    applyConfigSnapshot({ automation: { pet_travel: { ...input, dogId: 90003 } } }, first);
    assert.deepEqual(getAutomation(first.accountId).pet_travel, { ...input, dogPriority: [90003] });
    assert.deepEqual(getAutomation(second.accountId).pet_travel, DEFAULT_PET_TRAVEL_AUTOMATION);

    const dogPriority = [90031, 90002, 90003];
    applyConfigSnapshot({ automation: { pet_travel: { dogPriority: [90031, 90002, 90031, 0, '90001', -1, 3.5, 90003] } } }, first);
    assert.deepEqual(getAutomation(first.accountId).pet_travel, { ...input, dogPriority });
    getAutomation(first.accountId).pet_travel.dogPriority.reverse();

    applyConfigSnapshot({ automation: { pet_travel: { dogPriority: 'invalid', dogId: -1, foodCount: 10, foodId: 123, enabled: 'true' } } }, first);
    assert.deepEqual(getAutomation(first.accountId).pet_travel, { ...input, dogPriority });
    applyConfigSnapshot({ automation: { pet_travel: { enabled: false } } }, first);
    assert.deepEqual(getAutomation(first.accountId).pet_travel, { ...input, dogPriority, enabled: false });

    applyConfigSnapshot({ automation: { pet_travel: { dogPriority: [], dogId: 90002 } } }, first);
    assert.deepEqual(getAutomation(first.accountId).pet_travel.dogPriority, []);
    assert.deepEqual(getAutomation(second.accountId).pet_travel, DEFAULT_PET_TRAVEL_AUTOMATION);
});

function fakeScheduler() {
    const tasks = new Map();
    return {
        scheduler: {
            clear: name => tasks.delete(name),
            setTimeoutTask: (name, delay, run) => tasks.set(name, { delay, run }),
        },
        nextDelay: () => tasks.values().next().value?.delay,
        async runNext() {
            assert.equal(tasks.size, 1);
            const [[name, task]] = tasks;
            tasks.delete(name);
            await task.run();
        },
    };
}

test('automatic travel uses verified operations, waits for resume conditions, and cancels queued departures', async (t) => {
    await loadProto();
    let config = { ...DEFAULT_PET_TRAVEL_AUTOMATION };
    let online = true;
    let level = 29;
    let time = 1796961900;
    let gatewayLoad = {};
    let snapshot = capture.welcome;
    let sendGate;
    let reads = 0;
    const writes = [];
    const departedWith = [];

    t.mock.method(network, 'getUserState', () => ({ level }));
    t.mock.method(network, 'getGatewayLoad', () => gatewayLoad);
    t.mock.method(utils, 'getServerTimeSec', () => time);
    t.mock.method(network, 'sendMsgAsync', async (service, method, body, options) => {
        assert.equal(service, 'gamepb.travelpb.TravelService');
        assert.equal(getAmbientRequestClass(), 'farm');
        if (method === 'GetTravelInfo') {
            reads++;
            return { body: Buffer.from(snapshot, 'hex') };
        }
        if (sendGate) await sendGate();
        const blocked = options?.beforeSend();
        if (blocked) throw blocked;

        writes.push(method);
        if (method === 'ClaimInitialItem') {
            snapshot = capture.claimedWelcome;
            return { body: Buffer.from(snapshot, 'hex') };
        }
        if (method === 'ClaimSettle') {
            assert.equal(body.length, 0);
            snapshot = capture.settled;
            return { body: Buffer.from(snapshot, 'hex') };
        }
        assert.equal(method, 'PlaceItem');
        const dogId = Number(types.PlaceTravelItemRequest.decode(body).dog_id);
        departedWith.push(dogId);
        snapshot = capture.traveling;
        if (dogId === 90002) {
            assert.equal(body.toString('hex'), capture.departure);
            return { body: Buffer.from(capture.preparing, 'hex') };
        }
        const reply = types.TravelStateReply.decode(Buffer.from(capture.preparing, 'hex'));
        for (const dog of reply.state.dogs.states) dog.status = Number(dog.dog_id) === dogId ? 1 : 0;
        return { body: types.TravelStateReply.encode(reply).finish() };
    });
    const { createPetTravelAutomation } = require('../dist/services/pet-travel-automation');
    const timer = fakeScheduler();
    const automation = createPetTravelAutomation({ scheduler: timer.scheduler, getConfig: () => config, isReady: () => online });

    automation.refresh();
    assert.equal(timer.nextDelay(), undefined);
    config = { ...config, enabled: true };
    automation.refresh();
    await timer.runNext();
    assert.equal(timer.nextDelay(), 300000);
    assert.equal(reads, 0);

    level = 30;
    gatewayLoad = { heartbeatMisses: 1 };
    await timer.runNext();
    assert.equal(timer.nextDelay(), 15000);
    assert.equal(reads, 0);

    // A healthy gateway can have business traffic, and a friend visit can be holding the automation lock.
    gatewayLoad = { blockingQueued: 1, businessPending: 1 };
    let beginVisit;
    let finishVisit;
    const visitStarted = new Promise(resolve => { beginVisit = resolve; });
    const visitWait = new Promise(resolve => { finishVisit = resolve; });
    const visit = runExclusiveAutomationTask('friend_visit', () => {
        beginVisit();
        return visitWait;
    });
    await visitStarted;
    const travelTick = timer.runNext();
    assert.equal(reads, 0);
    finishVisit();
    await visit;
    await travelTick;
    assert.deepEqual(writes, ['ClaimInitialItem']);

    // The selected food is out of stock. A different food must not be used.
    config = { ...config, foodId: 8010014 };
    automation.refresh();
    await timer.runNext();
    assert.equal(timer.nextDelay(), 300000);
    assert.deepEqual(writes, ['ClaimInitialItem']);

    config = { ...config, foodId: 0 };
    automation.refresh();
    await timer.runNext();
    assert.deepEqual(writes, ['ClaimInitialItem', 'PlaceItem']);
    assert.deepEqual(departedWith, [90002]);
    await timer.runNext();
    assert.equal(timer.nextDelay(), 1796975724000 - time * 1000 + 1000);

    // A late state that still contains the existing trip cannot start a second one.
    time = 1796975725;
    await timer.runNext();
    assert.equal(timer.nextDelay(), 60000);
    assert.deepEqual(writes, ['ClaimInitialItem', 'PlaceItem']);

    snapshot = capture.returnedWithHiddenReward;
    await timer.runNext();
    assert.deepEqual(writes, ['ClaimInitialItem', 'PlaceItem', 'ClaimSettle']);
    assert.deepEqual(departedWith, [90002]);

    config = { ...config, dogPriority: [90031, 90002, 90003] };
    automation.refresh();
    await timer.runNext();
    assert.deepEqual(departedWith, [90002, 90003]);

    snapshot = capture.claimedWelcome;
    config = { ...config, dogPriority: [90031] };
    automation.refresh();
    await timer.runNext();
    assert.deepEqual(departedWith, [90002, 90003, 90002]);

    // Once the current trip is gone, the next departure can be queued. Disabling
    // the account's automation cancels a queued request before it can consume food.
    snapshot = capture.claimedWelcome;
    let begin;
    const reachedSend = new Promise(resolve => { begin = resolve; });
    let release;
    const sendWait = new Promise(resolve => { release = resolve; });
    sendGate = () => {
        begin();
        return sendWait;
    };
    const run = timer.runNext();
    await reachedSend;
    config = { ...config, enabled: false };
    automation.refresh();
    release();
    await run;
    assert.deepEqual(writes, ['ClaimInitialItem', 'PlaceItem', 'ClaimSettle', 'PlaceItem', 'PlaceItem']);
    assert.equal(timer.nextDelay(), undefined);

    online = false;
    config = { ...config, enabled: true };
    automation.refresh();
    assert.equal(timer.nextDelay(), undefined);
    automation.stop();
});
