export const KB_CATS = ["sop", "tpl", "script", "policy", "file"] as const;
export type KbCategory = (typeof KB_CATS)[number];
