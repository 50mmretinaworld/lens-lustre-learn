/**
 * Photos for sale that the browser uploads by itself while the site is closed (Background Fetch).
 * Registered by src/lib/marketplace/uploadDeps.ts for one folder that holds no page, so it never answers a request.
 * The upload itself needs nothing from here: /api/market/upload-file stores, checks and confirms the photo. This only
 * says the result in the browser's own upload notice, and opens the photographer's page when that is tapped.
 */
self.addEventListener("install", () => self.skipWaiting());

self.addEventListener("backgroundfetchsuccess", (event) => {
  event.waitUntil(event.updateUI({ title: "Photo uploaded" }));
});

self.addEventListener("backgroundfetchfail", (event) => {
  event.waitUntil(event.updateUI({ title: "The upload goes on when you open the site" }));
});

self.addEventListener("backgroundfetchclick", (event) => {
  event.waitUntil(self.clients.openWindow("/marketplace/sell"));
});
