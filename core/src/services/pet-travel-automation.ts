import type { PetTravelAutomationConfig } from '../config/pet-travel';
import { getPetTravel, operatePetTravel } from './pet-travel';

const { runExclusiveAutomationTask } = require('./automation-lock');
const { getGatewayLoad } = require('../utils/network');
const { isGatewayHealthyForBusiness, isGatewayYieldError } = require('../utils/low-priority-gate');
const { runWithRequestClass } = require('../utils/request-context');
const { log, logWarn } = require('../utils/utils');

const TASK = 'pet_travel_next';
const YIELD_MS = 15_000;
const PREPARE_MS = 8_000;
const RETURN_CHECK_MS = 60_000;
const IDLE_CHECK_MS = 5 * 60_000;

interface TravelAutomationOptions {
    scheduler: {
        clear: (name: string) => boolean;
        setTimeoutTask: (name: string, delayMs: number, run: () => Promise<void>) => unknown;
    };
    getConfig: () => PetTravelAutomationConfig;
    isReady: () => boolean;
}

function nextTravelCheck(endTime: number | null, serverTime: number): number {
    return endTime && endTime > serverTime ? Math.max(PREPARE_MS, endTime - serverTime + 1000) : RETURN_CHECK_MS;
}

function createPetTravelAutomation({ scheduler, getConfig, isReady }: TravelAutomationOptions) {
    let generation = 0;
    let inFlight = false;
    let lastMessage = '';

    function isCurrent(runGeneration: number) {
        return generation === runGeneration && isReady() && getConfig().enabled === true;
    }

    function note(message: string, failed = false) {
        if (message === lastMessage) return;
        lastMessage = message;
        (failed ? logWarn : log)('宠物', message, { event: '自动游历', result: failed ? 'error' : 'info' });
    }

    function gatewayReady() {
        if (isGatewayHealthyForBusiness(getGatewayLoad())) return true;
        note('网关暂未恢复，自动游历稍后重试');
        return false;
    }

    function schedule(delay: number, runGeneration: number) {
        if (isCurrent(runGeneration)) scheduler.setTimeoutTask(TASK, delay, () => tick(runGeneration));
    }

    async function runCycle(config: PetTravelAutomationConfig, canContinue: () => boolean): Promise<number> {
        const { state, serverTime } = await getPetTravel();
        if (!canContinue()) return YIELD_MS;

        if (!state) {
            note('自动游历等待种植等级达到 30 级');
            return IDLE_CHECK_MS;
        }
        if (state.status === 'preparing') return PREPARE_MS;
        if (state.status === 'traveling' && (!state.endTime || state.endTime > serverTime)) {
            note('宠物旅行中，自动游历将在归来后检查');
            return nextTravelCheck(state.endTime, serverTime);
        }
        if (state.canClaimReturnReward) {
            await operatePetTravel('claim-return', {}, canContinue);
            if (canContinue()) note('已自动领取宠物归来奖励');
            return PREPARE_MS;
        }
        if (state.status !== 'idle') {
            note(state.status === 'returned' || (state.endTime && state.endTime <= serverTime)
                ? '宠物游历等待服务器确认结算'
                : '游历状态待确认，稍后重新检查');
            return RETURN_CHECK_MS;
        }

        if (state.canClaimWelcomeGift) {
            await operatePetTravel('claim-welcome', {}, canContinue);
            if (canContinue()) note('已自动领取旅行见面礼');
            return PREPARE_MS;
        }

        const ranks = new Map(config.dogPriority.map((id, index) => [id, index]));
        const fallbackRank = ranks.size;
        const [dog] = state.dogs.filter(pet => pet.idle).sort((left, right) =>
            (ranks.get(left.id) ?? fallbackRank) - (ranks.get(right.id) ?? fallbackRank) || left.id - right.id);
        if (!dog) {
            note('暂无可出发的宠物，自动游历等待空闲宠物');
            return IDLE_CHECK_MS;
        }
        const food = state.foods.find(item => (!config.foodId || item.id === config.foodId)
            && item.unlockLevel <= state.level && config.foodCount <= Math.min(item.count, item.packLimit));
        if (!food) {
            note('可用的行囊食物不足，自动游历等待库存');
            return IDLE_CHECK_MS;
        }

        const reply = await operatePetTravel('start', { dogId: dog.id, foodId: food.id, count: config.foodCount }, canContinue);
        if (canContinue()) note(`已为${dog.name}准备游历行囊，使用 ${food.name} ×${config.foodCount}`);
        return reply.state.status === 'traveling' ? nextTravelCheck(reply.state.endTime, reply.serverTime) : PREPARE_MS;
    }

    async function tick(runGeneration: number) {
        const canContinue = () => isCurrent(runGeneration);
        if (!canContinue()) return;
        if (inFlight || !gatewayReady()) {
            schedule(YIELD_MS, runGeneration);
            return;
        }

        inFlight = true;
        let delay = RETURN_CHECK_MS;
        try {
            // 与农场巡查共用业务班次和任务锁，正常业务流量下也能轮到游历。
            delay = await runExclusiveAutomationTask(TASK, () => {
                if (!canContinue() || !gatewayReady()) return YIELD_MS;
                return runWithRequestClass('farm', () => runCycle(getConfig(), canContinue));
            }, { detached: true });
        } catch (error) {
            if (isGatewayYieldError(error)) {
                delay = YIELD_MS;
                if (canContinue()) note('网关繁忙，自动游历稍后重试');
            } else if (canContinue()) note(`自动游历稍后重试：${error instanceof Error ? error.message : String(error)}`, true);
        } finally {
            inFlight = false;
            schedule(delay, runGeneration);
        }
    }

    function stop() {
        generation += 1;
        lastMessage = '';
        scheduler.clear(TASK);
    }

    function refresh() {
        stop();
        schedule(1000, generation);
    }

    return { refresh, stop };
}

export { createPetTravelAutomation };
