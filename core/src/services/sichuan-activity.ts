const { getItemById, getItemImageById } = require('../config/gameConfig');
const { GatewayError, sendMsgAsync } = require('../utils/network');
const { types } = require('../utils/proto');
const { getServerTimeSec } = require('../utils/utils');
const { queryFarmActivityList, invalidateActivityWindows } = require('./activity-windows');

const SERVICE = 'gamepb.activitypb.ActivityService';
const GROUP_ID = '2026122500';
const FUND_ID = '2026122501';
const CLAIM_COMMAND = 76;

let claiming = false;
let refreshRequired = false;

function fail(code: string, message: string): never {
    throw Object.assign(new Error(message), { code });
}

function items(rows: Array<{ id: unknown; count: unknown }> | undefined) {
    return (rows ?? []).flatMap((row) => {
        const id = Number(row.id);
        const count = Number(row.count);
        return Number.isSafeInteger(id) && id > 0 && Number.isSafeInteger(count) && count > 0
            ? [{ id, count, name: getItemById(id)?.name || (id === 70110000 ? '绣花' : `道具 ${id}`), image: getItemImageById(id) }]
            : [];
    });
}

function normalizeSichuan(entry: any) {
    const info = entry?.activity;
    const fund = entry?.growth_fund;
    const start = Number(info?.begin_time);
    const end = Number(info?.end_time);
    if (String(info?.activity_id) !== FUND_ID || String(info?.group_id) !== GROUP_ID || !fund?.tiers?.length
        || !Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start <= 0 || end <= start) {
        return null;
    }

    const now = getServerTimeSec();
    const unlocked = fund.unlocked === true;
    const tiers = fund.tiers.flatMap((tier: any) => {
        const id = Number(tier.tier_id);
        const condition = tier.conditions?.find((row: any) => row.type === '积分');
        if (!Number.isSafeInteger(id) || id < 1 || !condition) return [];

        const status = Number(tier.state);
        const score = Number(condition.target_value);
        if (!Number.isSafeInteger(score) || score < 0) return [];
        const free = items(tier.free_reward);
        const advanced = items(tier.reward);
        const freeClaimed = tier.free_claimed === true;
        return [{
            id, score, free, advanced, freeClaimed,
            claimable: status === 2 && ((free.length > 0 && !freeClaimed) || (unlocked && advanced.length > 0)),
        }];
    });

    const scoreValue = Number(fund.tiers[0]?.conditions?.find((row: any) => row.type === '积分')?.current_value);
    const pointsPerDiamond = Number(fund.points_per_diamond);
    return {
        score: Number.isSafeInteger(scoreValue) && scoreValue >= 0 ? scoreValue : null,
        startTime: start * 1000,
        endTime: end * 1000,
        serverTime: now * 1000,
        active: now >= start && now <= end,
        unlocked,
        unlockCost: items(fund.unlock_cost),
        pointsPerDiamond: Number.isSafeInteger(pointsPerDiamond) && pointsPerDiamond > 0 ? pointsPerDiamond : null,
        tiers,
    };
}

async function getSichuanActivity() {
    const reply = await queryFarmActivityList();
    const group = reply.activities?.find((entry: any) => String(entry.activity?.activity_id) === GROUP_ID);
    const child = group?.children?.find((entry: any) => String(entry.activity?.activity_id) === FUND_ID);
    const snapshot = normalizeSichuan(child);
    if (snapshot && !claiming) refreshRequired = false;
    return snapshot;
}

async function claimSichuanRewards() {
    if (claiming) fail('SICHUAN_BUSY', '正在领取纪行奖励，请稍后刷新');
    if (refreshRequired) fail('SICHUAN_RESULT_UNKNOWN', '纪行奖励领取结果待确认，请先刷新活动');
    claiming = true;
    try {
        const before = await getSichuanActivity();
        if (!before?.active || !before.tiers.some((tier: { claimable: boolean }) => tier.claimable)) {
            fail('SICHUAN_NO_REWARD', '当前没有可领取的纪行奖励');
        }
        const body = Buffer.from(types.QueryActivityRequest.encode({ activity_id: FUND_ID, operate_type: CLAIM_COMMAND }).finish());
        try {
            const response = await sendMsgAsync(SERVICE, 'Operate', body);
            const reply = types.ActivityOperateReply.decode(response.body);
            const snapshot = normalizeSichuan(reply.data);
            const awards = items(reply.growth_fund_claim?.awards);
            const claimed = (reply.growth_fund_claim?.claimed_tier_ids ?? []).map(Number);
            if (String(reply.activity_id) !== FUND_ID || Number(reply.operate_type) !== CLAIM_COMMAND
                || !snapshot || !claimed.length || !awards.length
                || !claimed.every((id: number) => snapshot.tiers.some((tier: { id: number }) => tier.id === id))) {
                throw new Error('纪行领奖回执不匹配');
            }
            invalidateActivityWindows();
            return { snapshot, awards };
        } catch (error) {
            if (error instanceof GatewayError) throw error;
            refreshRequired = true;
            return fail('SICHUAN_RESULT_UNKNOWN', '纪行奖励领取结果待确认，请先刷新活动');
        }
    } finally {
        claiming = false;
    }
}

export { claimSichuanRewards, getSichuanActivity };
