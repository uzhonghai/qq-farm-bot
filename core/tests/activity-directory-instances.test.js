const test = require('node:test');
const assert = require('node:assert/strict');
const { buildActivityDirectory } = require('../dist/services/activity-center');

test('milk tea and identically named share reward instances keep independent directory entries', () => {
    const windows = ['2026110100', '2026110101', '2026110102', '2026110103', '2026110104']
        .map(id => ({ id, name: '奶茶热销中', beginTime: 100, endTime: 200 }));
    windows.push({ id: '2026092501', name: '快乐不独享', beginTime: 100, endTime: 200 });
    const directory = buildActivityDirectory(windows, null, null, null, null);
    const milk = directory.find(entry => entry.gameplayKey === 'milk');
    assert.deepEqual(milk.activityIds, ['2026110100', '2026110101', '2026110102', '2026110103']);
    const share = directory.filter(entry => entry.gameplayKey === 'happy');
    assert.equal(share.length, 2);
    for (const id of ['2026110104', '2026092501']) {
        const instance = share.find(entry => entry.instanceId === id);
        assert.equal(instance.name, '快乐不独享');
        assert.deepEqual(instance.activityIds, [id]);
        assert.equal(instance.detailTarget, 'happy');
    }
});

test('Sichuan directory connects the confirmed group and child IDs to the catalog', () => {
    const windows = [
        { id: '2026122501', name: '川蜀纪行', beginTime: 1796954400, endTime: 1799510399 },
        { id: '2026122500', name: '川蜀纪行', beginTime: 1796954400, endTime: 1799510399 },
        { id: '2027100100', name: '川蜀纪行', beginTime: 1822320000, endTime: 1822406400 },
    ];
    const directory = buildActivityDirectory(windows, null, null, null, null);
    const current = directory.find(entry => entry.id === '2026122500');
    assert.deepEqual(current.activityIds, ['2026122501', '2026122500']);
    assert.equal(current.detailTarget, 'sichuan');
    assert.equal(directory.find(entry => entry.id === '2027100100').detailTarget, null);
});
