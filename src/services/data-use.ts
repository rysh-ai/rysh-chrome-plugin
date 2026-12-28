// data-use.ts: the user's yes to what the extension sends (components/DataUse.tsx). background.js reads the same key
// before it looks at a tab. Other words on that screen that change what is sent = a new number, everybody is asked again.
import { storage } from './storage';

export const DATA_USE_KEY = 'data_use_agreed';
const DATA_USE = 1;
export const NEEDS_YES = 'The assistant needs your yes before you can send a message.';

export const agreed = async (): Promise<boolean> => (await storage.get(DATA_USE_KEY)) === DATA_USE;
export const agree = (): Promise<void> => storage.set({ [DATA_USE_KEY]: DATA_USE });
