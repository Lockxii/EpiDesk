// Images of the notes. On desktop they are files next to workspace.json (content-addressed names),
// so the workspace JSON stays small; the web preview keeps small inline images.
import { convertFileSrc, invoke, isTauri } from '@tauri-apps/api/core';

const MEDIA_NAME = /^[a-f0-9]{32}\.(png|jpg|webp)$/;
let folder = '';
export const isMediaName = (name: string) => MEDIA_NAME.test(name);
/** Resolves the media folder once; note images cannot be displayed before this. */
export async function initMedia() { if (isTauri() && !folder) folder = await invoke<string>('media_folder'); }
/** Address the webview can load for a stored image ('' while the folder is unknown or the name invalid). */
export function mediaUrl(name: string) { return folder && isMediaName(name) ? convertFileSrc(`${folder}${folder.includes('\\') ? '\\' : '/'}${name}`) : ''; }
export const storeMedia = (dataUrl: string) => invoke<string>('save_media', { data: dataUrl });
export const readMedia = (name: string) => invoke<string>('read_media', { name });
export const mediaEnabled = () => isTauri() && !!folder;
