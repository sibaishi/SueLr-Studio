const VIDEO_MODEL_PATTERN =
  /seedance|doubao-video|kling|happywan|(?:^|[-_/])wan(?:x)?[-._]?2(?:\.[0-9]+)?|wanx.*(?:t2v|i2v|kf2v|r2v|video)|sora|(?:^|[-_/])veo(?:[-._]?\d)?|vidu|runway|gen[-_]?[34](?:[-_]|$)|hailuo|minimax.*video|(?:^|[-_/])[tis]2v[-_]|luma|dream[-_]?machine|pika|pixverse|cogvideo|hunyuan.*video|jimeng.*video|video|animate/i;

const IMAGE_MODEL_PATTERN =
  /seedream|dall|stable.?diffusion|midjourney|sdxl|flux|cogview|image|banana|wanx|imagen|ideogram|recraft/i;

export const catModel = (id: string): 'chat' | 'image' | 'video' | 'audio' => {
  const normalized = String(id || '').trim();
  if (/(?:^|[-_/])tts(?:$|[-_/])/i.test(normalized)) return 'audio';
  if (VIDEO_MODEL_PATTERN.test(normalized) && !/(?:^|[-_/])t2i(?:$|[-_/])|image/i.test(normalized)) return 'video';
  if (IMAGE_MODEL_PATTERN.test(normalized)) return 'image';
  return 'chat';
};
