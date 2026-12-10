// Service worker: keeps the app itself available offline.
// Study material is not cached here; downloads live in IndexedDB.
import { NetworkOnly, Serwist } from "serwist";

const serwist = new Serwist({
  precacheEntries: self.__SW_MANIFEST,
  precacheOptions: { ignoreURLParametersMatching: [/.*/] }, // /study?book=1 uses the saved /study page
  skipWaiting: true,
  clientsClaim: true,
  runtimeCaching: [{ matcher: ({ url }) => url.pathname.startsWith("/api/"), handler: new NetworkOnly() }],
});

serwist.addEventListeners();
