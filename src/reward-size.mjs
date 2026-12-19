// Same integer range as Social Overlays. Old streamers and old payloads default to 100%.
export const validRewardSize=value=>Number.isInteger(value)&&value>=30&&value<=100;
export const rewardSize=value=>validRewardSize(value)?value:100;
