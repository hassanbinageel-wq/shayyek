/* Push notifications for the website/PWA (loaded into the service worker). Payload: { title, body, link, nid? }. */
self.addEventListener("push", (event) => {
  let d = {};
  try {
    d = event.data ? event.data.json() : {};
  } catch (e) {
    d = {};
  }
  event.waitUntil(
    self.registration.showNotification(d.title || "شيّك", {
      body: d.body || "",
      icon: "/icons/icon-192.png",
      dir: "rtl",
      lang: "ar",
      tag: d.link || "shayyek",
      renotify: true,
      data: { link: typeof d.link === "string" && d.link.startsWith("/") ? d.link : "/", nid: Number(d.nid) > 0 ? Number(d.nid) : null },
    }),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const data = event.notification.data || {};
  const link = data.link || "/";
  // The bell's copy of this notification: the app marks it read when it opens (__n), as a tap in the bell does.
  const url = "/#" + link + (data.nid ? (link.indexOf("?") >= 0 ? "&" : "?") + "__n=" + data.nid : "");
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((list) => {
      for (const c of list) {
        if (new URL(c.url).origin === self.location.origin && "focus" in c) {
          return c.focus().then((w) => (w && "navigate" in w ? w.navigate(url) : w));
        }
      }
      return self.clients.openWindow(url);
    }),
  );
});
