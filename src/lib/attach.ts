/** Limits shared by the client (file-attach) and the server (upload routes). Keep this free of server imports. */

/** 4 MB: requests to a Vercel function are capped at 4.5 MB. */
export const MAX_FILE_BYTES = 4 * 1024 * 1024;
export const MAX_FILES = 5;

/** Video is bigger than one Vercel request allows, so it is sent to Drive in chunks of this size. */
export const MAX_VIDEO_BYTES = 50 * 1024 * 1024;
/** 1 MiB: well under the request cap so each chunk request stays fast, and a multiple of 256 KiB, which Google requires for every chunk but the last. */
export const VIDEO_CHUNK = 1 * 1024 * 1024;
