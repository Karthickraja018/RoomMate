/* RoomMate service worker: shows notifications that arrive while the app is closed. */

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

self.addEventListener("push", (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    data = { body: event.data ? event.data.text() : "" };
  }

  event.waitUntil((async () => {
    // The app already shows updates itself while it is open and in front, so skip the duplicate.
    if (!data.always) {
      const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      if (windows.some((client) => client.focused)) return;
    }
    await self.registration.showNotification(data.title || "RoomMate", {
      body: data.body || "",
      icon: "/icons/roommate-192.png",
      badge: "/icons/roommate-192.png",
      tag: data.tag,
      silent: Boolean(data.silent),
      data: { url: data.url || "/dashboard/inbox" },
    });
  })());
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const requested = new URL((event.notification.data && event.notification.data.url) || "/dashboard/inbox", self.location.origin);
  // Only ever open pages inside RoomMate.
  const target = requested.origin === self.location.origin ? requested.href : self.location.origin + "/dashboard/inbox";

  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    for (const client of windows) {
      if (new URL(client.url).origin !== self.location.origin) continue;
      await client.focus();
      if ("navigate" in client) await client.navigate(target).catch(() => undefined);
      return;
    }
    await self.clients.openWindow(target);
  })());
});
