self.addEventListener("push", (event) => {
  const data = event.data?.json() ?? {};
  event.waitUntil(self.registration.showNotification(data.title || "PictureCheck", {
    body: data.body, icon: "/icon-192.png", tag: data.group, renotify: !!data.group, data,
  }));
});
self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const url = `/#/g/${event.notification.data.group}`;
  event.waitUntil((async () => {
    const [win] = await clients.matchAll({ type: "window" });
    if (win) { await win.navigate(url).catch(() => {}); return win.focus(); }
    return clients.openWindow(url);
  })());
});
