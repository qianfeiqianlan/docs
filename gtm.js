/**
 * Site analytics entry point: Baidu Analytics (百度统计) + Google Tag Manager.
 *
 * Mintlify auto-includes every .js file at the root of the docs repo on every
 * page (the same mechanism that loads kapa-widget.js) and re-runs it on SPA
 * navigation, so this file is the single injection point for tracking.
 * Snippets mirror example.md; the GTM container no longer carries the Baidu
 * tag, so this file loads both trackers itself.
 *
 * The production-hostname guard is deliberate: localhost/preview deployments
 * stay out of both trackers, so stats stay clean.
 */
(function () {
  var GTM_ID = "GTM-MLTH5J7N";
  var BAIDU_ID = "b5be49f2b5aff8e1a023021f232c64cd";
  var PRODUCTION_HOSTS = ["docs.pipecat.com.cn"];

  if (PRODUCTION_HOSTS.indexOf(window.location.hostname) === -1) return;

  // Mintlify is a single-page app and re-runs custom scripts on navigation:
  // the first run loads both trackers, later runs report the new page. Baidu
  // only records a pageview at hm.js load time, so soft navigations need an
  // explicit virtual pageview push.
  if (window.__cnAnalyticsLoaded) {
    window._hmt.push(["_trackPageview", window.location.pathname]);
    return;
  }
  window.__cnAnalyticsLoaded = true;

  // Baidu Analytics (百度统计)
  window._hmt = window._hmt || [];
  var hm = document.createElement("script");
  hm.async = true;
  hm.src = "https://hm.baidu.com/hm.js?" + BAIDU_ID;
  document.head.appendChild(hm);

  // Google Tag Manager - standard install snippet
  window.dataLayer = window.dataLayer || [];
  function gtag() {
    dataLayer.push(arguments);
  }
  gtag("js", new Date());

  var script = document.createElement("script");
  script.async = true;
  script.src = "https://www.googletagmanager.com/gtm.js?id=" + GTM_ID;
  document.head.appendChild(script);
})();
