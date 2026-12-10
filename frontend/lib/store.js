// Everything kept in the browser's IndexedDB database, for offline use.
import { openDB } from "idb";

let opening;
export function db() {
  opening ||= openDB("reading-bot", 1, {
    upgrade(d) {
      d.createObjectStore("cache");                       // library and settings
      d.createObjectStore("sections");                    // downloaded sections, by section id
      d.createObjectStore("audio");                       // MP3 and picture files, by address
      d.createObjectStore("progress");                    // position, by book id
      d.createObjectStore("queue", { autoIncrement: true }); // things to send when back online
      d.createObjectStore("answers", { autoIncrement: true });
    },
  });
  return opening;
}

export const get = async (store, key) => (await db()).get(store, key);
export const put = async (store, value, key) => (await db()).put(store, value, key);
export const remove = async (store, key) => (await db()).delete(store, key);
export const keys = async (store) => (await db()).getAllKeys(store);
export const values = async (store) => (await db()).getAll(store);
export const clear = async (store) => (await db()).clear(store);
