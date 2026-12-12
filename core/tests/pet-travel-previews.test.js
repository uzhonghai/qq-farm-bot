const assert = require('node:assert/strict');
const test = require('node:test');
const capture = require('./fixtures/pet-travel-sichuan-capture.json');
const companions = require('./fixtures/pet-travel-companions-capture.json');
const network = require('../dist/utils/network');
const utils = require('../dist/utils/utils');
const { loadProto, types } = require('../dist/utils/proto');

test('preview endpoints replay observed read requests and show only verified invitation and inbox data', async (t) => {
    await loadProto();
    t.after(() => { delete require.cache[require.resolve('../dist/services/pet-travel')]; });
    let level = 29;
    let inbox = Buffer.alloc(0);
    const methods = [];
    t.mock.method(network, 'getUserState', () => ({ level }));
    t.mock.method(utils, 'getServerTimeSec', () => 1796975800);
    t.mock.method(network, 'sendMsgAsync', async (service, method, request) => {
        assert.equal(request.length, 0);
        methods.push(method);
        if (method === 'GetCardInbox') {
            assert.equal(service, 'gamepb.cardbookpb.CardBookService');
            return { body: inbox };
        }
        assert.equal(service, 'gamepb.travelpb.TravelService');
        if (method === 'GetTravelInfo') return { body: Buffer.from(capture.travel.claimedWelcome, 'hex') };
        if (method === 'ListSentInvites') return { body: Buffer.from(capture.travel.companions, 'hex') };
        assert.equal(method, 'ListReceivedInvites');
        return { body: Buffer.alloc(0) };
    });

    const { getTravelCompanions, getPostcardInbox } = require('../dist/services/pet-travel');
    assert.equal(await getTravelCompanions(), null);
    assert.equal(await getPostcardInbox(), null);
    assert.deepEqual(methods, []);

    level = 30;
    assert.deepEqual(await getTravelCompanions(), {
        friends: [
            { gid: '9007199254740993', name: '回放好友1', level: 72, status: 0 },
            { gid: '9007199254740996', name: '回放好友4', level: 110, status: 0 },
        ],
        inviteUntil: null,
        serverTime: 1796975800000,
        receivedEmpty: true,
    });
    assert.deepEqual(methods, ['GetTravelInfo', 'ListSentInvites', 'ListReceivedInvites']);
    assert.deepEqual(await getPostcardInbox(), { empty: true });
    inbox = Buffer.from('0a00', 'hex');
    assert.deepEqual(await getPostcardInbox(), { empty: false });
    assert.deepEqual(methods, ['GetTravelInfo', 'ListSentInvites', 'ListReceivedInvites', 'GetCardInbox', 'GetCardInbox']);
});

test('same-trip invitations use the observed packed GID and confirm the sent list', async (t) => {
    await loadProto();
    const traveling = Buffer.from(companions.traveling, 'hex');
    const start = Number(types.TravelStateReply.decode(traveling).state.dogs.departed_at);
    let now = start + 60;
    let sentList = companions.before;
    let writes = 0;
    t.mock.method(network, 'getUserState', () => ({ level: 30 }));
    t.mock.method(utils, 'getServerTimeSec', () => now);
    t.mock.method(network, 'sendMsgAsync', async (service, method, request) => {
        assert.equal(service, 'gamepb.travelpb.TravelService');
        if (method === 'GetTravelInfo') return { body: traveling };
        if (method === 'ListSentInvites') return { body: Buffer.from(sentList, 'hex') };
        if (method === 'ListReceivedInvites') return { body: Buffer.alloc(0) };
        assert.equal(method, 'SendInvite');
        assert.equal(request.toString('hex'), companions.request);
        sentList = companions.after;
        writes++;
        return { body: Buffer.from(companions.reply, 'hex') };
    });

    const { getTravelCompanions, operateTravelCompanions } = require('../dist/services/pet-travel');
    const gid = '9007199254740993';
    const initial = await getTravelCompanions();
    assert.equal(initial.inviteUntil, (start + 3600) * 1000);
    assert.deepEqual(initial.friends, [{ gid, level: 40, name: '测试好友', status: 0 }]);
    await assert.rejects(operateTravelCompanions('invite', { gid: '9007199254740994' }), { code: 'PET_TRAVEL_INVITE_UNAVAILABLE' });

    const invite = operateTravelCompanions('invite', { gid });
    await assert.rejects(operateTravelCompanions('invite', { gid }), { code: 'PET_TRAVEL_BUSY' });
    assert.equal((await invite).friends[0].status, 1);
    await assert.rejects(operateTravelCompanions('invite', { gid }), { code: 'PET_TRAVEL_INVITE_UNAVAILABLE' });
    now = start + 3600;
    sentList = companions.before;
    await assert.rejects(operateTravelCompanions('invite', { gid }), { code: 'PET_TRAVEL_INVITE_CLOSED' });
    assert.equal(writes, 1);
});
