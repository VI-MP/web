// The header and footer every page shares (site.css, tools/site-chrome.py). Two jobs:
// - The menu: a group opens on hover, and on click or Enter for touch screens and keyboards; a click elsewhere or
//   Escape closes it. On a narrow screen the Menu button shows every group at once.
// - The language: the selector at the right lists public/locales/languages.json and the header and footer texts
//   (data-i18n) come from public/locales/<code>.json, on every page. The language is ?lang=, else the one picked
//   before (localStorage "vimp.lang", shared with the home page), else the browser's. A page that translates
//   itself and the selector (resources.vimp.app) says so with <html data-own-lang>.
//   Per-page regions can opt in with data-site-i18n; the rest of the guide stays English.
(function () {
  var nav = document.querySelector(".site-head nav");
  if (nav) {
    var dds = nav.querySelectorAll(".dd"), burger = nav.querySelector(".burger");
    var shut = function (except) {
      dds.forEach(function (d) { if (d !== except) { d.classList.remove("open"); d.firstElementChild.setAttribute("aria-expanded", "false"); } });
    };
    var fold = function () { nav.classList.remove("open"); if (burger) burger.setAttribute("aria-expanded", "false"); };
    dds.forEach(function (d) {
      var b = d.firstElementChild;
      b.addEventListener("click", function (e) {
        e.stopPropagation();
        var o = !d.classList.contains("open"); shut(d); d.classList.toggle("open", o); b.setAttribute("aria-expanded", o);
      });
      d.addEventListener("focusout", function (e) { if (!d.contains(e.relatedTarget)) { d.classList.remove("open"); b.setAttribute("aria-expanded", "false"); } });
    });
    if (burger) burger.addEventListener("click", function (e) {
      e.stopPropagation(); var o = !nav.classList.contains("open"); nav.classList.toggle("open", o); burger.setAttribute("aria-expanded", o);
    });
    document.addEventListener("click", function (e) { if (!nav.contains(e.target)) { shut(); fold(); } });
    document.addEventListener("keydown", function (e) { if (e.key === "Escape") { shut(); fold(); } });
    nav.querySelectorAll(".menu a, a.top").forEach(function (a) { a.addEventListener("click", function () { shut(); fold(); }); });
  }

  if (document.documentElement.hasAttribute("data-own-lang")) return;
  var sel = document.getElementById("lang");
  var get = function (f) { return fetch("/locales/" + f + ".json").then(function (r) { return r.ok ? r.json() : {}; }).catch(function () { return {}; }); };
  get("languages").then(function (list) {
    if (!Array.isArray(list) || !list.length) return;
    var codes = list.map(function (x) { return x.code; }), saved = null;
    try { saved = localStorage.getItem("vimp.lang"); } catch (e) {}
    var want = [new URLSearchParams(location.search).get("lang"), saved].concat(navigator.languages || [navigator.language]).filter(Boolean);
    var code = "en";
    outer: for (var i = 0; i < want.length; i++) {
      var w = want[i].toLowerCase();
      for (var j = 0; j < codes.length; j++) if (codes[j].toLowerCase() === w) { code = codes[j]; break outer; }
      for (j = 0; j < codes.length; j++) if (codes[j].toLowerCase().split("-")[0] === w.split("-")[0]) { code = codes[j]; break outer; }
    }
    if (sel) {
      sel.textContent = "";
      list.forEach(function (x) {
        var o = document.createElement("option"); o.value = x.code; o.textContent = x.name; o.selected = x.code === code; sel.appendChild(o);
      });
      sel.hidden = list.length < 2;
      sel.addEventListener("change", function () {
        try { localStorage.setItem("vimp.lang", sel.value); } catch (e) {}
        var u = new URL(location.href); u.searchParams.delete("lang"); location.replace(u.href);
      });
    }
    if (code === "en") return;
    get(code).then(function (tr) {
      document.querySelectorAll(".site-head [data-i18n], .site-foot [data-i18n], [data-site-i18n] [data-i18n]").forEach(function (el) {
        var k = el.getAttribute("data-i18n");
        if (tr[k]) {
          el.textContent = tr[k];
          if (el.closest("[data-site-i18n]")) el.lang = code;
        }
      });
      document.querySelectorAll(".site-head [data-i18n-aria-label]").forEach(function (el) {
        var k = el.getAttribute("data-i18n-aria-label"); if (tr[k]) el.setAttribute("aria-label", tr[k]);
      });
    });
  });
})();
