export interface PetTravelAutomationConfig {
    enabled: boolean;
    dogPriority: number[];
    foodId: number;
    foodCount: number;
}

export const PET_TRAVEL_UNLOCK_LEVEL = 30;
export const PET_TRAVEL_FOOD_LIMIT = 9;
export const PET_TRAVEL_SHOP_ID = 3;
export const PET_TRAVEL_TOY_IDS: ReadonlySet<number> = new Set([70110000, 70110001, 70110003, 70110004, 70110008]);
export const PET_TRAVEL_FOOD_LEVELS: ReadonlyMap<number, number> = new Map([
    [8010011, 1], [8010014, 1],
    [8010021, 6], [8010024, 6],
    [8010031, 11], [8010034, 11],
    [8010041, 16], [8010044, 16],
    [8010051, 21], [8010054, 21],
]);

export const DEFAULT_PET_TRAVEL_AUTOMATION: Readonly<PetTravelAutomationConfig> = {
    enabled: false,
    dogPriority: [],
    foodId: 0,
    foodCount: 1,
};

export function normalizePetTravelAutomation(
    input: unknown,
    fallback: Readonly<PetTravelAutomationConfig> = DEFAULT_PET_TRAVEL_AUTOMATION,
): PetTravelAutomationConfig {
    const { enabled, dogPriority, dogId, foodId, foodCount } = input && typeof input === 'object'
        ? input as Partial<PetTravelAutomationConfig> & { dogId?: number }
        : {};
    let priority = [...fallback.dogPriority];
    if (Array.isArray(dogPriority)) {
        priority = [...new Set(dogPriority.filter(id => Number.isSafeInteger(id) && id > 0))];
    } else if (typeof dogId === 'number' && Number.isSafeInteger(dogId) && dogId >= 0) {
        priority = dogId > 0 ? [dogId] : [];
    }
    return {
        enabled: typeof enabled === 'boolean' ? enabled : fallback.enabled,
        dogPriority: priority,
        foodId: foodId === 0 || (typeof foodId === 'number' && PET_TRAVEL_FOOD_LEVELS.has(foodId)) ? foodId : fallback.foodId,
        foodCount: typeof foodCount === 'number' && Number.isInteger(foodCount) && foodCount >= 1 && foodCount <= PET_TRAVEL_FOOD_LIMIT
            ? foodCount : fallback.foodCount,
    };
}
