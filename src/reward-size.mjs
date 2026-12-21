// Same integer range as Social Overlays. Old streamers and old payloads default to 100%.
export const validRewardSize=value=>Number.isInteger(value)&&value>=30&&value<=100;
export const rewardSize=value=>validRewardSize(value)?value:100;
export const validOpacity=value=>Number.isInteger(value)&&value>=0&&value<=100;
export const overlayOpacity=value=>validOpacity(value)?value:100;
export const opacityFields=['sound_overlay_opacity', 'gif_overlay_opacity', 'hijack_overlay_opacity', 'cinematic_overlay_opacity', 'fun_overlay_opacity'];
export const overlayAppearance=streamer=>Object.fromEntries(opacityFields.map(k=>[k,overlayOpacity(streamer?.[k])]));
