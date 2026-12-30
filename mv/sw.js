// Maison Vendor — Service Worker chỉ để nhận thông báo đẩy (scope /cslian-ops/mv/, không ảnh hưởng hệ thống OPS)
self.addEventListener('install', function(){ self.skipWaiting(); });
self.addEventListener('activate', function(e){ e.waitUntil(self.clients.claim()); });

self.addEventListener('push', function(event){
  var d = {};
  try { d = event.data ? event.data.json() : {}; } catch (e) { d = { title: 'Maison', body: event.data ? event.data.text() : '' }; }
  var opts = {
    body: d.body || '',
    icon: '/cslian-ops/mv-192.png',
    badge: '/cslian-ops/mv-192.png',
    tag: d.tag || 'maison-chat',
    renotify: true,
    vibrate: [120, 60, 120],
    data: { url: d.url || '/cslian-ops/maison-vendor.html' }
  };
  event.waitUntil(self.registration.showNotification(d.title || 'Maison De KCT', opts));
});

self.addEventListener('notificationclick', function(event){
  event.notification.close();
  var url = (event.notification.data && event.notification.data.url) || '/cslian-ops/maison-vendor.html';
  event.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(function(list){
    for (var i = 0; i < list.length; i++) {
      if (list[i].url.indexOf('/cslian-ops/maison-vendor.html') >= 0 && 'focus' in list[i]) return list[i].focus();
    }
    return self.clients.openWindow(url);
  }));
});

// Khi trình duyệt tự đổi/hết hạn đăng ký: báo cho trang mở lại để đồng bộ (trang tự đồng bộ mỗi lần mở)
self.addEventListener('pushsubscriptionchange', function(event){
  event.waitUntil(self.clients.matchAll({ includeUncontrolled: true }).then(function(list){ list.forEach(function(c){ c.postMessage({ type: 'push-resync' }); }); }));
});
