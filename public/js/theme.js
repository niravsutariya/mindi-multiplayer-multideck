/* Dark / light theme shared by every page.
   The choice is saved in localStorage ("mindiTheme"); the first visit follows the device setting.
   This file is loaded in <head> so the right theme is set before the page paints. */
(function () {
  var KEY = 'mindiTheme';
  var root = document.documentElement;

  function saved() {
    try {
      var t = window.localStorage.getItem(KEY);
      return t === 'light' || t === 'dark' ? t : null;
    } catch (e) {
      return null;
    }
  }

  function systemTheme() {
    return window.matchMedia && window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
  }

  function apply(theme) {
    root.setAttribute('data-theme', theme);
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', theme === 'light' ? '#dcefe3' : '#072b1a');
    var buttons = document.querySelectorAll('[data-theme-toggle]');
    for (var i = 0; i < buttons.length; i++) {
      var label = theme === 'light' ? 'Switch to dark mode' : 'Switch to light mode';
      buttons[i].setAttribute('aria-label', label);
      buttons[i].setAttribute('title', label);
    }
  }

  apply(saved() || systemTheme());

  document.addEventListener('DOMContentLoaded', function () {
    apply(root.getAttribute('data-theme'));
    var buttons = document.querySelectorAll('[data-theme-toggle]');
    for (var i = 0; i < buttons.length; i++) {
      buttons[i].addEventListener('click', function () {
        var next = root.getAttribute('data-theme') === 'light' ? 'dark' : 'light';
        try { window.localStorage.setItem(KEY, next); } catch (e) {}
        apply(next);
      });
    }
  });
})();
