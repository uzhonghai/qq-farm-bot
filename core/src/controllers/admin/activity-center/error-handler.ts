import type { Response } from 'express';

const ACTIVITY_ERROR_MESSAGES: Record<string, string> = {
    PET_TRAVEL_UNAVAILABLE: '宠物游历状态暂不可用，请刷新重试',
    PET_TRAVEL_LOCKED: '种植等级达到 30 级后可开启宠物游历',
    PET_TRAVEL_INVALID_ACTION: '未知的宠物游历操作',
    PET_TRAVEL_BUSY: '正在处理游历操作，请稍后刷新',
    PET_TRAVEL_GIFT_UNAVAILABLE: '见面礼已领取或暂不可领取',
    PET_TRAVEL_RETURN_UNAVAILABLE: '归来奖励已领取或暂不可领取',
    PET_TRAVEL_INVITE_CLOSED: '宠物出发后一小时内可以邀请好友',
    PET_TRAVEL_INVITE_UNAVAILABLE: '这位好友暂不可邀请，请刷新同游名单',
    PET_TRAVEL_INVITE_RESULT_UNKNOWN: '同游邀请结果待确认，请先刷新名单',
    PET_TRAVEL_CANNOT_START: '当前无法出发，请刷新游历状态',
    PET_TRAVEL_INVALID_PACK: '宠物或行囊数量已变化，请刷新后重新选择',
    PET_TRAVEL_TOY_UNAVAILABLE: '所选玩具库存不足，请刷新行囊后重试',
    PET_TRAVEL_FOOD_UNAVAILABLE: '该旅行食物暂不可购买，请刷新后重试',
    PET_TRAVEL_PURCHASE_QUANTITY: '购买数量超出当前商品限额',
    PET_TRAVEL_PRICE_CHANGED: '价格或商品数量已变化，请刷新后重新确认',
    PET_TRAVEL_PURCHASE_UNKNOWN: '购买结果待确认，请刷新并检查库存后再操作',
    PET_TRAVEL_RESULT_UNKNOWN: '游历操作结果待确认，请先刷新状态',
    SICHUAN_NO_REWARD: '当前没有可领取的纪行奖励',
    SICHUAN_BUSY: '正在领取纪行奖励，请稍后刷新',
    SICHUAN_RESULT_UNKNOWN: '纪行奖励领取结果待确认，请先刷新活动',
    SWEET_POTATO_UNAVAILABLE: '以薯换福活动数据暂不可用',
    SWEET_POTATO_INVALID_COUNT: '操作数量或价格无效，请刷新后重试',
    SWEET_POTATO_INVALID_SHOP: '服务端未确认铺子信息，请核对好友编号',
    SWEET_POTATO_RESPONSE_INVALID: '活动数据暂不可用，请刷新重试',
    SWEET_POTATO_BUSY: '正在处理另一笔活动操作',
    SWEET_POTATO_RESULT_UNKNOWN: '操作结果未能确认，请先刷新并核对余额或库存',
    SWEET_POTATO_SEED_UNAVAILABLE: '今日种子已领或领取状态未能确认',
    SWEET_POTATO_NO_COMMISSION: '当前没有可领取的收购提成',
    SWEET_POTATO_INVENTORY: '蜜薯库存不足或暂不可确认',
    SWEET_POTATO_QUOTA: '铺子暂不收购或剩余额度不足',
    SWEET_POTATO_PRICE_CHANGED: '收购价已变化，请重新查询铺子',
    SWEET_POTATO_CATALOG_CHANGED: '商品、价格或限购已变化，请刷新兑换目录',
    SWEET_POTATO_BALANCE: '福气币余额不足或暂不可确认',
    SWEET_POTATO_INVALID_ACTION: '未知的以薯换福操作',
    '1034177': '今日红薯种子已经领取',
    '1034014': '今日青梅种子已经领取，无需重复领取',
    '1034091': '当前爱心不足，无法捐赠',
    '1034087': '该公益进度奖励档位已经领取',
    '1034088': '今天还没有收获小红花，暂时无法领取公益礼包',
    '1034092': '今天还没有收获小红花，暂时无法领取公益礼包',
    '1034038': '当前没有可点亮或可领取的星宿奖励，可能已经领取过，请稍后或明天再来看看',
    '1034001': '当前活动暂不可操作，请稍后再试',
    '1034002': '活动尚未开放或已经结束',
    INVALID_EXCHANGE_COUNT: '兑换数量必须是正十进制整数',
    INVALID_SHOP_GOODS_ID: '商品信息无效，请刷新商店后重试',
    SHOP_GOODS_NOT_FOUND: '该商品已不在当前商店目录中，请刷新后重试',
    SHOP_GOODS_UNAVAILABLE: '该商品当前不可兑换，请刷新商店后重试',
    SHOP_BALANCE_UNAVAILABLE: '暂时无法确认星砂余额，请稍后重试',
    INSUFFICIENT_STAR_SAND: '星砂余额不足，无法完成本次兑换',
    SHOP_RESPONSE_INVALID: '商店数据已经变化，请刷新页面后重试',
    SHOP_UNAVAILABLE: '星砂商店暂未开放，请稍后再来看看',
    QIXI_UNAVAILABLE: '鹊桥寄情活动暂未开放或已经结束',
    QIXI_BRIDGE_UNAVAILABLE: '当前没有可领取的鹊桥奖励',
    QIXI_GIFT_UNAVAILABLE: '当前无法赠送鹊羽香囊',
    INSUFFICIENT_QIXI_SACHET: '鹊羽香囊数量不足',
    INVALID_QIXI_FRIEND_GID: '好友 GID 必须是正十进制整数',
    INVALID_QIXI_MESSAGE_TEXT_ID: '祝福文案信息无效，请刷新活动后重试',
    QIXI_RESPONSE_INVALID: '鹊桥活动数据已经变化，请刷新页面后重试',
    QIXI_GIFT_FAILED: '鹊羽香囊赠送失败，请刷新后重试',
    CHARITY_RED_FLOWER_UNAVAILABLE: '公益小红花活动暂未开放或已经结束',
    CHARITY_RED_FLOWER_RESPONSE_INVALID: '公益小红花活动数据已经变化，请刷新页面后重试',
    CHARITY_SEEDS_UNAVAILABLE: '当前没有可领取的小红花种子',
    INSUFFICIENT_CHARITY_LOVE: '当前没有可捐赠的爱心',
    CHARITY_PROGRESS_REWARD_UNAVAILABLE: '当前没有可领取的公益进度奖励',
    CHARITY_PROGRESS_REWARD_ALREADY_CLAIMED: '该公益进度奖励档位已经领取',
    CHARITY_DAILY_GIFT_UNAVAILABLE: '今日公益礼包已经领取或暂不可领取',
    CHARITY_DAILY_GIFT_NOT_HARVESTED: '今天还没有收获小红花，暂时无法领取公益礼包',
    CHARITY_AGREEMENT_REQUIRED: '请先同意公益活动规则',
    INVALID_WEATHER_BOTTLE_COUNT: '天气瓶购买数量必须是正十进制整数',
    INVALID_WEATHER_NODE: '研究节点信息无效，请刷新活动后重试',
    INVALID_WEATHER_TARGET_GID: '好友 GID 必须是正十进制整数',
    WEATHER_BOTTLE_UNAVAILABLE: '背包中没有可用的雷雨召唤瓶',
    WEATHER_COLLECTION_BOTTLE_UNAVAILABLE: '背包中没有可用的天气采集瓶',
    INSUFFICIENT_WEATHER_BADGE: '雷电徽章不足，无法推进研究',
    WEATHER_STATE_UNAVAILABLE: '当前已有特殊天气，暂时无法召唤降雨',
    WEATHER_RESPONSE_INVALID: '天气活动数据已经变化，请刷新页面后重试',
    WEATHER_UNAVAILABLE: '雨落成诗活动暂未开放或已经结束',
    WEATHER_ACTIVITY_UNAVAILABLE: '雨落成诗活动尚未开放或已经结束',
    WEATHER_SHOP_UNAVAILABLE: '天气采集瓶商店当前不可用',
    WEATHER_SHOP_ALREADY_EXCHANGED: '今日已经兑换过天气采集瓶',
    WEATHER_SCAN_BATCH_TOO_LARGE: '单次最多检查 5 位好友，请分批发起',
    INVALID_WEATHER_FRIEND_GID: '好友信息无效，请刷新活动后重新选择',
    WEATHER_COLLECTOR_UNAVAILABLE: '背包中没有可用的天气采集瓶',
    WEATHER_FRIEND_NOT_THUNDERSTORM: '该好友农场当前不是雷雨天气',
    WEATHER_ALREADY_COLLECTED: '当前这轮雷雨已经采过，下轮雷雨可再次采集',
    WEATHER_SUMMON_UNAVAILABLE: '背包中没有可用的雷雨召唤瓶',
    WEATHER_ALREADY_ACTIVE: '自己的农场当前已有特殊天气',
    WEATHER_FROG_UNAVAILABLE: '背包中没有可用的青蛙使坏瓶',
    WEATHER_CLOUD_UNAVAILABLE: '背包中没有可用的乌云使坏瓶',
    INVALID_WEATHER_LAND_ID: '地块信息无效，请刷新好友天气后重试',
    WEATHER_CLOUD_TARGET_UNAVAILABLE: '好友当前没有可使用乌云使坏瓶的作物',
    WEATHER_ACCOUNT_UNAVAILABLE: '当前账号尚未就绪，请稍后重试',
    INVALID_WEATHER_RESEARCH_NODE: '气象研究节点信息无效，请刷新后重试',
    WEATHER_RESEARCH_UNAVAILABLE: '气象研究数据暂不可用，请刷新后重试',
    WEATHER_RESEARCH_ALREADY_COMPLETED: '该气象研究节点已经完成',
    WEATHER_RESEARCH_LOCKED: '请先完成前置气象研究节点',
    INSUFFICIENT_LIGHTNING_BADGES: '雷电徽章不足',
    '1034007': '活动天气瓶已达到限购次数',
    '1033014': '当前已有特殊天气，暂时无法召唤降雨',
    '1000019': '雷电徽章不足，无法推进研究',
    '1034018': '天气采集瓶不足，无法采集',
    '1034040': '当前这轮雷雨已经采过，下轮雷雨可再次采集',
};

