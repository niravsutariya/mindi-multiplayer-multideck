(function () {
  var overlay = document.querySelector("[data-rules-overlay]");
  if (!overlay) return;
  var sheet = overlay.querySelector(".rules-sheet");
  var opens = document.querySelectorAll("[data-rules-open]");
  var closes = overlay.querySelectorAll("[data-rules-close]");

  function setOpen(on) {
    overlay.hidden = !on;
    document.body.classList.toggle("rules-open", on);
    if (on) {
      var closeBtn = overlay.querySelector("[data-rules-close]");
      if (closeBtn) closeBtn.focus();
    }
  }

  opens.forEach(function (btn) {
    btn.addEventListener("click", function (e) {
      e.preventDefault();
      setOpen(true);
    });
  });
  closes.forEach(function (btn) {
    btn.addEventListener("click", function () {
      setOpen(false);
    });
  });
  overlay.addEventListener("click", function (e) {
    if (e.target === overlay) setOpen(false);
  });
  if (sheet) {
    sheet.addEventListener("click", function (e) {
      e.stopPropagation();
    });
  }
  document.addEventListener("keydown", function (e) {
    if (e.key === "Escape" && !overlay.hidden) setOpen(false);
  });
})();