function activityErrorResponse(error: any): { code: string; message: string } {
    const rawMessage = String(error?.message || error || '活动操作失败');
    const protocolCode = String(error?.code || rawMessage.match(/\bcode=(\d+)\b/)?.[1] || '');
    const friendlyMessage = ACTIVITY_ERROR_MESSAGES[protocolCode];
    if (friendlyMessage) return { code: protocolCode, message: friendlyMessage };

    if (rawMessage.includes('当前没有可领取的游记奖励')) return { code: 'NO_PASS_REWARD', message: '当前没有可领取的游记奖励，请完成新的游记等级后再试' };
    if (rawMessage.includes('指定节令当前不可领取')) return { code: 'SOLAR_TERM_UNAVAILABLE', message: '当前节令奖励暂不可领取，请在开放后再试' };
    if (rawMessage.includes('服务端未发现星座活动')) return { code: 'CONSTELLATION_UNAVAILABLE', message: '观星礼录活动暂未开放或已经结束' };
    if (rawMessage.includes('服务端未发现可用游记')) return { code: 'PASS_UNAVAILABLE', message: '千星游记活动暂未开放或已经结束' };
    if (rawMessage.includes('服务端未发现指定节令')) return { code: 'SOLAR_TERM_NOT_FOUND', message: '未找到该节令活动，请刷新页面后再试' };
    if (rawMessage.includes('当前赛季未发现活动商店')) return { code: 'SHOP_UNAVAILABLE', message: '星砂商店暂未开放，请稍后再来看看' };
    if (rawMessage.includes('当前赛季数据为空')) return { code: 'SEASON_UNAVAILABLE', message: '当前活动数据暂未开放，请稍后刷新重试' };
    if (rawMessage.includes('termId 必须')) return { code: 'INVALID_SOLAR_TERM', message: '节令信息已失效，请刷新页面后重试' };
    if (rawMessage === '账号未运行' || rawMessage === '账号已离线') return { code: 'ACCOUNT_OFFLINE', message: '当前账号尚未运行，请先启动账号后再试' };
    if (rawMessage === 'API Timeout' || rawMessage.includes('请求超时')) return { code: 'ACTIVITY_TIMEOUT', message: '活动服务响应超时，请稍后重试' };
    if (rawMessage.includes('连接未打开') || rawMessage.includes('账号尚未登录')) return { code: 'GAME_OFFLINE', message: '游戏连接尚未就绪，请稍后重试' };
    if (rawMessage.includes('请求队列已满')) return { code: 'ACTIVITY_BUSY', message: '活动操作过于频繁，请稍后再试' };
    if (rawMessage.includes('发送失败') || rawMessage.includes('请求被中断')) return { code: 'ACTIVITY_REQUEST_INTERRUPTED', message: '活动请求未能完成，请稍后重试' };
    if (rawMessage.includes('不匹配的活动 ID') || rawMessage.includes('未知操作类型') || rawMessage.includes('回包缺少动态状态')) {
        return { code: 'ACTIVITY_DATA_CHANGED', message: '活动数据已经更新，请刷新页面后再试' };
    }
    return { code: protocolCode || 'ACTIVITY_OPERATION_FAILED', message: '活动操作失败，请刷新页面后重试' };
}

export function handleActivityApiError(res: Response, error: any): Response {
    const result = activityErrorResponse(error);
    return res.json({ ok: false, error: result.message, errorCode: result.code });
}
